/**
 * Verificación pre-piloto (F5): comprueba configuración, higiene de base de datos, tipos, frontera y pruebas
 * antes de abrir Nova + ARM a una ferretería real. NUNCA imprime valores de secretos (regla 9).
 *
 * Uso:
 *   npm run verificar:piloto                → chequeo de entorno/BD + tipos + pruebas sin modelo
 *   npm run verificar:piloto -- --con-evals → incluye `npm run evals` con el modelo configurado
 *   npm run verificar:piloto -- --con-build → incluye `next build` de arm y agente
 */
import { spawnSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";

const conEvals = process.argv.includes("--con-evals");
const conBuild = process.argv.includes("--con-build");

let fallos = 0;
let avisos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};
const aviso = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "⚠️ "} ${msg}`);
  if (!cond) avisos++;
};

function correrPaso(nombre: string, cmd: string, args: string[]) {
  console.log(`\n━━ ${nombre} ━━`);
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { stdio: "inherit", env: process.env });
  const seg = Math.round((Date.now() - t0) / 1000);
  ok(r.status === 0, `${nombre} (${seg}s)`);
  return r.status === 0;
}

async function main() {
  console.log("━━ 1. Variables de entorno (sin mostrar valores) ━━");
  ok(Boolean(process.env.DATABASE_URL?.trim()), "DATABASE_URL configurada (base del ARM)");
  ok(Boolean(process.env.NOVA_DATABASE_URL?.trim()), "NOVA_DATABASE_URL configurada (base propia de Nova)");
  ok(
    Boolean(process.env.DATABASE_URL && process.env.NOVA_DATABASE_URL && process.env.DATABASE_URL !== process.env.NOVA_DATABASE_URL),
    "ARM y Nova apuntan a bases de datos distintas",
  );
  ok((process.env.PANEL_SECRET?.trim().length ?? 0) >= 32, "PANEL_SECRET configurada (mínimo 32 caracteres)");
  aviso((process.env.ARM_SERVICE_KEY?.trim().length ?? 0) >= 24, "ARM_SERVICE_KEY configurada (mínimo 24 caracteres)");
  aviso((process.env.NOVA_SERVICE_KEY?.trim().length ?? 0) >= 24, "NOVA_SERVICE_KEY configurada (mínimo 24 caracteres)");

  const modelo = process.env.NOVA_MODEL?.trim() || "ollama/qwen3:8b";
  const esLocal8B = /ollama\/qwen3:8b/i.test(modelo);
  aviso(!esLocal8B, `Modelo configurado: ${modelo}${esLocal8B ? " (modelo 8B local: antes del piloto real medir un modelo mayor como DeepSeek V4 Flash)" : ""}`);

  console.log("\n━━ 2. Higiene de la base del ARM ━━");
  const cuentasPrueba = await db.select({ email: schema.cuentas.email }).from(schema.cuentas).where(eq(schema.cuentas.email, "marta@electrohogar.test"));
  aviso(cuentasPrueba.length === 0, cuentasPrueba.length === 0 ? "No existe la cuenta de prueba marta@electrohogar.test" : "Aún existe la cuenta de prueba marta@electrohogar.test (bórrala antes de producción)");

  const negociosPublicados = await db.select({ tenantId: schema.negocios.tenantId, nombre: schema.negocios.nombre }).from(schema.negocios).where(eq(schema.negocios.estado, "publicado"));
  const reales = negociosPublicados.filter((n) => !n.tenantId.startsWith("demo") && n.tenantId !== "electro-prueba");
  aviso(reales.length > 0, reales.length > 0 ? `Negocio(s) real(es) publicado(s): ${reales.map((r) => r.tenantId).join(", ")}` : "Todavía no hay un negocio real publicado (solo tenants demo/prueba)");

  await pool.end();

  correrPaso("Tipos (TypeScript)", "npx", ["tsc", "--noEmit"]);
  correrPaso("Frontera ARM ↔ Nova", "npm", ["run", "-s", "prueba:frontera"]);
  correrPaso("Pruebas sin modelo", "npm", ["run", "-s", "pruebas"]);

  if (conEvals) {
    correrPaso(`Evals con el modelo (${modelo})`, "npm", ["run", "-s", "evals"]);
  }
  if (conBuild) {
    correrPaso("Build de producción (arm + agente)", "npm", ["run", "-s", "build"]);
  }

  console.log("\n━━ Resumen pre-piloto (F5) ━━");
  console.log(`Fallos bloqueantes: ${fallos} · Avisos antes de abrir a clientes: ${avisos}`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("FALLÓ verificación pre-piloto:", (e as Error).message);
  await pool.end().catch(() => {});
  process.exit(1);
});
