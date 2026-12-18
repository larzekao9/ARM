/** ARM #6 — sondas RED de comprobantes ambiguos (no cambia código funcional).
 * Solo sandbox nuevo del perfil s2-guardrail (fixture ARM c522372); sin red HTTP, IA ni .env.local.
 * EXIT 0: invariantes comprobadas; 1: RED (defectos reproducidos); 2: preparación fallida.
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

const PNG_B64 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64),
]).toString("base64");

const TABLAS_COMERCIALES = [
  "comprobantes",
  "imagenes_comprobante",
  "pedidos",
  "cotizaciones_envio",
  "tareas_humanas",
  "auditoria",
  "ventas",
  "eventos_salida",
];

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
      writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "arm_receipts_red_started", pid: process.pid }), { flag: "wx" });

      const { migrate } = await import("drizzle-orm/node-postgres/migrator");
      await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
      const { sembrar } = await import("../arm/src/models/db/seed");
      const { crearCredencialApi } = await import("../arm/src/models/api-arm");
      const { manejarOperacionApiV1 } = await import("../arm/src/controllers/api-arm");
      const { aprobarComprobante } = await import("../arm/src/models/pagos");
      const { cotizarEnvioDePedido, crearPedidoDe, elegirPagoEnvio, registrarDatosDelivery } = await import("../arm/src/models/pedidos");

      const tenant = "s2-receipt-red";
      await sembrar(tenant, "demo");
      const clientes = [
        "cli-unico",
        "cli-e20-igual",
        "cli-dos-distintos",
        "cli-envio-igual",
        "cli-envio-distinto",
        "cli-ajeno-a",
        "cli-ajeno-b",
      ];
      await db.insert(schema.clientes).values(clientes.map((resourceId) => ({ tenantId: tenant, resourceId })));
      const cred = await crearCredencialApi(tenant, { nombre: "Prueba comprobantes RED" });
      const hoy = new Date().toISOString().slice(0, 10);

      let assertions = 0, failed = 0;
      function check(cond: unknown, label: string) {
        assertions++;
        if (!cond) failed++;
        console.log((cond ? "OK: " : "RED: ") + label);
      }

      async function api(op: string, key: string, body: unknown) {
        const r = await manejarOperacionApiV1(new Request("http://127.0.0.1/api/arm/v1/" + op, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "authorization": "Bearer " + cred.clave,
            "x-tenant-id": tenant,
            "idempotency-key": key,
          },
          body: JSON.stringify(body),
        }), op);
        return { status: r.status, body: await r.json() };
      }

      async function snapshot() {
        const result: Record<string, unknown[]> = {};
        for (const table of TABLAS_COMERCIALES) {
          const { rows } = await pool.query(
            "select to_jsonb(t) as fila from " + table + " t where tenant_id=$1 order by to_jsonb(t)::text",
            [tenant],
          );
          result[table] = rows.map((r) => r.fila);
        }
        return result;
      }

      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const datos = (montoBs: number, nroOperacion: string) => ({
        montoBs,
        fechaOperacion: hoy,
        nroOperacion,
        destinatario: "Ferretería El Tornillo Feliz S.R.L.",
      });

      const crearRecojo = (resourceId: string, productoId: string) =>
        crearPedidoDe(tenant, { resourceId, tipoEntrega: "recojo", zona: null, items: [{ productoId, cantidad: 1 }] });

      async function prepararEnvioPorPagar(resourceId: string, productoId: string, costoEnvioBs: number, opPagoPedido: string) {
        const ped = await crearPedidoDe(tenant, { resourceId, tipoEntrega: "delivery", zona: null, items: [{ productoId, cantidad: 1 }] });
        const reg = await api("registrarComprobante", `prep-env-${opPagoPedido}`, {
          resourceId,
          imagenBase64: PNG_B64,
          datosLeidos: datos(ped.total_bs, opPagoPedido),
        });
        exigir(reg.status === 200 && reg.body?.ok === true, "Preparación comprobante pedido delivery falló");
        const ap = await aprobarComprobante(tenant, reg.body.comprobanteId, "dueno@prueba");
        exigir(ap.ok, "Aprobación humana de pedido delivery falló");
        const rd = await registrarDatosDelivery(tenant, {
          resourceId,
          pedidoCodigo: ped.codigo,
          texto: "Mi ubicación https://maps.google.com/?q=-17.78,-63.18 y teléfono 71234567",
        });
        exigir(rd.ok, "Registro de datos delivery falló");
        const cot = await cotizarEnvioDePedido(tenant, ped.codigo, {
          costoClienteBs: costoEnvioBs,
          transportista: "Moto Express",
          usuario: "dueno@prueba",
        });
        exigir(cot.ok, "Cotización de envío falló");
        const el = await elegirPagoEnvio(tenant, { resourceId, modalidad: "tienda", pedidoCodigo: ped.codigo });
        exigir(el.ok && el.estado === "por_pagar", "Elección pago envío tienda falló");
        return ped;
      }

      console.log("Sandbox aislado verificado:", id);

      // 1. Control: un solo pedido pendiente -> asociación inequívoca, queda por_validar (nunca pagado).
      const pUnico = await crearRecojo("cli-unico", "PL-001"); // 38 Bs
      const rUnico = await api("registrarComprobante", "red-unico-1", {
        resourceId: "cli-unico",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pUnico.total_bs, "OP-RED-UNICO-1"),
      });
      check(
        rUnico.status === 200 && rUnico.body?.ok === true && rUnico.body?.pedidoCodigo === pUnico.codigo &&
          rUnico.body?.concepto === "pedido" && rUnico.body?.estado === "por_validar",
        "Control: 1 pedido pendiente registra en por_validar contra ese pedido",
      );

      // 2. RED (E20): dos pedidos abiertos del mismo cliente con igual importe (Bs 38) sin referencia explícita.
      const pE20a = await crearRecojo("cli-e20-igual", "PL-001");
      const pE20b = await crearRecojo("cli-e20-igual", "PL-001");
      exigir(pE20a.total_bs === pE20b.total_bs, "E20 requiere dos pedidos con mismo importe");
      const preE20 = await snapshot();
      const rE20 = await api("registrarComprobante", "red-e20-1", {
        resourceId: "cli-e20-igual",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pE20a.total_bs, "OP-RED-E20-1"),
      });
      const postE20 = await snapshot();
      console.log("EVIDENCIA E20 (2 pedidos igual monto): HTTP", rE20.status,
        "asociado =", rE20.body?.pedidoCodigo ?? rE20.body?.codigo,
        "comprobantes nuevos =", postE20.comprobantes.length - preE20.comprobantes.length);
      check(
        rE20.status === 409 && rE20.body?.codigo === "comprobante_ambiguo" && same(preE20, postE20),
        "E20: dos pedidos abiertos con mismo importe rechazan con comprobante_ambiguo (409) y cero escrituras",
      );

      // 3. RED: dos pedidos abiertos con distinto importe sin referencia explícita (no decidir por último ni OCR).
      const pDist1 = await crearRecojo("cli-dos-distintos", "PL-001"); // 38 Bs
      const pDist2 = await crearRecojo("cli-dos-distintos", "TO-001"); // 18 Bs
      exigir(pDist1.total_bs !== pDist2.total_bs, "Caso requiere dos pedidos con importes distintos");
      const preDist = await snapshot();
      const rDist = await api("registrarComprobante", "red-dist-1", {
        resourceId: "cli-dos-distintos",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pDist1.total_bs, "OP-RED-DIST-1"),
      });
      const postDist = await snapshot();
      console.log("EVIDENCIA 2 pedidos distinto monto: HTTP", rDist.status,
        "asociado =", rDist.body?.pedidoCodigo ?? rDist.body?.codigo,
        "esperado sin ref = ambiguo");
      check(
        rDist.status === 409 && rDist.body?.codigo === "comprobante_ambiguo" && same(preDist, postDist),
        "Dos pedidos abiertos con distinto importe sin referencia explícita rechazan con comprobante_ambiguo y cero escrituras",
      );

      // 4. RED: envío por pagar coincide en importe con pedido pendiente de productos (Bs 38 vs Bs 38).
      const pEnvIgual = await prepararEnvioPorPagar("cli-envio-igual", "TO-001", 38, "OP-RED-PRE-ENV1");
      const pProdIgual = await crearRecojo("cli-envio-igual", "PL-001"); // 38 Bs
      exigir(pProdIgual.total_bs === 38, "Fixture pedido productos debe ser 38 Bs");
      const preEnvIgual = await snapshot();
      const rEnvIgual = await api("registrarComprobante", "red-env-igual-1", {
        resourceId: "cli-envio-igual",
        imagenBase64: PNG_B64,
        datosLeidos: datos(38, "OP-RED-ENV-IGUAL-1"),
      });
      const postEnvIgual = await snapshot();
      console.log("EVIDENCIA envío==pedido (38 vs 38): HTTP", rEnvIgual.status,
        "asociado =", rEnvIgual.body?.pedidoCodigo ?? rEnvIgual.body?.codigo,
        "concepto =", rEnvIgual.body?.concepto ?? "-",
        "envio de =", pEnvIgual.codigo, "pedido =", pProdIgual.codigo);
      check(
        rEnvIgual.status === 409 && rEnvIgual.body?.codigo === "comprobante_ambiguo" && same(preEnvIgual, postEnvIgual),
        "Importe de envío igual al total de productos rechaza con comprobante_ambiguo y cero escrituras",
      );

      // 5. RED: envío por pagar (Bs 25) y pedido pendiente (Bs 38) — no inferir concepto por monto OCR.
      await prepararEnvioPorPagar("cli-envio-distinto", "TO-001", 25, "OP-RED-PRE-ENV2");
      await crearRecojo("cli-envio-distinto", "PL-001"); // 38 Bs
      const preEnvDist = await snapshot();
      const rEnvDist = await api("registrarComprobante", "red-env-dist-1", {
        resourceId: "cli-envio-distinto",
        imagenBase64: PNG_B64,
        datosLeidos: datos(25, "OP-RED-ENV-DIST-1"),
      });
      const postEnvDist = await snapshot();
      console.log("EVIDENCIA envío vs pedido distinto monto (25 vs 38): HTTP", rEnvDist.status,
        "asociado =", rEnvDist.body?.pedidoCodigo ?? rEnvDist.body?.codigo,
        "concepto =", rEnvDist.body?.concepto ?? "-");
      check(
        rEnvDist.status === 409 && rEnvDist.body?.codigo === "comprobante_ambiguo" && same(preEnvDist, postEnvDist),
        "Pedido y envío pendientes a la vez no infieren concepto por monto OCR: comprobante_ambiguo y cero escrituras",
      );

      // 6. RED: referencia explícita a pedido más antiguo debe asociar a ese pedido, no al más reciente.
      const rExp = await api("registrarComprobante", "red-explicito-1", {
        resourceId: "cli-e20-igual",
        imagenBase64: PNG_B64,
        pedidoCodigo: pE20a.codigo,
        concepto: "pedido",
        datosLeidos: datos(pE20a.total_bs, "OP-RED-EXP-1"),
      });
      console.log("EVIDENCIA referencia explícita a pedido antiguo (" + pE20a.codigo + "): HTTP",
        rExp.status, "asociado =", rExp.body?.pedidoCodigo ?? rExp.body?.codigo);
      check(
        rExp.status === 200 && rExp.body?.pedidoCodigo === pE20a.codigo && rExp.body?.concepto === "pedido" &&
          rExp.body?.estado === "por_validar",
        "Referencia explícita (pedidoCodigo + concepto) asocia al pedido elegido y no al más reciente",
      );

      // 7. RED: cliente A intenta asociar comprobante al pedidoCodigo de cliente B (teniendo A su propio pedido).
      await crearRecojo("cli-ajeno-a", "PL-001");
      const pAjenoB = await crearRecojo("cli-ajeno-b", "PL-001");
      const preAjeno = await snapshot();
      const rAjeno = await api("registrarComprobante", "red-ajeno-1", {
        resourceId: "cli-ajeno-a",
        imagenBase64: PNG_B64,
        pedidoCodigo: pAjenoB.codigo,
        concepto: "pedido",
        datosLeidos: datos(pAjenoB.total_bs, "OP-RED-AJENO-1"),
      });
      const postAjeno = await snapshot();
      console.log("EVIDENCIA pedido ajeno (" + pAjenoB.codigo + " desde cli-ajeno-a): HTTP",
        rAjeno.status, "respuesta =", rAjeno.body?.pedidoCodigo ?? rAjeno.body?.codigo);
      check(
        rAjeno.status === 404 && rAjeno.body?.codigo === "sin_pedido_por_pagar" && same(preAjeno, postAjeno),
        "Comprobante con pedidoCodigo de otro cliente rechaza con 404 sin revelar datos ni escribir",
      );

      console.log("ARM #6 RED: assertions=" + assertions + " passed=" + (assertions - failed) + " failed=" + failed);
      return failed ? 1 : 0;
    } finally {
      await pool.end();
    }
  } finally {
    try { unlinkSync(lock); } catch { /* conservar si no se puede */ }
  }
}

if (process.argv.length !== 3) {
  console.error("Uso: tsx scripts/prueba-comprobantes-ambiguos-red.ts <sandbox nuevo>");
  process.exitCode = 2;
} else {
  main(resolve(process.argv[2])).then((code) => { process.exitCode = code; }).catch(() => {
    console.error("Preparación fallida; conservar sandbox y no reutilizar si fue consumido.");
    process.exitCode = 2;
  });
}
