/** ARM #6 — suite GREEN de comprobantes ambiguos y asociación determinista.
 * Solo sandbox nuevo del perfil s2-guardrail (fixture ARM c522372); sin red HTTP, IA ni .env.local.
 * Corre la API v1 en proceso (manejarOperacionApiV1) y valida estado final, concurrencia y auditoría.
 * EXIT 0: todas las invariantes; 1: alguna falla; 2: preparación fallida.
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
  "ventas",
  "eventos_salida",
];

function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      o[k] = canon((v as Record<string, unknown>)[k]);
    }
    return o;
  }
  return v;
}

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
      writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "arm_receipts_green_started", pid: process.pid }), { flag: "wx" });

      const { migrate } = await import("drizzle-orm/node-postgres/migrator");
      await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
      const { sembrar } = await import("../arm/src/models/db/seed");
      const { crearCredencialApi } = await import("../arm/src/models/api-arm");
      const { manejarOperacionApiV1 } = await import("../arm/src/controllers/api-arm");
      const { aprobarComprobante } = await import("../arm/src/models/pagos");
      const {
        cancelarPedido,
        cotizarEnvioDePedido,
        crearPedidoDe,
        elegirPagoEnvio,
        registrarDatosDelivery,
      } = await import("../arm/src/models/pedidos");

      const tenant = "s2-receipt-green";
      const tenantOtro = "s2-receipt-otro";
      await sembrar(tenant, "demo");
      await sembrar(tenantOtro, "demo");

      const clientes = [
        "cli-unico",
        "cli-e20",
        "cli-distintos",
        "cli-envio-igual",
        "cli-envio-distinto",
        "cli-ajeno-a",
        "cli-ajeno-b",
        "cli-estados",
        "cli-conc-envio",
        "cli-conc-pedido",
      ];
      await db.insert(schema.clientes).values(clientes.map((resourceId) => ({ tenantId: tenant, resourceId })));
      await db.insert(schema.clientes).values([{ tenantId: tenantOtro, resourceId: "cli-unico" }]);

      const cred = await crearCredencialApi(tenant, { nombre: "Suite comprobantes GREEN" });
      const credOtro = await crearCredencialApi(tenantOtro, { nombre: "Suite comprobantes otro tenant" });
      const hoy = new Date().toISOString().slice(0, 10);

      let assertions = 0, failed = 0;
      function check(cond: unknown, label: string) {
        assertions++;
        if (!cond) failed++;
        console.log((cond ? "OK: " : "FAIL: ") + label);
      }

      async function apiCon(t: string, clave: string, op: string, key: string, body: unknown) {
        const r = await manejarOperacionApiV1(new Request("http://127.0.0.1/api/arm/v1/" + op, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "authorization": "Bearer " + clave,
            "x-tenant-id": t,
            "idempotency-key": key,
          },
          body: JSON.stringify(body),
        }), op);
        return { status: r.status, replay: r.headers.get("x-idempotency-replay") === "true", body: await r.json() };
      }

      const api = (op: string, key: string, body: unknown) => apiCon(tenant, cred.clave, op, key, body);

      async function snapshot(t = tenant) {
        const result: Record<string, unknown[]> = {};
        for (const table of TABLAS_COMERCIALES) {
          const { rows } = await pool.query(
            "select to_jsonb(t) as fila from " + table + " t where tenant_id=$1 order by to_jsonb(t)::text",
            [t],
          );
          result[table] = rows.map((r) => r.fila);
        }
        const { rows: audComp } = await pool.query(
          "select to_jsonb(t) as fila from auditoria t where tenant_id=$1 and entidad='comprobante' order by to_jsonb(t)::text",
          [t],
        );
        result.auditoria_comprobante = audComp.map((r) => r.fila);
        return result;
      }

      const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
      const datos = (montoBs: number, nroOperacion: string) => ({
        montoBs,
        fechaOperacion: hoy,
        nroOperacion,
        destinatario: "Ferretería El Tornillo Feliz S.R.L.",
      });
      const crearRecojo = (resourceId: string, productoId: string, t = tenant) =>
        crearPedidoDe(t, { resourceId, tipoEntrega: "recojo", zona: null, items: [{ productoId, cantidad: 1 }] });

      async function prepararEnvioPorPagar(resourceId: string, productoId: string, costoEnvioBs: number, opPagoPedido: string) {
        const ped = await crearPedidoDe(tenant, { resourceId, tipoEntrega: "delivery", zona: null, items: [{ productoId, cantidad: 1 }] });
        const reg = await api("registrarComprobante", `prep-env-${opPagoPedido}`, {
          resourceId,
          imagenBase64: PNG_B64,
          pedidoCodigo: ped.codigo,
          concepto: "pedido",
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

      // 1. Un pedido pendiente (E19): registra por_validar, nunca pagado, con replay idempotente.
      const pUnico = await crearRecojo("cli-unico", "PL-001"); // 38 Bs
      const rUnico = await api("registrarComprobante", "green-unico-1", {
        resourceId: "cli-unico",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pUnico.total_bs, "OP-G-UNICO-1"),
      });
      check(
        rUnico.status === 200 && !rUnico.replay && rUnico.body?.ok === true &&
          rUnico.body?.pedidoCodigo === pUnico.codigo && rUnico.body?.concepto === "pedido" &&
          rUnico.body?.estado === "por_validar" && rUnico.body?.validaciones?.legible === true &&
          rUnico.body?.validaciones?.monto_ok === true,
        "1. Un pedido pendiente (E19) asocia inequívocamente en por_validar",
      );
      const { rows: pedUnicoRow } = await pool.query(
        "select pago_estado, pedido_estado from pedidos where tenant_id=$1 and codigo=$2",
        [tenant, pUnico.codigo],
      );
      check(
        pedUnicoRow[0]?.pago_estado === "por_validar" && pedUnicoRow[0]?.pedido_estado === "creado",
        "1b. El pedido queda en pago_estado=por_validar (nunca pagado por IA)",
      );
      const snapPostUnico = await snapshot();
      const rUnicoReplay = await api("registrarComprobante", "green-unico-1", {
        resourceId: "cli-unico",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pUnico.total_bs, "OP-G-UNICO-1"),
      });
      check(
        rUnicoReplay.status === 200 && rUnicoReplay.replay &&
          same(rUnicoReplay.body, rUnico.body) && same(snapPostUnico, await snapshot()),
        "1c. Replay idempotente devuelve mismo resultado sin duplicar comprobante ni tarea",
      );

      // 2. Caso E20: 2 pedidos abiertos con igual importe (Bs 38).
      const pE20a = await crearRecojo("cli-e20", "PL-001");
      const pE20b = await crearRecojo("cli-e20", "PL-001");
      const preE20 = await snapshot();
      const rE20 = await api("registrarComprobante", "green-e20-amb", {
        resourceId: "cli-e20",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pE20a.total_bs, "OP-G-E20-1"),
      });
      check(
        rE20.status === 409 && rE20.body?.codigo === "comprobante_ambiguo" &&
          Array.isArray(rE20.body?.detalles?.candidatos) && rE20.body.detalles.candidatos.length === 2 &&
          rE20.body.detalles.candidatos.some((c: any) => c.pedidoCodigo === pE20a.codigo && c.concepto === "pedido") &&
          rE20.body.detalles.candidatos.some((c: any) => c.pedidoCodigo === pE20b.codigo && c.concepto === "pedido") &&
          same(preE20, await snapshot()),
        "2. E20: dos pedidos abiertos con mismo importe devuelven 409 comprobante_ambiguo y cero escrituras",
      );
      const rE20Replay = await api("registrarComprobante", "green-e20-amb", {
        resourceId: "cli-e20",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pE20a.total_bs, "OP-G-E20-1"),
      });
      check(
        rE20Replay.status === 409 && rE20Replay.replay && same(rE20Replay.body, rE20.body) &&
          same(preE20, await snapshot()),
        "2b. Replay idempotente de 409 comprobante_ambiguo mantiene cero escrituras",
      );
      // Desambiguación explícita hacia el pedido más antiguo (en minúsculas para verificar normalización).
      const rE20Exp = await api("registrarComprobante", "green-e20-exp", {
        resourceId: "cli-e20",
        imagenBase64: PNG_B64,
        pedidoCodigo: pE20a.codigo.toLowerCase(),
        concepto: "pedido",
        datosLeidos: datos(pE20a.total_bs, "OP-G-E20-1"),
      });
      check(
        rE20Exp.status === 200 && rE20Exp.body?.pedidoCodigo === pE20a.codigo &&
          rE20Exp.body?.concepto === "pedido" && rE20Exp.body?.estado === "por_validar",
        "2c. Con pedidoCodigo explícito asocia al pedido más antiguo elegido (y no al más reciente)",
      );
      const { rows: e20Estados } = await pool.query(
        "select codigo, pago_estado from pedidos where tenant_id=$1 and codigo in ($2,$3) order by codigo",
        [tenant, pE20a.codigo, pE20b.codigo],
      );
      check(
        e20Estados[0]?.pago_estado === "por_validar" && e20Estados[1]?.pago_estado === "pendiente",
        "2d. El pedido más reciente no elegido permanece pendiente sin alterarse",
      );

      // 3. Dos pedidos abiertos con distinto importe sin referencia explícita.
      const pDist1 = await crearRecojo("cli-distintos", "PL-001"); // 38 Bs
      await crearRecojo("cli-distintos", "TO-001"); // 18 Bs
      const preDist = await snapshot();
      const rDist = await api("registrarComprobante", "green-dist-amb", {
        resourceId: "cli-distintos",
        imagenBase64: PNG_B64,
        datosLeidos: datos(pDist1.total_bs, "OP-G-DIST-1"),
      });
      check(
        rDist.status === 409 && rDist.body?.codigo === "comprobante_ambiguo" &&
          rDist.body?.detalles?.candidatos?.length === 2 && same(preDist, await snapshot()),
        "3. Dos pedidos con distinto importe sin referencia devuelven 409 comprobante_ambiguo y cero escrituras",
      );

      // 4. Envío por pagar coincide en importe con pedido pendiente (38 vs 38).
      const pEnvIgual = await prepararEnvioPorPagar("cli-envio-igual", "TO-001", 38, "OP-G-PRE-ENV1");
      const pProdIgual = await crearRecojo("cli-envio-igual", "PL-001"); // 38 Bs
      const preEnvIgual = await snapshot();
      const rEnvIgual = await api("registrarComprobante", "green-env-igual-amb", {
        resourceId: "cli-envio-igual",
        imagenBase64: PNG_B64,
        datosLeidos: datos(38, "OP-G-ENV-IGUAL-1"),
      });
      check(
        rEnvIgual.status === 409 && rEnvIgual.body?.codigo === "comprobante_ambiguo" &&
          rEnvIgual.body?.detalles?.candidatos?.length === 2 &&
          rEnvIgual.body.detalles.candidatos.some((c: any) => c.pedidoCodigo === pEnvIgual.codigo && c.concepto === "envio" && c.montoBs === 38) &&
          rEnvIgual.body.detalles.candidatos.some((c: any) => c.pedidoCodigo === pProdIgual.codigo && c.concepto === "pedido" && c.montoBs === 38) &&
          same(preEnvIgual, await snapshot()),
        "4. Importe de envío igual a total de productos devuelve 409 comprobante_ambiguo y cero escrituras",
      );
      // Desambiguación eligiendo concepto="envio" explícito.
      const rEnvRes = await api("registrarComprobante", "green-env-igual-res", {
        resourceId: "cli-envio-igual",
        imagenBase64: PNG_B64,
        pedidoCodigo: pEnvIgual.codigo,
        concepto: "envio",
        datosLeidos: datos(38, "OP-G-ENV-IGUAL-1"),
      });
      check(
        rEnvRes.status === 200 && rEnvRes.body?.pedidoCodigo === pEnvIgual.codigo &&
          rEnvRes.body?.concepto === "envio" && rEnvRes.body?.estado === "por_validar",
        "4b. Desambiguación explícita a concepto=envio asocia al envío y deja por_validar",
      );
      const { rows: prodSinTocar } = await pool.query(
        "select pago_estado from pedidos where tenant_id=$1 and codigo=$2",
        [tenant, pProdIgual.codigo],
      );
      check(
        prodSinTocar[0]?.pago_estado === "pendiente",
        "4c. Asociar comprobante de envío mantiene separado el pedido de productos (sigue pendiente)",
      );

      // 5. Envío (Bs 25) vs pedido pendiente (Bs 38): no inferir concepto por monto OCR.
      await prepararEnvioPorPagar("cli-envio-distinto", "TO-001", 25, "OP-G-PRE-ENV2");
      await crearRecojo("cli-envio-distinto", "PL-001"); // 38 Bs
      const preEnvDist = await snapshot();
      const rEnvDist = await api("registrarComprobante", "green-env-dist-amb", {
        resourceId: "cli-envio-distinto",
        imagenBase64: PNG_B64,
        datosLeidos: datos(25, "OP-G-ENV-DIST-1"),
      });
      check(
        rEnvDist.status === 409 && rEnvDist.body?.codigo === "comprobante_ambiguo" &&
          same(preEnvDist, await snapshot()),
        "5. Pedido y envío pendientes no infieren concepto por monto OCR: 409 y cero escrituras",
      );

      // 6. Aislamiento: cliente A usa pedidoCodigo de cliente B; tenant B usa pedidoCodigo de tenant A.
      await crearRecojo("cli-ajeno-a", "PL-001");
      const pAjenoB = await crearRecojo("cli-ajeno-b", "PL-001");
      const preAjeno = await snapshot();
      const rAjeno = await api("registrarComprobante", "green-ajeno-cli", {
        resourceId: "cli-ajeno-a",
        imagenBase64: PNG_B64,
        pedidoCodigo: pAjenoB.codigo,
        concepto: "pedido",
        datosLeidos: datos(pAjenoB.total_bs, "OP-G-AJENO-1"),
      });
      check(
        rAjeno.status === 404 && rAjeno.body?.codigo === "sin_pedido_por_pagar" &&
          !JSON.stringify(rAjeno.body).includes(pAjenoB.codigo) && same(preAjeno, await snapshot()),
        "6. Cliente A usando pedidoCodigo de cliente B: 404 sin revelar datos ni escribir",
      );
      const preTenantOtro = await snapshot(tenantOtro);
      const rAjenoTenant = await apiCon(tenantOtro, credOtro.clave, "registrarComprobante", "green-ajeno-ten", {
        resourceId: "cli-unico",
        imagenBase64: PNG_B64,
        pedidoCodigo: pUnico.codigo,
        concepto: "pedido",
        datosLeidos: datos(pUnico.total_bs, "OP-G-AJENO-2"),
      });
      check(
        rAjenoTenant.status === 404 && rAjenoTenant.body?.codigo === "sin_pedido_por_pagar" &&
          same(preTenantOtro, await snapshot(tenantOtro)),
        "6b. Tenant B usando pedidoCodigo de tenant A: 404 sin revelar datos ni escribir",
      );

      // 7. Pedido cancelado, pedido ya pagado y concepto envio inexistente.
      const pCanc = await crearRecojo("cli-estados", "PL-001");
      const canc = await cancelarPedido(tenant, {
        codigo: pCanc.codigo,
        resourceId: "cli-estados",
        motivo: "Prueba cancelado",
        usuario: "cliente:cli-estados",
      });
      exigir(canc.ok, "Cancelación de fixture falló");
      const preCanc = await snapshot();
      const rCanc = await api("registrarComprobante", "green-cancelado", {
        resourceId: "cli-estados",
        imagenBase64: PNG_B64,
        pedidoCodigo: pCanc.codigo,
        concepto: "pedido",
        datosLeidos: datos(pCanc.total_bs, "OP-G-CANC-1"),
      });
      check(
        rCanc.status === 404 && rCanc.body?.codigo === "sin_pedido_por_pagar" && same(preCanc, await snapshot()),
        "7. Pedido cancelado rechaza con 404 y cero escrituras",
      );

      // Pedido ya pagado (aprobado por humano).
      const pPag = await crearRecojo("cli-estados", "TO-001");
      const rPag1 = await api("registrarComprobante", "green-pag-1", {
        resourceId: "cli-estados",
        imagenBase64: PNG_B64,
        pedidoCodigo: pPag.codigo,
        concepto: "pedido",
        datosLeidos: datos(pPag.total_bs, "OP-G-PAG-1"),
      });
      exigir(rPag1.status === 200, "Registro previo a aprobación humana falló");
      const apHum = await aprobarComprobante(tenant, rPag1.body.comprobanteId, "dueno@prueba");
      check(apHum.ok, "7b. Aprobación humana de comprobante sigue funcionando");
      const { rows: audAp } = await pool.query(
        "select quien, accion from auditoria where tenant_id=$1 and entidad='comprobante' and entidad_id=$2 and accion='comprobante_aprobado'",
        [tenant, String(rPag1.body.comprobanteId)],
      );
      check(audAp.length === 1 && audAp[0].quien === "dueno@prueba", "7c. Auditoría registra aprobación exclusivamente humana");
      const preYaPag = await snapshot();
      const rYaPag = await api("registrarComprobante", "green-ya-pagado", {
        resourceId: "cli-estados",
        imagenBase64: PNG_B64,
        pedidoCodigo: pPag.codigo,
        concepto: "pedido",
        datosLeidos: datos(pPag.total_bs, "OP-G-PAG-2"),
      });
      check(
        rYaPag.status === 404 && rYaPag.body?.codigo === "sin_pedido_por_pagar" && same(preYaPag, await snapshot()),
        "7d. Pedido ya pagado rechaza nuevo comprobante de concepto=pedido con 404 y cero escrituras",
      );
      const rSinEnv = await api("registrarComprobante", "green-sin-env", {
        resourceId: "cli-estados",
        imagenBase64: PNG_B64,
        pedidoCodigo: pPag.codigo,
        concepto: "envio",
        datosLeidos: datos(20, "OP-G-SIN-ENV"),
      });
      check(
        rSinEnv.status === 404 && rSinEnv.body?.codigo === "sin_pedido_por_pagar" && same(preYaPag, await snapshot()),
        "7e. Pedido sin envío por_pagar rechaza concepto=envio con 404 y cero escrituras",
      );

      // 8. Concurrencia: dos comprobantes simultáneos para el mismo envío por_pagar.
      const pConcEnv = await prepararEnvioPorPagar("cli-conc-envio", "TO-001", 20, "OP-G-PRE-CONC");
      const [cEnv1, cEnv2] = await Promise.all([
        api("registrarComprobante", "green-conc-env-1", {
          resourceId: "cli-conc-envio",
          imagenBase64: PNG_B64,
          pedidoCodigo: pConcEnv.codigo,
          concepto: "envio",
          datosLeidos: datos(20, "OP-G-CONC-ENV-1"),
        }),
        api("registrarComprobante", "green-conc-env-2", {
          resourceId: "cli-conc-envio",
          imagenBase64: PNG_B64,
          pedidoCodigo: pConcEnv.codigo,
          concepto: "envio",
          datosLeidos: datos(20, "OP-G-CONC-ENV-2"),
        }),
      ]);
      const okEnv = [cEnv1, cEnv2].filter((r) => r.status === 200);
      const noEnv = [cEnv1, cEnv2].filter((r) => r.status === 404 && r.body?.codigo === "sin_pedido_por_pagar");
      const { rows: compEnvRows } = await pool.query(
        "select id, estado from comprobantes where tenant_id=$1 and pedido_codigo=$2 and concepto='envio'",
        [tenant, pConcEnv.codigo],
      );
      check(
        okEnv.length === 1 && noEnv.length === 1 && compEnvRows.length === 1 && compEnvRows[0].estado === "por_validar",
        "8. Concurrencia en envío por_pagar: exactamente 1 registra (200) y el otro rechaza (404), sin duplicar",
      );

      // 9. Concurrencia: dos comprobantes simultáneos para el mismo pedido con igual nroOperacion.
      const pConcPed = await crearRecojo("cli-conc-pedido", "PL-001");
      const [cPed1, cPed2] = await Promise.all([
        api("registrarComprobante", "green-conc-ped-1", {
          resourceId: "cli-conc-pedido",
          imagenBase64: PNG_B64,
          pedidoCodigo: pConcPed.codigo,
          concepto: "pedido",
          datosLeidos: datos(pConcPed.total_bs, "OP-G-CONC-DUP"),
        }),
        api("registrarComprobante", "green-conc-ped-2", {
          resourceId: "cli-conc-pedido",
          imagenBase64: PNG_B64,
          pedidoCodigo: pConcPed.codigo,
          concepto: "pedido",
          datosLeidos: datos(pConcPed.total_bs, "OP-G-CONC-DUP"),
        }),
      ]);
      const opNuevas = [cPed1, cPed2].map((r) => r.body?.validaciones?.operacion_nueva);
      const { rows: pedConcRow } = await pool.query(
        "select pago_estado from pedidos where tenant_id=$1 and codigo=$2",
        [tenant, pConcPed.codigo],
      );
      check(
        cPed1.status === 200 && cPed2.status === 200 &&
          opNuevas.filter((v) => v === true).length === 1 && opNuevas.filter((v) => v === false).length === 1 &&
          pedConcRow[0]?.pago_estado === "por_validar",
        "9. Concurrencia en pedido: serializados bajo FOR UPDATE (1 operacion_nueva=true, 1 false; pago por_validar)",
      );

      console.log("ARM #6 GREEN: assertions=" + assertions + " passed=" + (assertions - failed) + " failed=" + failed);
      return failed ? 1 : 0;
    } finally {
      await pool.end();
    }
  } finally {
    try { unlinkSync(lock); } catch { /* conservar si no se puede */ }
  }
}

if (process.argv.length !== 3) {
  console.error("Uso: tsx scripts/prueba-comprobantes-ambiguos.ts <sandbox nuevo>");
  process.exitCode = 2;
} else {
  main(resolve(process.argv[2])).then((code) => { process.exitCode = code; }).catch(() => {
    console.error("Preparación fallida; conservar sandbox y no reutilizar si fue consumido.");
    process.exitCode = 2;
  });
}
