/** ARM #6 — apoyo del ARM para la prueba de punta a punta Agente → ARM por HTTP (comprobantes).
 * Solo sandbox nuevo del perfil s2-guardrail (fixture ARM c522372). Lo usa
 * `scripts/e2e_arm_comprobantes.py` del repo del Agente; el Agente nunca toca la base del ARM.
 *
 *   preparar  <sandbox>  consume el sandbox, migra, crea clientes, pedidos y credencial API
 *   verificar <sandbox>  resumen de pedidos, comprobantes, envíos y tareas (solo lectura)
 *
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
const RESOURCES = [
  "e2e:rec-unico",
  "e2e:rec-e20",
  "e2e:rec-envio",
  "e2e:rec-ajeno-a",
  "e2e:rec-ajeno-b",
];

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
    writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "e2e_receipts_started", pid: process.pid }), { flag: "wx" });
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
    await db.insert(schema.clientes).values(RESOURCES.map((resourceId) => ({ tenantId: TENANT, resourceId })));

    const { crearCredencialApi } = await import("../arm/src/models/api-arm");
    const { aprobarComprobante, registrarComprobante } = await import("../arm/src/models/pagos");
    const {
      cotizarEnvioDePedido,
      crearPedidoDe,
      elegirPagoEnvio,
      registrarDatosDelivery,
    } = await import("../arm/src/models/pedidos");

    // Elegir un producto con suficiente stock del fixture ferreteria-prueba.
    const { rows: prods } = await pool.query(
      "select id, precio_bs::float8 as precio from productos where tenant_id=$1 and activo=true and visible_clientes=true and stock >= 10 order by id limit 1",
      [TENANT],
    );
    exigir(prods.length === 1, "No se encontró producto con stock suficiente en fixture");
    const prodId = String(prods[0].id);
    const precio = Number(prods[0].precio);
    const hoy = new Date().toISOString().slice(0, 10);

    const recojo = (resourceId: string) =>
      crearPedidoDe(TENANT, { resourceId, tipoEntrega: "recojo", zona: null, items: [{ productoId: prodId, cantidad: 1 }] });

    // 1. Cliente con 1 pedido pendiente (E18/E19).
    const pUnico = await recojo("e2e:rec-unico");

    // 2. Cliente E20 con 2 pedidos abiertos de igual importe.
    const pE20a = await recojo("e2e:rec-e20");
    const pE20b = await recojo("e2e:rec-e20");

    // 3. Cliente con envío por pagar del MISMO importe que un pedido de productos pendiente.
    const pEnvBase = await crearPedidoDe(TENANT, {
      resourceId: "e2e:rec-envio",
      tipoEntrega: "delivery",
      zona: null,
      items: [{ productoId: prodId, cantidad: 1 }],
    });
    const compBase = await registrarComprobante(TENANT, {
      resourceId: "e2e:rec-envio",
      imagenRef: "comprobantes/e2e/base.png",
      imagenMime: "image/png",
      pedidoCodigo: pEnvBase.codigo,
      concepto: "pedido",
      extraido: { montoBs: pEnvBase.total_bs, fechaOperacion: hoy, nroOperacion: "OP-E2E-PRE-1", destinatario: "Ferretería Prueba" },
    });
    exigir(compBase.ok, "Falló preparación comprobante delivery base");
    const apBase = await aprobarComprobante(TENANT, compBase.comprobanteId, "dueno@e2e");
    exigir(apBase.ok, "Falló aprobación humana delivery base");
    const rd = await registrarDatosDelivery(TENANT, {
      resourceId: "e2e:rec-envio",
      pedidoCodigo: pEnvBase.codigo,
      texto: "Mi ubicación https://maps.google.com/?q=-17.78,-63.18 y teléfono 71234567",
    });
    exigir(rd.ok, "Falló registro datos delivery");
    const cot = await cotizarEnvioDePedido(TENANT, pEnvBase.codigo, {
      costoClienteBs: precio,
      transportista: "Moto E2E",
      usuario: "dueno@e2e",
    });
    exigir(cot.ok, "Falló cotización envío");
    const el = await elegirPagoEnvio(TENANT, {
      resourceId: "e2e:rec-envio",
      modalidad: "tienda",
      pedidoCodigo: pEnvBase.codigo,
    });
    exigir(el.ok && el.estado === "por_pagar", "Falló elección pago envío tienda");
    const pEnvProd = await recojo("e2e:rec-envio");

    // 4. Clientes para aislamiento (ajeno).
    const pAjenoA = await recojo("e2e:rec-ajeno-a");
    const pAjenoB = await recojo("e2e:rec-ajeno-b");

    const cred = await crearCredencialApi(TENANT, { nombre: "E2E Agente comprobantes", limitePorMinuto: 10_000 });
    const fixture = {
      tenant: TENANT,
      apiKey: cred.clave,
      precio,
      pedidos: {
        unico: pUnico.codigo,
        e20_antiguo: pE20a.codigo,
        e20_reciente: pE20b.codigo,
        envio_codigo: pEnvBase.codigo,
        envio_productos: pEnvProd.codigo,
        ajeno_a: pAjenoA.codigo,
        ajeno_b: pAjenoB.codigo,
      },
    };
    writeFileSync(join(folder, "e2e-arm.json"), JSON.stringify(fixture), { flag: "wx" });
    console.log(JSON.stringify({ ok: true, tenant: TENANT, credencial: cred.prefijo, precio, pedidos: fixture.pedidos }));
  } finally {
    await pool.end();
  }
}

async function verificar(folder: string) {
  const { pool } = await abrir(folder);
  try {
    const porCliente: Record<string, unknown> = {};
    for (const r of RESOURCES) {
      const { rows: pedidos } = await pool.query(
        `select codigo, pedido_estado, pago_estado, total_bs::float8 as total
           from pedidos where tenant_id=$1 and resource_id=$2 order by codigo`,
        [TENANT, r],
      );
      const { rows: comprobantes } = await pool.query(
        `select id, pedido_codigo, concepto, estado
           from comprobantes where tenant_id=$1 and resource_id=$2 order by id`,
        [TENANT, r],
      );
      const { rows: envios } = await pool.query(
        `select c.pedido_codigo, c.estado, c.costo_cliente_bs::float8 as monto
           from cotizaciones_envio c
           join pedidos p on p.tenant_id = c.tenant_id and p.codigo = c.pedido_codigo
          where c.tenant_id=$1 and p.resource_id=$2 order by c.id`,
        [TENANT, r],
      );
      const { rows: tareas } = await pool.query(
        `select motivo, pedido_codigo, estado
           from tareas_humanas where tenant_id=$1 and resource_id=$2 and motivo='validar_pago' order by id`,
        [TENANT, r],
      );
      porCliente[r] = { pedidos, comprobantes, envios, tareas };
    }
    console.log(JSON.stringify({ ok: true, clientes: porCliente }));
  } finally {
    await pool.end();
  }
}

async function main(argv: string[]) {
  const [cmd, folder] = argv;
  exigir(folder, "Falta la carpeta del sandbox");
  const f = resolve(folder);
  if (cmd === "preparar") return preparar(f);
  if (cmd === "verificar") return verificar(f);
  throw new Rechazo("Uso: preparar|verificar <sandbox>");
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e instanceof Rechazo ? "Rechazado: " + e.message : "Fallo: " + (e as Error).message);
  process.exitCode = 2;
});
