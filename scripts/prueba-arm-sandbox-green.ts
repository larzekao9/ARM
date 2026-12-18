/**
 * Ejecuta las suites API y módulo en una base nueva del laboratorio, con
 * migraciones actuales. No carga .env.local ni acepta URLs externas.
 * Uso: tsx scripts/prueba-arm-sandbox-green.ts <directorio-sandbox> api|pedidos
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

function exigir(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
async function main() {
  exigir(process.argv.length === 4, "Indique directorio y suite api|pedidos");
  const folder = resolve(process.argv[2]), id = basename(folder), suite = process.argv[3];
  exigir(/^[a-f0-9]{12}$/.test(id) && ["api", "pedidos"].includes(suite), "Argumentos inválidos");
  const leer = (nombre: string) => JSON.parse(readFileSync(join(folder, nombre), "utf8"));
  const m = leer("manifest.json"), dbName = "nova_eval_arm_" + id, role = "nova_eval_a_" + id;
  exigir(m.sandbox_id === id && m.profile === "s2-guardrail" && m.status === "databases_ready" &&
    m.host === "127.0.0.1" && m.port === 5433 && m.arm_db === dbName && m.arm_role === role &&
    m.arm_commit === "c5223724267814b3216baedeec86a1463d873c67", "Manifiesto no permitido");
  const url = leer("connections.json").arm;
  exigir(typeof url === "string", "Falta conexión");
  const u = new URL(url);
  exigir(u.protocol === "postgresql:" && u.hostname === "127.0.0.1" && u.port === "5433" &&
    u.username === role && /^[a-f0-9]{64}$/.test(u.password) && u.pathname === "/" + dbName &&
    !u.search && !u.hash, "Destino no permitido");
  const lock = join(folder, "run.lock"), consumed = join(folder, "consumed.json");
  exigir(!existsSync(consumed), "Sandbox consumido");
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  // Las suites históricas llaman process.exit: liberar lock sin borrar el marcador.
  const liberar = () => { try { unlinkSync(lock); } catch { /* conservar si no se puede */ } };
  process.once("exit", liberar);
  exigir(!existsSync(consumed), "Sandbox consumido");
  process.env.DATABASE_URL = url;
  Object.assign(process.env, { NODE_ENV: "test", ARM_AI_ENABLED: "0" });
  const { db, pool, schema } = await import("../arm/src/models/db");
  try {
    const ident = await pool.query("select current_database() as db, current_user as role, inet_server_port() as port");
    exigir(ident.rows[0].db === dbName && ident.rows[0].role === role && ident.rows[0].port === 5433, "Destino PostgreSQL inesperado");
    const negocios = await db.select({ tenant: schema.negocios.tenantId }).from(schema.negocios);
    exigir(negocios.length === 1 && negocios[0].tenant === "ferreteria-prueba", "Sandbox no inicial");
    writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "arm_green_" + suite, pid: process.pid }), { flag: "wx" });
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
    console.log("Sandbox aislado migrado:", id, suite);
  } catch (e) { await pool.end(); throw e; }
  // La importación inicia la suite. Ella gestiona su propio final del proceso.
  if (suite === "api") await import("./prueba-api-arm");
  else await import("./prueba-pedidos-modulo");
}
main().catch(() => {
  console.error("Preparación de sandbox fallida; no reutilizar si se marcó consumido.");
  process.exit(2);
});
