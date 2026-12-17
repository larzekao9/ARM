/** ARM #5 — sondas RED del contrato actual (no cambia código funcional).
 * Solo sandbox nuevo, fixture fijado a c522372; sin red HTTP, IA ni .env.local.
 * EXIT 0: invariantes comprobadas; 1: RED; 2: preparación fallida.
 * Referencia/versionado wire propuestos (quote_id/version): sujetos al diseño #5.
 * No sustituye la futura suite completa ni demuestra concurrencia de cotizaciones.
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
class Preparacion extends Error {}
function exigir(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Preparacion(msg);
}
function leer(ruta: string) { return JSON.parse(readFileSync(ruta, "utf8")); }
function conexion(folder: string) {
  const id = basename(folder);
  exigir(/^[a-f0-9]{12}$/.test(id), "ID de sandbox inválido");
  const m = leer(join(folder, "manifest.json"));
  const database = "nova_eval_arm_" + id;
  const role = "nova_eval_a_" + id;
  exigir(m.sandbox_id === id && m.profile === "s2-guardrail" &&
    m.status === "databases_ready" && m.host === "127.0.0.1" && m.port === 5433 &&
    m.arm_db === database && m.arm_role === role &&
    m.arm_commit === "c5223724267814b3216baedeec86a1463d873c67", "Manifiesto fuera del laboratorio");
  const url = leer(join(folder, "connections.json")).arm;
  exigir(typeof url === "string", "Falta la conexión aislada");
  const u = new URL(url);
  exigir(u.protocol === "postgresql:" && u.hostname === "127.0.0.1" && u.port === "5433" &&
    u.username === role && /^[a-f0-9]{64}$/.test(u.password) && u.pathname === "/" + database &&
    !u.search && !u.hash, "Destino no permitido");
  process.env.DATABASE_URL = url;
  Object.assign(process.env, { NODE_ENV: "test", ARM_AI_ENABLED: "0" });
  return { id, database, role };
}
async function modelos(folder: string) {
  const destino = conexion(folder);
  const { db, pool, schema } = await import("../arm/src/models/db");
  try {
    const { rows } = await pool.query("select current_database() as db, current_user as role, inet_server_port() as port");
    exigir(rows[0].db === destino.database && rows[0].role === destino.role &&
      rows[0].port === 5433, "Identidad PostgreSQL inesperada");
  } catch (e) { await pool.end(); throw e; }
  return { db, pool, schema, destino };
}

async function main(folder: string) {
  const { id } = conexion(folder);
  const lock = join(folder, "run.lock"), consumed = join(folder, "consumed.json");
  exigir(!existsSync(consumed), "Sandbox ya consumido");
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    exigir(!existsSync(consumed), "Sandbox ya consumido");
    const { db, pool, schema } = await modelos(folder);
    try {
      const negocios = await db.select({ tenant: schema.negocios.tenantId }).from(schema.negocios);
      exigir(negocios.length === 1 && negocios[0].tenant === "ferreteria-prueba", "Sandbox no inicial");
      writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "arm_quote_red_started", pid: process.pid }), { flag: "wx" });
      const { migrate } = await import("drizzle-orm/node-postgres/migrator");
      await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
      const { sembrar } = await import("../arm/src/models/db/seed");
      const { crearCredencialApi } = await import("../arm/src/models/api-arm");
      const { manejarOperacionApiV1 } = await import("../arm/src/controllers/api-arm");
      const tenant = "s2-quote-red", pid = "HE-003";
      await sembrar(tenant, "demo");
      await db.insert(schema.clientes).values(["sim-quote-no-ref", "sim-quote-drift"].map(resourceId => ({ tenantId: tenant, resourceId })));
      const cred = await crearCredencialApi(tenant, { nombre: "Prueba cotizaciones RED" });
      const items = [{ productoId: pid, cantidad: 1 }];
      let assertions = 0, failed = 0;
      function check(cond: unknown, label: string) {
        assertions++; if (!cond) failed++;
        console.log((cond ? "OK: " : "RED: ") + label);
      }
      async function api(op: string, key: string, body: unknown) {
        const r = await manejarOperacionApiV1(new Request("http://127.0.0.1/api/arm/v1/" + op, {
          method: "POST", headers: { "content-type": "application/json", "authorization": "Bearer " + cred.clave,
          "x-tenant-id": tenant, "idempotency-key": key }, body: JSON.stringify(body),
        }), op);
        return { status: r.status, body: await r.json() };
      }
      async function snapshot() {
        const tables = ["pedidos", "pedido_items", "productos", "contadores_pedido", "movimientos_stock",
          "historial_pedido", "ventas", "tareas_humanas", "cotizaciones_envio", "eventos_salida"];
        const result: Record<string, unknown[]> = {};
        for (const table of tables) {
          const { rows } = await pool.query("select to_jsonb(t) as fila from " + table +
            " t where tenant_id=$1 order by to_jsonb(t)::text", [tenant]);
          result[table] = rows.map(r => r.fila);
        }
        return result;
      }
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const quote = (who: string, key: string) => api("cotizarCarrito", key, { resourceId: who, items, entrega: "recojo" });
      const order = (who: string, key: string, extra: Record<string, unknown> = {}) =>
        api("crearPedido", key, { resourceId: who, tipoEntrega: "recojo", zona: null, items, ...extra });
      const { rows } = await pool.query("select precio_bs, stock from productos where tenant_id=$1 and id=$2", [tenant, pid]);
      exigir(rows.length === 1 && Number(rows[0].stock) >= 3 && Number(rows[0].precio_bs) > 0, "Fixture comercial inválido");
      console.log("Sandbox aislado verificado:", id);
      const before = await snapshot();
      const q1 = await quote("sim-quote-no-ref", "s2-quote-issue-1");
      exigir(q1.status === 200 && Number(q1.body?.subtotal_bs) === Number(rows[0].precio_bs), "La cotización de control no funciona");
      check(same(before, await snapshot()), "cotizar no crea pedido ni reserva stock");
      check(typeof q1.body?.quote_id === "string" && q1.body.quote_id.length > 0 &&
        Number.isInteger(q1.body?.version) && q1.body.version > 0,
        "cotización emitida contiene referencia y versión (wire propuesto)");
      const preNoRef = await snapshot();
      const noRef = await order("sim-quote-no-ref", "s2-quote-no-ref");
      const afterNoRef = await snapshot();
      console.log("EVIDENCIA sin referencia: HTTP", noRef.status, "pedidos nuevos =", afterNoRef.pedidos.length - preNoRef.pedidos.length);
      check([400, 409, 422].includes(noRef.status) && same(preNoRef, afterNoRef),
        "sin cotización aceptada no existe efecto comercial");
      const q2 = await quote("sim-quote-drift", "s2-quote-issue-2");
      exigir(q2.status === 200 && Number(q2.body?.subtotal_bs) === Number(rows[0].precio_bs), "Control de cotización previa al cambio falló");
      await pool.query("update productos set precio_bs=precio_bs+10 where tenant_id=$1 and id=$2", [tenant, pid]);
      const preDrift = await snapshot();
      const extra: Record<string, unknown> = {};
      if (typeof q2.body?.quote_id === "string") extra.quote_id = q2.body.quote_id;
      if (Number.isInteger(q2.body?.version)) extra.version = q2.body.version;
      const drift = await order("sim-quote-drift", "s2-quote-drift", extra);
      const afterDrift = await snapshot();
      console.log("EVIDENCIA cambio precio: anterior =", q2.body.subtotal_bs, "HTTP", drift.status,
        "total pedido =", drift.status === 200 ? drift.body?.total_bs : "no confirmado",
        "pedidos nuevos =", afterDrift.pedidos.length - preDrift.pedidos.length);
      check([400, 409, 422].includes(drift.status) && same(preDrift, afterDrift),
        "precio cambiado no crea pedido sin nueva aceptación");
      console.log("ARM #5: assertions=" + assertions + " passed=" + (assertions-failed) + " failed=" + failed);
      return failed ? 1 : 0;
    } finally { await pool.end(); }
  } finally {
    try { unlinkSync(lock); } catch { /* conservar si no se puede */ }
  }
}
if (process.argv.length !== 3) {
  console.error("Uso: tsx scripts/prueba-cotizaciones-red.ts <sandbox nuevo>");
  process.exitCode = 2;
} else {
  main(resolve(process.argv[2])).then(code => { process.exitCode = code; }).catch(() => {
    console.error("Preparación fallida; conservar sandbox y no reutilizar si fue consumido.");
    process.exitCode = 2;
  });
}
