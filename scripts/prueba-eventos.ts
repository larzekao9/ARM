/**
 * PRUEBA DE LA COLA DE EVENTOS DEL ARM (docs/plan-integracion-agente-arm.md · Fase 3).
 * Verifica: sin destino no se guarda nada; los 7 tipos de evento se escriben en la misma transacción que el
 * cambio (un rollback no deja eventos); firma HMAC-SHA256 sobre los bytes crudos con encabezados
 * X-Arm-Signature / X-Arm-Timestamp / X-Arm-Delivery-Id; reintentos con espera exponencial y el MISMO
 * Delivery-Id; ventana de 72 h → fallido; reintento manual desde el panel; el panel solo ve su negocio.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { crearTareaAtencionCliente, marcarAtencionAtendida, marcarAtencionTomada } from "../arm/src/models/api-arm";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { db, schema } from "../arm/src/models/db";
import { altaProducto } from "../arm/src/casos-de-uso/alta-producto";
import { guardarTiendaNegocio } from "../arm/src/models/negocio";
import { aprobarComprobante, registrarComprobante, rechazarComprobante } from "../arm/src/models/pagos";
import {
  aprobarDevolucion,
  avanzarEntrega,
  cancelarPedido,
  cotizarEnvioDePedido,
  elegirPagoEnvio,
  rechazarDevolucion,
  crearPedidoDe,
  registrarDatosDelivery,
  solicitarDevolucion,
} from "../arm/src/models/pedidos";
import {
  VENTANA_REINTENTOS_MS,
  configurarDestino,
  emitirEvento,
  enviarPendientes,
  esperaReintentoMs,
  firmarEvento,
  listarEventos,
  reintentarEvento,
  resumenEventos,
} from "../arm/src/models/eventos-salida";

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};
const hoy = () => new Date().toISOString().slice(0, 10);
const SECRETO = "secreto-de-prueba-0123456789";

type Recibido = { cuerpo: string; headers: Record<string, string | string[] | undefined> };

async function main() {
  const suf = Date.now();
  const neg = await crearNegocioYCuenta({
    nombreNegocio: `Eventos ${suf}`,
    rubro: "ferretería",
    nombre: "Dueño",
    email: `eventos-${suf}@ejemplo.test`,
    clave: "clave-larga-123",
    plan: "prueba",
  });
  const otro = await crearNegocioYCuenta({
    nombreNegocio: `Eventos otro ${suf}`,
    rubro: "ferretería",
    nombre: "Otro",
    email: `eventos-otro-${suf}@ejemplo.test`,
    clave: "clave-larga-123",
    plan: "prueba",
  });
  if (!neg.ok || !otro.ok) throw new Error("no se pudo crear el negocio de prueba");
  const T = neg.tenantId;
  const dest = (u: string) => configurarDestino(T, { url: u, secreto: SECRETO });

  // Servidor receptor que verifica la firma como lo haría el agente.
  let modo: "ok" | "falla" = "ok";
  const recibidos: Recibido[] = [];
  const servidor = createServer((req, res) => {
    const trozos: Buffer[] = [];
    req.on("data", (c) => trozos.push(c));
    req.on("end", () => {
      const cuerpo = Buffer.concat(trozos).toString("utf8");
      recibidos.push({ cuerpo, headers: req.headers });
      const firmaOk = req.headers["x-arm-signature"] === firmarEvento(SECRETO, String(req.headers["x-arm-timestamp"]), cuerpo);
      res.statusCode = modo === "falla" || !firmaOk ? 500 : 200;
      res.end();
    });
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  const URL_DEST = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/eventos`;

  try {
    const prod = await altaProducto(T, { id: "MART-01", nombre: "Martillo", categoria: "Herramientas", precioBs: 85, stock: 50 }, "dueno");
    if (!prod.ok) throw new Error(prod.error);
    const [fila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, T));
    await db
      .update(schema.negocios)
      .set({ config: { ...(fila.config as object), destinatarios_validos: ["Eventos"], entrega: { delivery: true, cotizar_externo: true } } })
      .where(eq(schema.negocios.tenantId, T));

    const pagar = async (cli: string, tipo: "recojo" | "delivery") => {
      const p = await crearPedidoDe(T, { resourceId: cli, tipoEntrega: tipo, zona: null, items: [{ productoId: "MART-01", cantidad: 1 }] });
      const c = await registrarComprobante(T, {
        resourceId: cli,
        imagenRef: "c/a.png",
        imagenMime: "image/png",
        extraido: { montoBs: p.total_bs, nroOperacion: `OP-${cli}-${suf}`, destinatario: "Eventos", fechaOperacion: hoy() },
      });
      if (!c.ok) throw new Error("comprobante");
      return { codigo: p.codigo, comprobanteId: c.comprobanteId };
    };
    const tipos = async () => (await listarEventos(T, { limite: 200 })).map((e) => e.tipo).sort();

    console.log("1) Sin destino activo no se guarda nada");
    {
      const a = await pagar("cli-sin-destino", "recojo");
      await aprobarComprobante(T, a.comprobanteId, "dueno");
      ok((await listarEventos(T)).length === 0, "aprobar un pago sin destino configurado no escribe eventos");
    }

    console.log("2) Eventos en la misma transacción que el cambio");
    await dest(URL_DEST);
    const A = await pagar("wa:+59170000001", "recojo");
    await aprobarComprobante(T, A.comprobanteId, "dueno");
    await avanzarEntrega(T, A.codigo, "dueno"); // preparando
    await avanzarEntrega(T, A.codigo, "dueno"); // listo_para_recoger
    await avanzarEntrega(T, A.codigo, "dueno"); // entregado
    const B = await pagar("wa:+59170000002", "recojo");
    await rechazarComprobante(T, B.comprobanteId, "dueno", "El monto no coincide");
    let evs = await listarEventos(T, { limite: 200 });
    const pagoAprob = evs.find((e) => e.tipo === "pago_aprobado");
    ok(!!pagoAprob && pagoAprob.pedidoCodigo === A.codigo && pagoAprob.resourceId === "wa:+59170000001", "pago_aprobado lleva pedido y cliente");
    ok(evs.some((e) => e.tipo === "pedido_listo_para_recoger") && evs.some((e) => e.tipo === "pedido_entregado"), "pedido_listo_para_recoger y pedido_entregado se emiten");
    const rech = evs.find((e) => e.tipo === "pago_rechazado");
    ok(!!rech && (rech.datos as { motivo?: string }).motivo === "El monto no coincide", "pago_rechazado lleva el motivo");

    const antes = (await listarEventos(T, { limite: 200 })).length;
    await db
      .transaction(async (tx) => {
        await emitirEvento(tx, T, { tipo: "pago_aprobado", pedidoCodigo: "P-X", resourceId: "wa:+0", datos: {} });
        throw new Error("rollback a propósito");
      })
      .catch(() => undefined);
    ok((await listarEventos(T, { limite: 200 })).length === antes, "si la transacción falla, el evento tampoco queda (outbox atómico)");

    console.log("3) Delivery: envío cotizado, en camino, devolución aprobada");
    const C = await pagar("wa:+59170000003", "delivery");
    await aprobarComprobante(T, C.comprobanteId, "dueno");
    await registrarDatosDelivery(T, { resourceId: "wa:+59170000003", texto: "Mi ubicación https://maps.google.com/?q=-17.7,-63.1 mi teléfono es 71234567" });
    const cot = await cotizarEnvioDePedido(T, C.codigo, { costoClienteBs: 15, transportista: "Moto Express", usuario: "dueno" });
    ok(cot.ok, "el dueño cotiza el envío");
    const dev = await solicitarDevolucion(T, { pedidoCodigo: A.codigo, resourceId: "wa:+59170000001", motivo: "Mango rajado", items: [{ productoId: "MART-01", cantidad: 1 }] });
    if (dev.ok) await aprobarDevolucion(T, dev.devolucionId, "dueno");
    const lista = await tipos();
    ok(lista.includes("envio_cotizado") && lista.includes("devolucion_aprobada"), "envio_cotizado y devolucion_aprobada se emiten");
    const cotEv = (await listarEventos(T, { limite: 200 })).find((e) => e.tipo === "envio_cotizado");
    ok((cotEv?.datos as { costoEnvioBs?: number } | undefined)?.costoEnvioBs === 15, "envio_cotizado lleva el costo del envío");

    console.log("4) Entrega firmada");
    const pendientes = (await resumenEventos(T)).pendientes;
    const r1 = await enviarPendientes({});
    ok(r1.entregados === pendientes && r1.reintentos === 0, `se entregaron los ${pendientes} eventos pendientes`);
    const primero = recibidos[0];
    const h = primero.headers;
    const cuerpoJson = JSON.parse(primero.cuerpo) as { id: string; tipo: string; tenantId: string };
    ok(h["x-arm-delivery-id"] === cuerpoJson.id && cuerpoJson.tenantId === T, "X-Arm-Delivery-Id es el id del evento");
    ok(h["x-arm-signature"] === firmarEvento(SECRETO, String(h["x-arm-timestamp"]), primero.cuerpo), "la firma HMAC cubre timestamp + bytes crudos");
    ok(h["x-arm-signature"] !== firmarEvento(SECRETO, String(h["x-arm-timestamp"]), primero.cuerpo + " "), "un cuerpo alterado no coincide con la firma");
    ok(Math.abs(Date.now() / 1000 - Number(h["x-arm-timestamp"])) < 300, "el timestamp está dentro de la ventana de 5 minutos");
    ok((await resumenEventos(T)).pendientes === 0, "ya no quedan pendientes");

    console.log("5) Reintentos con el mismo Delivery-Id");
    modo = "falla";
    const D = await pagar("wa:+59170000004", "recojo");
    await aprobarComprobante(T, D.comprobanteId, "dueno");
    const base = recibidos.length;
    const t0 = new Date();
    const f1 = await enviarPendientes({ ahora: t0, azar: () => 0.5 });
    ok(f1.reintentos === 1 && f1.entregados === 0, "si el destino falla el evento sigue pendiente");
    const [ev] = await listarEventos(T, { estado: "pendiente" });
    ok(ev.intentos === 1 && ev.proximoIntentoEn.getTime() > t0.getTime() && !!ev.ultimoError, "se programó el siguiente intento y se guardó el error");
    const f1b = await enviarPendientes({ ahora: t0 });
    ok(f1b.entregados + f1b.reintentos === 0, "antes de tiempo no se vuelve a enviar");
    modo = "ok";
    const f2 = await enviarPendientes({ ahora: new Date(ev.proximoIntentoEn.getTime() + 1000) });
    ok(f2.entregados === 1, "pasada la espera se entrega");
    const idsIntentos = recibidos.slice(base).map((r) => r.headers["x-arm-delivery-id"]);
    ok(idsIntentos.length === 2 && idsIntentos[0] === idsIntentos[1], "el reintento viaja con el MISMO Delivery-Id (el receptor puede deduplicar)");
    ok(esperaReintentoMs(1, () => 0.5) === 30_000 && esperaReintentoMs(3, () => 0.5) === 120_000 && esperaReintentoMs(30, () => 0.5) === 6 * 3600_000, "espera exponencial con tope de 6 h");

    console.log("6) Ventana de 72 h y reintento manual");
    modo = "falla";
    const E = await pagar("wa:+59170000005", "recojo");
    await aprobarComprobante(T, E.comprobanteId, "dueno");
    const pasadas = new Date(Date.now() + VENTANA_REINTENTOS_MS + 60_000);
    const f3 = await enviarPendientes({ ahora: pasadas });
    ok(f3.fallidos === 1, "pasadas 72 h sin entregar, el evento queda fallido");
    const [fall] = await listarEventos(T, { estado: "fallido" });
    ok(!!fall, "el panel puede listar los fallidos");
    modo = "ok";
    ok((await reintentarEvento(T, fall.id, "dueno")) === true, "una persona puede reintentar un evento fallido");
    ok((await enviarPendientes({})).entregados === 1, "tras el reintento manual se entrega");
    ok((await reintentarEvento(T, fall.id, "dueno")) === false, "un evento ya entregado no se reintenta");
    ok((await reintentarEvento(otro.tenantId, fall.id, "dueno")) === false, "otro negocio no puede tocar este evento");
    ok((await listarEventos(otro.tenantId)).length === 0, "otro negocio no ve los eventos");

    console.log("7) Atención al cliente: tomar emite atencion_tomada y marcar atendida emite atencion_finalizada");
    const tarea = await crearTareaAtencionCliente(T, {
      resourceId: "wa:+59170000009",
      resumen: "Cliente pidió hablar con una persona",
    });
    const otroToma = await marcarAtencionTomada(otro.tenantId, tarea.tareaId, "dueno");
    ok(otroToma.ok === false, "otro negocio no puede tomar una tarea ajena");
    const toma = await marcarAtencionTomada(T, tarea.tareaId, "dueno");
    ok(toma.ok === true && toma.resourceId === "wa:+59170000009", "marcarAtencionTomada marca la tarea tomada");
    const tomaRep = await marcarAtencionTomada(T, tarea.tareaId, "dueno");
    ok(tomaRep.ok === false, "una tarea ya tomada no emite atencion_tomada dos veces");
    const evsToma = await listarEventos(T, { estado: "pendiente", limite: 20 });
    const evToma = evsToma.find((e) => e.tipo === "atencion_tomada");
    ok(
      !!evToma && evToma.resourceId === "wa:+59170000009" && (evToma.datos as { tareaId?: number }).tareaId === tarea.tareaId,
      "atencion_tomada se emite en la misma transacción con resourceId y tareaId",
    );
    modo = "ok";
    const fToma = await enviarPendientes({});
    ok(fToma.entregados === 1, "atencion_tomada se entrega al destino del agente");

    const otroRes = await marcarAtencionAtendida(otro.tenantId, tarea.tareaId, "dueno");
    ok(otroRes.ok === false, "otro negocio no puede marcar atendida una tarea ajena");
    const atend = await marcarAtencionAtendida(T, tarea.tareaId, "dueno");
    ok(atend.ok === true && atend.resourceId === "wa:+59170000009", "marcarAtencionAtendida cierra la tarea abierta");
    const atendRep = await marcarAtencionAtendida(T, tarea.tareaId, "dueno");
    ok(atendRep.ok === false, "una tarea ya atendida no se vuelve a marcar");
    const evsFin = await listarEventos(T, { estado: "pendiente", limite: 20 });
    const evFin = evsFin.find((e) => e.tipo === "atencion_finalizada");
    ok(
      !!evFin && evFin.resourceId === "wa:+59170000009" && (evFin.datos as { tareaId?: number }).tareaId === tarea.tareaId,
      "atencion_finalizada se emite en la misma transacción con resourceId y tareaId",
    );
    modo = "ok";
    const fFin = await enviarPendientes({});
    ok(fFin.entregados === 1, "atencion_finalizada se entrega al destino del agente");

    console.log("9) Envío pagado a la tienda, devolución rechazada y cancelación");
    const envioCon = async (cli: string) => {
      const p = await pagar(cli, "delivery");
      await aprobarComprobante(T, p.comprobanteId, "dueno");
      await registrarDatosDelivery(T, { resourceId: cli, texto: "Mi dirección es calle Sucre 1 y mi teléfono 71234567" });
      await cotizarEnvioDePedido(T, p.codigo, { costoClienteBs: 15, transportista: "Moto Express", usuario: "dueno" });
      await elegirPagoEnvio(T, { resourceId: cli, modalidad: "tienda" });
      const c = await registrarComprobante(T, {
        resourceId: cli,
        imagenRef: "c/b.png",
        imagenMime: "image/png",
        extraido: { montoBs: 15, nroOperacion: `ENV-${cli}-${suf}`, destinatario: "Eventos", fechaOperacion: hoy() },
      });
      if (!c.ok || c.concepto !== "envio") throw new Error("comprobante de envío");
      return { codigo: p.codigo, comprobanteId: c.comprobanteId };
    };
    await dest(URL_DEST);
    const delTipo = async (tipo: string, codigo: string) =>
      (await listarEventos(T, { limite: 200 })).find((e) => e.tipo === tipo && e.pedidoCodigo === codigo);
    const envA = await envioCon("wa:+59170000024");
    await aprobarComprobante(T, envA.comprobanteId, "dueno");
    ok((await delTipo("pago_envio_aprobado", envA.codigo))?.resourceId === "wa:+59170000024", "pago_envio_aprobado avisa al cliente");
    const envB = await envioCon("wa:+59170000025");
    await rechazarComprobante(T, envB.comprobanteId, "dueno", "No se ve el monto");
    const envRech = await delTipo("pago_envio_rechazado", envB.codigo);
    ok((envRech?.datos as { motivo?: string } | undefined)?.motivo === "No se ve el monto", "pago_envio_rechazado lleva el motivo");
    const dev2 = await solicitarDevolucion(T, { pedidoCodigo: envA.codigo, resourceId: "wa:+59170000024", motivo: "No me gustó", items: [{ productoId: "MART-01", cantidad: 1 }] });
    if (dev2.ok) await rechazarDevolucion(T, dev2.devolucionId, "dueno", "Producto usado");
    const devRech = await delTipo("devolucion_rechazada", envA.codigo);
    ok((devRech?.datos as { motivo?: string } | undefined)?.motivo === "Producto usado", "devolucion_rechazada lleva el motivo");
    await cancelarPedido(T, { codigo: envB.codigo, motivo: "Sin stock", usuario: "dueno" });
    const canc = await delTipo("pedido_cancelado", envB.codigo);
    ok((canc?.datos as { hayPago?: boolean } | undefined)?.hayPago === true, "pedido_cancelado por el negocio avisa y marca que había pago");
    const envC = await crearPedidoDe(T, { resourceId: "wa:+59170000026", tipoEntrega: "recojo", zona: null, items: [{ productoId: "MART-01", cantidad: 1 }] });
    await cancelarPedido(T, { codigo: envC.codigo, resourceId: "wa:+59170000026", motivo: "Ya no lo quiero", usuario: "cliente" });
    ok(!(await delTipo("pedido_cancelado", envC.codigo)), "si cancela el cliente no se le avisa dos veces");

    console.log("10) Tienda web: tienda_actualizada al encender, cambiar slug y apagar (no sin cambios)");
    const contarTienda = async () => (await listarEventos(T, { limite: 200 })).filter((e) => e.tipo === "tienda_actualizada");
    const slugEv1 = `ev-tienda-${suf}`;
    const slugEv2 = `ev-tienda-2-${suf}`;
    ok((await guardarTiendaNegocio(T, { activa: true, slug: slugEv1, whatsapp: "59171234567" }, "dueno")).ok, "enciende tienda emite evento");
    const trasEncender = await contarTienda();
    ok(trasEncender.length === 1 && !JSON.stringify(trasEncender[0].datos).includes(slugEv1), "tienda_actualizada se emite al encender sin incluir el slug en datos");
    ok((await guardarTiendaNegocio(T, { activa: true, slug: slugEv1, whatsapp: "59179999999" }, "dueno")).ok, "guarda sin cambiar activa ni slug");
    ok((await contarTienda()).length === 1, "no emite tienda_actualizada si no cambian activa ni slug");
    ok((await guardarTiendaNegocio(T, { activa: true, slug: slugEv2, whatsapp: "59179999999" }, "dueno")).ok, "cambia slug emite evento");
    ok((await contarTienda()).length === 2, "emite tienda_actualizada al cambiar slug");
    ok((await guardarTiendaNegocio(T, { activa: false, slug: slugEv2, whatsapp: "59179999999" }, "dueno")).ok, "apaga tienda emite evento");
    ok((await contarTienda()).length === 3, "emite tienda_actualizada al apagar");
  } finally {
    servidor.close();
    await db.delete(schema.eventosSalida).where(eq(schema.eventosSalida.tenantId, T));
    await limpiar(T);
    await limpiar(otro.tenantId);
  }
  console.log(fallos === 0 ? "\n✔ Todo OK" : `\n✘ ${fallos} fallo(s)`);
  process.exit(fallos === 0 ? 0 : 1);
}

async function limpiar(t: string) {
  for (const tabla of [
    schema.auditoria, schema.movimientosStock, schema.reembolsos, schema.devolucionLineas, schema.devoluciones, schema.envios,
    schema.cotizacionesEnvio, schema.comprobantes, schema.ventas, schema.contadoresVenta, schema.historialPedido, schema.tareasHumanas,
    schema.pedidos, schema.contadoresPedido, schema.productos, schema.categorias, schema.clientes, schema.cuentas,
  ] as Array<{ tenantId: unknown }>) {
    await db.delete(tabla as never).where(eq((tabla as { tenantId: never }).tenantId, t)).catch(() => undefined);
  }
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, t));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
