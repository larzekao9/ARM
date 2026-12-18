/** ARM #5 — apoyo del ARM para la prueba de punta a punta Agente → ARM por HTTP.
 * Solo sandbox nuevo del perfil s2-guardrail (fixture ARM c522372). Lo usa
 * `scripts/e2e_arm_cotizaciones.py` del repo del Agente; el Agente nunca toca la base del ARM.
 *
 *   preparar  <sandbox>                 consume el sandbox, migra, crea cliente y credencial estricta
 *   precio    <sandbox> <producto> <Δ>  sube el precio de un producto (simula al dueño)
 *   verificar <sandbox> <res...>        resumen de pedidos, cotizaciones y stock (solo lectura)
 *
 * La clave de la credencial queda en `<sandbox>/e2e-arm.json` (carpeta ignorada por git).
 * EXIT 0: hecho; 2: preparación o destino rechazados.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

class Rechazo extends Error {}
function exigir(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Rechazo(msg);
}
const leer = (ruta: string) => JSON.parse(readFileSync(ruta, "utf8"));
const TENANT = "ferreteria-prueba";
const RESOURCES = ["e2e:cliente-a", "e2e:cliente-b", "e2e:cliente-c", "e2e:cliente-d"];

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

async function abrir(folder: string) {
  const c = conexion(folder);
  const { db, pool, schema } = await import("../arm/src/models/db");
  const { rows } = await pool.query("select current_database() as db, current_user as role, inet_server_port() as port");
  exigir(rows[0].db === c.database && rows[0].role === c.role && rows[0].port === 5433, "Identidad PostgreSQL inesperada");
  return { ...c, db, pool, schema };
}

async function preparar(folder: string) {
  const consumed = join(folder, "consumed.json");
  exigir(!existsSync(consumed), "Sandbox ya consumido");
  const { id, db, pool, schema } = await abrir(folder);
  try {
    const negocios = await db.select({ tenant: schema.negocios.tenantId }).from(schema.negocios);
    exigir(negocios.length === 1 && negocios[0].tenant === TENANT, "Sandbox no inicial");
    writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "e2e_quote_started", pid: process.pid }), { flag: "wx" });
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
    await db.insert(schema.clientes).values(RESOURCES.map((resourceId) => ({ tenantId: TENANT, resourceId })));
    const { crearCredencialApi } = await import("../arm/src/models/api-arm");
    const cred = await crearCredencialApi(TENANT, { nombre: "E2E Agente (estricta)", exigirCotizacion: true, limitePorMinuto: 10_000 });
    writeFileSync(join(folder, "e2e-arm.json"), JSON.stringify({ tenant: TENANT, apiKey: cred.clave, resources: RESOURCES }), { flag: "wx" });
    console.log(JSON.stringify({ ok: true, tenant: TENANT, credencial: cred.prefijo, resources: RESOURCES }));
  } finally {
    await pool.end();
  }
}

async function precio(folder: string, producto: string, delta: string) {
  const d = Number(delta);
  exigir(Number.isFinite(d) && d > 0 && d <= 1000, "Delta de precio inválido");
  const { pool } = await abrir(folder);
  try {
    const { rows } = await pool.query(
      "update productos set precio_bs = precio_bs + $3 where tenant_id=$1 and id=$2 returning precio_bs::float8 as precio",
      [TENANT, producto, d]);
    exigir(rows.length === 1, "Producto inexistente");
    console.log(JSON.stringify({ ok: true, producto, precio: rows[0].precio }));
  } finally {
    await pool.end();
  }
}

async function verificar(folder: string, resources: string[]) {
  exigir(resources.length > 0 && resources.every((r) => RESOURCES.includes(r)), "Clientes fuera de la prueba");
  const { pool } = await abrir(folder);
  try {
    const porCliente: Record<string, unknown> = {};
    for (const r of resources) {
      const { rows: pedidos } = await pool.query(
        `select codigo, total_bs::float8 as total, cotizacion_id, cotizacion_version
           from pedidos where tenant_id=$1 and resource_id=$2 order by codigo`, [TENANT, r]);
      const { rows: cots } = await pool.query(
        `select quote_id, version, estado, total_bs::float8 as total
           from cotizaciones_carrito where tenant_id=$1 and resource_id=$2 order by creado, version`, [TENANT, r]);
      porCliente[r] = { pedidos, cotizaciones: cots };
    }
    const { rows: stock } = await pool.query(
      "select id, stock from productos where tenant_id=$1 order by id", [TENANT]);
    console.log(JSON.stringify({ ok: true, clientes: porCliente, stock: Object.fromEntries(stock.map((s) => [s.id, s.stock])) }));
  } finally {
    await pool.end();
  }
}

async function main(argv: string[]) {
  const [cmd, folder, ...rest] = argv;
  exigir(folder, "Falta la carpeta del sandbox");
  const f = resolve(folder);
  if (cmd === "preparar" && rest.length === 0) return preparar(f);
  if (cmd === "precio" && rest.length === 2) return precio(f, rest[0], rest[1]);
  if (cmd === "verificar") return verificar(f, rest);
  throw new Rechazo("Uso: preparar|precio|verificar <sandbox> [...]");
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e instanceof Rechazo ? "Rechazado: " + e.message : "Fallo: " + (e as Error).name);
  process.exitCode = 2;
});
