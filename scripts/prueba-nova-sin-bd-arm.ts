/**
 * NOVA SIN LA BASE DEL ARM (F1.4b). Uso: ARM_URL=http://localhost:3100 ARM_SERVICE_KEY=... npm run prueba:nova-sin-bd-arm
 * Demuestra que el lado Nova no necesita la base de datos del negocio: con una DATABASE_URL del ARM inválida (y el ARM corriendo
 * aparte), Nova procesa mensajes y no abre ni una conexión a esa base. Necesita un ARM levantado (se corre en el script de HTTP).
 */
if (!process.env.ARM_URL) {
  console.log("↷ omitida: necesita ARM_URL (y ARM_SERVICE_KEY) apuntando a un ARM levantado");
  process.exit(0);
}
// ANTES de importar nada del proyecto: la base del ARM no existe para este proceso.
process.env.DATABASE_URL = "postgresql://nadie:nada@127.0.0.1:1/no_existe";

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

async function main() {
  const TENANT = "demo-contrato-a"; // lo siembra prueba:contrato-arm en la base del ARM
  const { procesarMensaje } = await import("../agente/src/mastra/pipeline");
  const { contextoCatalogo } = await import("../agente/src/mastra/recuperacion");
  const { pool } = await import("../arm/src/models/db");

  const r = await procesarMensaje({ tenantId: TENANT, resourceId: `${TENANT}:sin-bd`, threadId: "hilo-sin-bd", texto: "¿A qué hora abren?" });
  ok(r.tipo !== "silencio" && r.texto.length > 0 && !/no pude|error/i.test(r.texto), `Nova responde un atajo con los datos del ARM por HTTP (${r.tipo})`);

  const ctx = await contextoCatalogo(TENANT, "quiero un rotomartillo");
  ok(typeof ctx === "string" && /rotomartillo/i.test(ctx), "el contexto de catálogo sale del ARM por HTTP (productos reales)");

  ok(pool.totalCount === 0, `Nova no abrió ninguna conexión a la base del ARM (conexiones: ${pool.totalCount})`);

  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch((e) => {
  console.error("FALLÓ", e);
  process.exit(1);
});
