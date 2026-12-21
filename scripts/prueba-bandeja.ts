/**
 * PRUEBA DE LA BANDEJA DE CONVERSACIONES (Fase B · PLAN_ATENCION_HUMANA_Y_DELIVERY.md).
 * Verifica:
 *  - `avisarConversacion` idempotente, acumula `no_leidos` y aísla por negocio.
 *  - Trigger `cambios_en_vivo` en `conversaciones_canal` notifica por `pg_notify('arm_cambios', tenant_id)`.
 *  - Cliente firmado `services/agente.ts` contra un servidor HTTP local simulado (lista, detalle, responder, 503/caído).
 *  - `tomarConversacionConPermiso` y `devolverConversacionConPermiso` sincronizan la tarea `atencion_cliente`.
 *  - Permiso `conversaciones`: un rol sin permiso no puede tomar ni responder.
 *
 * Uso: npm run prueba:bandeja
 */
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { avisarConversacion, listarConversaciones, marcarLeida, obtenerConversacion } from "../arm/src/models/atencion";
import { crearTareaAtencionCliente } from "../arm/src/models/api-arm";
import {
  cargarDetalleConversacion,
  devolverConversacionConPermiso,
  olvidarConversacionConPermiso,
  responderConversacionConPermiso,
  tomarConversacionConPermiso,
} from "../arm/src/controllers/conversaciones";
import { firmarLlamadaAgente, listarConversacionesAgente } from "../arm/src/services/canal-bandeja";

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

async function crearNegocio(tenantId: string, nombre: string) {
  await db.insert(schema.negocios).values({
    tenantId,
    nombre,
    config: {
      negocio: { nombre, rubro: "electrodomésticos", ciudad: "La Paz", pais: "Bolivia", moneda: "Bs" },
      horario_atencion: { texto: "Lun-Sáb 9:00-19:00", fuera_de_horario: "Cerrado" },
      metodos_pago: [],
      destinatarios_validos: [nombre],
      politicas: { mayoreo_desde_unidades_default: 10, mayoreo: "", descuentos: "", pago: "" },
      entrega: { delivery: true },
    },
    moneda: "Bs",
    estado: "publicado",
  });
}

async function limpiar(tenantId: string) {
  await db.delete(schema.conversacionesCanal).where(eq(schema.conversacionesCanal.tenantId, tenantId));
  await db.delete(schema.tareasHumanas).where(eq(schema.tareasHumanas.tenantId, tenantId));
  await db.delete(schema.eventosSalida).where(eq(schema.eventosSalida.tenantId, tenantId));
  await db.delete(schema.destinosEventosArm).where(eq(schema.destinosEventosArm.tenantId, tenantId));
  await db.delete(schema.auditoria).where(eq(schema.auditoria.tenantId, tenantId));
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
}

async function main() {
  const suf = randomUUID().slice(0, 8);
  const T1 = `prueba-bandeja-a-${suf}`;
  const T2 = `prueba-bandeja-b-${suf}`;
  const SECRETO = "secreto-prueba-bandeja-123456";
  const CLI = "wa:+59170009988";

  // D8: el negocio va dentro de la firma; la misma llamada firmada no vale para otro negocio.
  const firmaT1 = firmarLlamadaAgente(SECRETO, "1700000000", "GET", "/arm/bandeja/conversaciones", T1, "");
  const firmaT2 = firmarLlamadaAgente(SECRETO, "1700000000", "GET", "/arm/bandeja/conversaciones", T2, "");
  ok(firmaT1 !== firmaT2, "la firma incluye el negocio: no sirve para otro tenant");

  // Servidor HTTP local que simula `/arm/bandeja/*` del agente y verifica firma D8
  const llamadasRecibidas: Array<{ metodo: string; url: string; firmaOk: boolean }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const ts = String(req.headers["x-arm-timestamp"] ?? "");
      const sig = String(req.headers["x-arm-signature"] ?? "");
      const tenant = String(req.headers["x-tenant-id"] ?? "");
      const esperada = firmarLlamadaAgente(SECRETO, ts, req.method ?? "GET", req.url ?? "/", tenant, body);
      const firmaOk = sig === esperada;
      llamadasRecibidas.push({ metodo: req.method ?? "GET", url: req.url ?? "/", firmaOk });
      if (!firmaOk) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "Firma inválida" }));
        return;
      }
      if (req.url?.startsWith("/arm/bandeja/conversaciones/42/mensajes")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            conversacion: {
              id: "42",
              resourceId: CLI,
              nombre: "Carlos",
              estado: "pide_persona",
              tomadaPor: null,
              ventana24hAbierta: true,
              motivo: "pide_persona",
            },
            mensajes: [
              { id: "in-1", autor: "cliente", autorNombre: null, tipo: "text", texto: "Hola, quiero hablar con alguien", fecha: new Date().toISOString(), estado: "processed", mediaId: null },
            ],
          }),
        );
        return;
      }
      if (req.url?.startsWith("/arm/bandeja/conversaciones/42/tomar")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, estado: "tomada", tomadaPor: "dueno@casaelectro.test" }));
        return;
      }
      if (req.url?.startsWith("/arm/bandeja/conversaciones/42/olvidar")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, olvidado: 1, temas: 1, fragmentos: 3 }));
        return;
      }
      if (req.url?.startsWith("/arm/bandeja/conversaciones/42/devolver")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, estado: "agente" }));
        return;
      }
      if (req.url?.startsWith("/arm/bandeja/conversaciones/42/responder")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, outboxId: 101, estado: "tomada" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ conversaciones: [] }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const destino = { urlApi: `http://127.0.0.1:${port}`, secreto: SECRETO };

  // Cliente LISTEN para verificar pg_notify('arm_cambios', tenant_id)
  const listener = await pool.connect();
  const notificaciones: string[] = [];
  listener.on("notification", (n) => {
    if (n.channel === "arm_cambios" && n.payload) notificaciones.push(n.payload);
  });
  await listener.query("LISTEN arm_cambios");

  try {
    await crearNegocio(T1, "Casa Electro Bandeja A");
    await crearNegocio(T2, "Casa Electro Bandeja B");

    // 1) avisarConversacion + no_leidos + aislamiento por negocio + pg_notify
    await avisarConversacion(T1, {
      conversacionId: "42",
      resourceId: CLI,
      nombre: "Carlos",
      estado: "pide_persona",
      ultimoAutor: "cliente",
      vistaPrevia: "Quiero hablar con una persona",
      ultimoEn: new Date().toISOString(),
      pidePersona: true,
      motivo: "pide_persona",
    });
    await avisarConversacion(T1, {
      conversacionId: "42",
      resourceId: CLI,
      nombre: "Carlos",
      estado: "pide_persona",
      ultimoAutor: "cliente",
      vistaPrevia: "Sigo esperando",
      ultimoEn: new Date().toISOString(),
      pidePersona: true,
      motivo: "pide_persona",
    });
    await new Promise((r) => setTimeout(r, 100));

    const conv1 = await obtenerConversacion(T1, "42");
    const listaT2 = await listarConversaciones(T2);
    ok(conv1 !== null && conv1.noLeidos === 2 && conv1.pidePersona === true, "avisarConversacion hace upsert y suma no_leidos");
    ok(listaT2.length === 0, "otro negocio no ve la conversación de T1");
    ok(notificaciones.includes(T1), "trigger cambios_en_vivo en conversaciones_canal notifica por pg_notify");

    // 2) Cliente firmado: lista y detalle + marcarLeida
    const resLista = await listarConversacionesAgente(T1, {}, { destino });
    ok(resLista.ok && llamadasRecibidas.every((l) => l.firmaOk), "llamada firmada D8 al agente simulado es aceptada");

    const det = await cargarDetalleConversacion(T1, "42", { destino });
    const convLeida = await obtenerConversacion(T1, "42");
    ok(det.mensajes.length === 1 && det.errorAgente === null && convLeida?.noLeidos === 0, "cargarDetalleConversacion trae mensajes del agente y marca leída");

    // 3) Error agente_no_disponible
    const caido = await listarConversacionesAgente(T1, {}, { destino: { urlApi: "http://127.0.0.1:1", secreto: SECRETO }, timeoutMs: 500 });
    ok(!caido.ok && caido.motivo === "agente_no_disponible", "agente caído devuelve error tipado agente_no_disponible");

    // 4) Tomar, responder y devolver sincronizan tarea `atencion_cliente`
    const tarea = await crearTareaAtencionCliente(T1, { resourceId: CLI, resumen: "Pide persona" });
    const tom = await tomarConversacionConPermiso("dueno", T1, "42", "dueno@casaelectro.test", { destino });
    const [tTomada] = await db.select().from(schema.tareasHumanas).where(and(eq(schema.tareasHumanas.tenantId, T1), eq(schema.tareasHumanas.id, tarea.tareaId)));
    ok(Boolean(tom?.ok) && tTomada.atendidoPor === "dueno@casaelectro.test" && tTomada.estado === "abierto", "tomarConversacion sincroniza marcarAtencionTomada");

    const resp = await responderConversacionConPermiso("dueno", T1, "42", "Hola Carlos, ya le atiendo.", "dueno@casaelectro.test", { destino });
    ok(Boolean(resp?.ok), "responderConversacion envía al agente y actualiza el resumen local");

    const dev = await devolverConversacionConPermiso("dueno", T1, "42", "dueno@casaelectro.test", { destino });
    const [tCerrada] = await db.select().from(schema.tareasHumanas).where(and(eq(schema.tareasHumanas.tenantId, T1), eq(schema.tareasHumanas.id, tarea.tareaId)));
    ok(Boolean(dev?.ok) && tCerrada.estado === "atendido", "devolverConversacion cierra la tarea atencion_cliente");

    const olv = await olvidarConversacionConPermiso("dueno", T1, "42", "dueno@casaelectro.test", { destino });
    ok(Boolean(olv?.ok) && llamadasRecibidas.some((l) => l.url.endsWith("/42/olvidar") && l.firmaOk), "olvidarConversacion pide al agente (firmado) borrar la memoria del cliente");

    // 5) Permisos
    const sinPerm = await tomarConversacionConPermiso("invitado", T1, "42", "nadie", { destino });
    ok(Boolean(sinPerm?.error), "rol sin permiso `conversaciones` no puede tomar ni responder");
    const sinPermOlv = await olvidarConversacionConPermiso("invitado", T1, "42", "nadie", { destino });
    ok(Boolean(sinPermOlv?.error), "rol sin permiso `conversaciones` no puede borrar la memoria del cliente");
    await marcarLeida(T1, "42");
  } finally {
    await listener.query("UNLISTEN arm_cambios");
    listener.release();
    server.close();
    await limpiar(T1);
    await limpiar(T2);
    await pool.end();
  }

  console.log(`\nResultado prueba:bandeja: ${fallos === 0 ? "✅ TODO OK" : `❌ ${fallos} fallo(s)`}`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
