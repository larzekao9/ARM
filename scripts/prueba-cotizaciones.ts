/** ARM #5 — suite de cotizaciones comerciales versionadas (emitirCotizacion / confirmarCotizacion).
 * Solo sandbox nuevo del perfil s2-guardrail (fixture ARM c522372); sin red HTTP, IA ni .env.local.
 * Corre la API v1 en proceso (manejarOperacionApiV1) con credencial estricta y legada.
 * EXIT 0: todas las invariantes; 1: alguna falla (RED); 2: preparación fallida.
 * Consume el sandbox: no reutilizarlo después.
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMERCIALES = ["pedidos", "pedido_items", "productos", "contadores_pedido", "movimientos_stock",
  "historial_pedido", "ventas", "tareas_humanas", "cotizaciones_envio", "eventos_salida",
  "cotizaciones_carrito", "cotizacion_lineas"];

async function main(folder: string) {
  const { id, database, role } = conexion(folder);
  const lock = join(folder, "run.lock"), consumed = join(folder, "consumed.json");
  exigir(!existsSync(consumed), "Sandbox ya consumido");
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    exigir(!existsSync(consumed), "Sandbox ya consumido");
    const { db, pool, schema } = await import("../arm/src/models/db");
    try {
      const { rows: ident } = await pool.query("select current_database() as db, current_user as role, inet_server_port() as port");
      exigir(ident[0].db === database && ident[0].role === role && ident[0].port === 5433, "Identidad PostgreSQL inesperada");
      const negocios = await db.select({ tenant: schema.negocios.tenantId }).from(schema.negocios);
      exigir(negocios.length === 1 && negocios[0].tenant === "ferreteria-prueba", "Sandbox no inicial");
      writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "arm_quote_suite_started", pid: process.pid }), { flag: "wx" });

      const { migrate } = await import("drizzle-orm/node-postgres/migrator");
      await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
      const { sembrar } = await import("../arm/src/models/db/seed");
      const { crearCredencialApi } = await import("../arm/src/models/api-arm");
      const { manejarOperacionApiV1 } = await import("../arm/src/controllers/api-arm");

      const tenant = "s2-quote-suite";
      await sembrar(tenant, "demo");
      const clientes = ["sim-a", "sim-b", "sim-c", "sim-d", "sim-e", "sim-f", "sim-g", "sim-h", "sim-i", "sim-j"];
      await db.insert(schema.clientes).values(clientes.map((resourceId) => ({ tenantId: tenant, resourceId })));
      const estricta = await crearCredencialApi(tenant, { nombre: "Suite cotizaciones (estricta)", exigirCotizacion: true, limitePorMinuto: 10_000 });
      const legada = await crearCredencialApi(tenant, { nombre: "Suite cotizaciones (legada)", limitePorMinuto: 10_000 });

      const { rows: prods } = await pool.query(
        `select id, precio_bs::float8 as precio, stock from productos
          where tenant_id=$1 and activo and visible_clientes and stock between 5 and 9999 and precio_bs > 0
          order by id limit 6`, [tenant]);
      exigir(prods.length >= 6, "Fixture comercial insuficiente");
      const [p1, p2, p3, p4, p5, p6] = prods as Array<{ id: string; precio: number; stock: number }>;

      let assertions = 0, failed = 0;
      function check(cond: unknown, label: string) {
        assertions++; if (!cond) failed++;
        console.log((cond ? "OK: " : "RED: ") + label);
      }
      let n = 0;
      const clave = (p: string) => `s2-quote-${p}-${++n}`;
      async function api(op: string, key: string, body: unknown, cred = estricta) {
        const r = await manejarOperacionApiV1(new Request("http://127.0.0.1/api/arm/v1/" + op, {
          method: "POST", headers: { "content-type": "application/json", "authorization": "Bearer " + cred.clave,
            "x-tenant-id": tenant, "idempotency-key": key }, body: JSON.stringify(body),
        }), op);
        return { status: r.status, body: await r.json() };
      }
      async function snapshot(tablas = COMERCIALES) {
        const result: Record<string, unknown[]> = {};
        for (const table of tablas) {
          const { rows } = await pool.query("select to_jsonb(t) as fila from " + table +
            " t where tenant_id=$1 order by to_jsonb(t)::text", [tenant]);
          result[table] = rows.map((r) => r.fila);
        }
        return result;
      }
      // Igualdad de contenido: la réplica sale de jsonb, que reordena las claves de los objetos.
      const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]))
          : v;
      const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
      const emitir = (who: string, items: Array<{ productoId: string; cantidad: number }>, tipoEntrega = "recojo", key = clave("emit")) =>
        api("emitirCotizacion", key, { resourceId: who, items, tipoEntrega });
      const confirmar = (who: string, q: { quote_id: string; version: number }, key = clave("conf"), extra: Record<string, unknown> = {}) =>
        api("confirmarCotizacion", key, { resourceId: who, quote_id: q.quote_id, version: q.version, ...extra });
      const stockDe = async (pid: string) =>
        Number((await pool.query("select stock from productos where tenant_id=$1 and id=$2", [tenant, pid])).rows[0].stock);
      const estadoCot = async (q: { quote_id: string; version: number }) =>
        (await pool.query("select estado from cotizaciones_carrito where tenant_id=$1 and quote_id=$2 and version=$3",
          [tenant, q.quote_id, q.version])).rows[0]?.estado;
      async function sinEfecto<T>(label: string, fn: () => Promise<T>, tablas = COMERCIALES): Promise<T> {
        const antes = await snapshot(tablas);
        const r = await fn();
        check(same(antes, await snapshot(tablas)), label + " — sin efecto comercial");
        return r;
      }

      console.log("Sandbox aislado verificado:", id);

      // 1. Emisión: referencia, versión, snapshot exacto, sin pedido ni reserva.
      const antesEmision = await snapshot(COMERCIALES.filter((t) => !t.startsWith("cotizacion")));
      const kEmit = clave("emit-a");
      const q1 = await emitir("sim-a", [{ productoId: p1.id, cantidad: 2 }], "recojo", kEmit);
      check(q1.status === 200 && UUID.test(q1.body?.quote_id) && q1.body?.version === 1 && q1.body?.estado === "emitida",
        "emitir devuelve quote_id (uuid), version 1 y estado emitida");
      check(q1.body?.lineas?.length === 1 && q1.body.lineas[0].productoId === p1.id && q1.body.lineas[0].cantidad === 2 &&
        q1.body.lineas[0].precio_unitario_bs === p1.precio && q1.body.total_bs === Math.round(p1.precio * 2 * 100) / 100 &&
        q1.body.envio_bs === 0 && q1.body.envioPorCotizar === false,
        "emitir devuelve líneas, precio unitario y total exactos del catálogo");
      const minutos = (Date.parse(q1.body?.vigenteHasta) - Date.now()) / 60000;
      check(minutos > 115 && minutos <= 121, "vigencia por defecto de 2 h");
      check(same(antesEmision, await snapshot(COMERCIALES.filter((t) => !t.startsWith("cotizacion")))),
        "emitir no crea pedidos ni reserva stock");
      const replayEmit = await emitir("sim-a", [{ productoId: p1.id, cantidad: 2 }], "recojo", kEmit);
      check(replayEmit.status === 200 && same(replayEmit.body, q1.body), "repetir emisión con la misma clave reproduce la respuesta");

      // 2. Misma intención → misma quote_id, versión 2; la anterior queda reemplazada y no se puede confirmar.
      const q1v2 = await emitir("sim-a", [{ productoId: p1.id, cantidad: 2 }]);
      check(q1v2.status === 200 && q1v2.body.quote_id === q1.body.quote_id && q1v2.body.version === 2,
        "volver a cotizar el mismo carrito sube la versión con la misma quote_id");
      check(await estadoCot(q1.body) === "reemplazada", "la versión anterior queda reemplazada");
      const viejo = await sinEfecto("confirmar versión reemplazada", () => confirmar("sim-a", q1.body));
      check(viejo.status === 409 && viejo.body?.codigo === "cotizacion_no_vigente", "versión reemplazada → 409 cotizacion_no_vigente");

      // 3. Modo estricto y compatibilidad legada.
      const sinRef = await sinEfecto("crearPedido estricto", () =>
        api("crearPedido", clave("legacy-strict"), { resourceId: "sim-c", tipoEntrega: "recojo", zona: null, items: [{ productoId: p6.id, cantidad: 1 }] }));
      check(sinRef.status === 422 && sinRef.body?.codigo === "cotizacion_requerida", "credencial estricta: crearPedido → 422 cotizacion_requerida");
      const legado = await api("crearPedido", clave("legacy"), { resourceId: "sim-c", tipoEntrega: "recojo", zona: null, items: [{ productoId: p6.id, cantidad: 1 }] }, legada);
      check(legado.status === 200 && typeof legado.body?.codigo === "string", "credencial legada: crearPedido sigue funcionando");
      const cotLegacy = (await pool.query("select cotizacion_id from pedidos where tenant_id=$1 and codigo=$2", [tenant, legado.body?.codigo])).rows[0];
      check(cotLegacy && cotLegacy.cotizacion_id === null, "pedido legado no queda ligado a cotización");

      // 4. Propiedad: cotización ajena o inexistente → la misma respuesta genérica.
      const ajena = await sinEfecto("cliente B confirma cotización de A", () => confirmar("sim-b", q1v2.body));
      check(ajena.status === 404 && ajena.body?.codigo === "cotizacion_invalida", "cotización ajena → 404 cotizacion_invalida");
      const inexistente = await sinEfecto("cotización inexistente", () =>
        confirmar("sim-a", { quote_id: "00000000-0000-4000-8000-000000000000", version: 1 }));
      check(inexistente.status === 404 && same(inexistente.body, ajena.body), "inexistente y ajena son indistinguibles");
      const mostrador = await sinEfecto("emitir como mostrador", () => emitir("mostrador", [{ productoId: p1.id, cantidad: 1 }]));
      check(mostrador.status === 422 && mostrador.body?.codigo === "pedido_invalido", "mostrador no puede cotizar");

      // 5. Confirmación vigente: un pedido exacto, ligado y con stock reservado una vez.
      const stockAntes = await stockDe(p1.id);
      const kConf = clave("conf-a");
      const ok = await confirmar("sim-a", q1v2.body, kConf);
      check(ok.status === 200 && ok.body?.quote_id === q1v2.body.quote_id && ok.body?.version === 2 &&
        ok.body?.total_bs === q1v2.body.total_bs && ok.body?.items?.length === 1 &&
        ok.body.items[0].precio_unitario_bs === p1.precio && ok.body.items[0].cantidad === 2,
        "confirmar crea el pedido con las líneas y totales del snapshot");
      const ligado = (await pool.query("select cotizacion_id, cotizacion_version from pedidos where tenant_id=$1 and codigo=$2",
        [tenant, ok.body?.codigo])).rows[0];
      check(ligado?.cotizacion_id === q1v2.body.quote_id && ligado?.cotizacion_version === 2, "el pedido referencia la cotización y su versión");
      check(await estadoCot(q1v2.body) === "consumida", "la cotización queda consumida");
      check(await stockDe(p1.id) === stockAntes - 2, "stock reservado una sola vez");
      const replay = await sinEfecto("replay de confirmación", () => confirmar("sim-a", q1v2.body, kConf));
      check(replay.status === 200 && same(replay.body, ok.body), "misma clave reproduce el mismo pedido");
      const otraClave = await sinEfecto("reconfirmar con otra clave", () => confirmar("sim-a", q1v2.body));
      check(otraClave.status === 409 && otraClave.body?.codigo === "cotizacion_no_vigente" &&
        otraClave.body?.detalles?.pedidoCodigo === ok.body?.codigo, "otra clave → 409 no_vigente con el código del pedido");

      // 6. Precio cambia: no hay pedido hasta aceptar la nueva versión.
      const r2 = (x: number) => Math.round(x * 100) / 100;
      const nuevoP2 = r2(p2.precio + 10);
      const qB = await emitir("sim-b", [{ productoId: p2.id, cantidad: 1 }]);
      await pool.query("update productos set precio_bs = precio_bs + 10 where tenant_id=$1 and id=$2", [tenant, p2.id]);
      const drift = await sinEfecto("precio cambiado", () => confirmar("sim-b", qB.body));
      const cambio = drift.body?.detalles?.cambios?.[0];
      check(drift.status === 409 && drift.body?.codigo === "cotizacion_cambiada" && cambio?.motivo === "precio" &&
        cambio?.antes_bs === p2.precio && cambio?.ahora_bs === nuevoP2,
        "precio cambiado → 409 cotizacion_cambiada con antes/ahora");
      check(await estadoCot(qB.body) === "emitida", "la cotización sigue emitida (rollback del savepoint)");
      const qB2 = await emitir("sim-b", [{ productoId: p2.id, cantidad: 1 }]);
      check(qB2.body?.quote_id === qB.body.quote_id && qB2.body?.version === 2 && qB2.body?.total_bs === nuevoP2,
        "nueva versión con el precio vigente");
      const okB = await confirmar("sim-b", qB2.body);
      check(okB.status === 200 && okB.body?.total_bs === nuevoP2, "aceptar la nueva versión crea el pedido al precio nuevo");

      // 7. Stock se agota después de cotizar: sin sobreventa.
      const qD = await emitir("sim-d", [{ productoId: p3.id, cantidad: 3 }]);
      await pool.query("update productos set stock = 2 where tenant_id=$1 and id=$2", [tenant, p3.id]);
      const sinStock = await sinEfecto("stock insuficiente", () => confirmar("sim-d", qD.body));
      check(sinStock.status === 409 && sinStock.body?.codigo === "cotizacion_cambiada" &&
        sinStock.body?.detalles?.cambios?.[0]?.motivo === "stock", "stock agotado → 409 cotizacion_cambiada (stock)");
      check(await stockDe(p3.id) === 2, "stock intacto, sin sobreventa");

      // 8. Producto deja de estar disponible.
      const qE = await emitir("sim-e", [{ productoId: p4.id, cantidad: 1 }]);
      await pool.query("update productos set visible_clientes = false where tenant_id=$1 and id=$2", [tenant, p4.id]);
      const oculto = await sinEfecto("producto no disponible", () => confirmar("sim-e", qE.body));
      check(oculto.status === 409 && oculto.body?.detalles?.cambios?.[0]?.motivo === "no_disponible",
        "producto retirado → 409 cotizacion_cambiada (no_disponible)");
      await pool.query("update productos set visible_clientes = true where tenant_id=$1 and id=$2", [tenant, p4.id]);

      // 9. Carrito cambia: la cotización anterior no aplica.
      const qF1 = await emitir("sim-f", [{ productoId: p5.id, cantidad: 1 }]);
      const qF2 = await emitir("sim-f", [{ productoId: p5.id, cantidad: 2 }]);
      check(qF2.body?.quote_id !== qF1.body?.quote_id && qF2.body?.version === 1, "otro carrito → otra quote_id");
      const carritoViejo = await sinEfecto("carrito anterior", () => confirmar("sim-f", qF1.body));
      check(carritoViejo.status === 409 && carritoViejo.body?.codigo === "cotizacion_no_vigente", "carrito anterior → 409 no_vigente");
      const qF3 = await emitir("sim-f", [{ productoId: p5.id, cantidad: 2 }], "delivery");
      check(qF3.body?.quote_id !== qF2.body?.quote_id, "cambiar el tipo de entrega es otra intención");

      // 10. Vencimiento (se fuerza en el sandbox desactivando el trigger solo para preparar el caso).
      const qG = await emitir("sim-g", [{ productoId: p5.id, cantidad: 1 }]);
      await pool.query("alter table cotizaciones_carrito disable trigger cotizaciones_carrito_inmutable");
      await pool.query("update cotizaciones_carrito set vigente_hasta = now() - interval '1 second' where tenant_id=$1 and quote_id=$2",
        [tenant, qG.body.quote_id]);
      await pool.query("alter table cotizaciones_carrito enable trigger cotizaciones_carrito_inmutable");
      const vencida = await sinEfecto("cotización vencida", () => confirmar("sim-g", qG.body));
      check(vencida.status === 409 && vencida.body?.codigo === "cotizacion_vencida", "vencida → 409 cotizacion_vencida");

      // 11. Inmutabilidad en la base.
      const rechaza = async (q: string, params: unknown[]) => {
        try { await pool.query(q, params); return false; } catch { return true; }
      };
      check(await rechaza("update cotizaciones_carrito set total_bs = total_bs + 1 where tenant_id=$1 and quote_id=$2",
        [tenant, qB2.body.quote_id]), "la base impide cambiar importes de una cotización");
      check(await rechaza("update cotizacion_lineas set precio_unitario_bs = 1 where tenant_id=$1 and quote_id=$2",
        [tenant, qB2.body.quote_id]), "la base impide cambiar líneas");
      check(await rechaza("update cotizaciones_carrito set estado='emitida', consumida_en=null where tenant_id=$1 and quote_id=$2 and version=2",
        [tenant, qB2.body.quote_id]), "una cotización consumida no se reabre");

      // 12. Concurrencia: misma cotización, dos claves → un pedido.
      const qH = await emitir("sim-h", [{ productoId: p6.id, cantidad: 1 }]);
      const stockH = await stockDe(p6.id);
      const pedidosAntes = Number((await pool.query("select count(*) from pedidos where tenant_id=$1", [tenant])).rows[0].count);
      const carrera = await Promise.all([confirmar("sim-h", qH.body), confirmar("sim-h", qH.body)]);
      const estados = carrera.map((r) => r.status).sort();
      check(same(estados, [200, 409]) && carrera.some((r) => r.body?.codigo === "cotizacion_no_vigente"),
        "dos confirmaciones simultáneas: una 200 y otra 409 no_vigente");
      const pedidosDespues = Number((await pool.query("select count(*) from pedidos where tenant_id=$1", [tenant])).rows[0].count);
      check(pedidosDespues === pedidosAntes + 1 && await stockDe(p6.id) === stockH - 1, "un pedido y una reserva");

      // 13. Delivery: el envío no se declara cotizado.
      const qI = await emitir("sim-i", [{ productoId: p5.id, cantidad: 1 }], "delivery");
      check(qI.status === 200 && qI.body?.envio_bs === null && qI.body?.envioPorCotizar === true && qI.body?.total_bs === p5.precio,
        "delivery: envio_bs null, por cotizar, total = subtotal");
      const okI = await confirmar("sim-i", qI.body, clave("conf-i"), { direccion: "Calle de prueba 1" });
      check(okI.status === 200 && okI.body?.tipoEntrega === "delivery" && okI.body?.envio_bs === 0 && okI.body?.total_bs === p5.precio,
        "confirmar delivery crea el pedido sin costo de envío inventado");

      // 14. Líneas repetidas se agrupan.
      const qJ = await emitir("sim-j", [{ productoId: p5.id, cantidad: 1 }, { productoId: p5.id.toLowerCase(), cantidad: 1 }]);
      check(qJ.status === 200 && qJ.body?.lineas?.length === 1 && qJ.body.lineas[0].cantidad === 2, "productos repetidos se agrupan en una línea");

      console.log("ARM #5: assertions=" + assertions + " passed=" + (assertions - failed) + " failed=" + failed);
      return failed ? 1 : 0;
    } finally { await pool.end(); }
  } finally {
    try { unlinkSync(lock); } catch { /* conservar si no se puede */ }
  }
}

if (process.argv.length !== 3) {
  console.error("Uso: tsx scripts/prueba-cotizaciones.ts <sandbox nuevo>");
  process.exitCode = 2;
} else {
  main(resolve(process.argv[2])).then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(e instanceof Preparacion ? "Preparación fallida: " + e.message : e);
    console.error("Conservar el sandbox y no reutilizarlo si fue consumido.");
    process.exitCode = 2;
  });
}
