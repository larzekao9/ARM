/**
 * Pruebas del flujo de delivery (empresa externa: primero se paga, después se cotiza). Sin modelo.
 * Uso: npm run prueba:delivery
 */
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { configurarDestino } from "../arm/src/models/eventos-salida";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import {
  cotizarEnvioDePedido,
  crearPedidoDe,
  elegirPagoEnvio,
  extraerDatosDelivery,
  faltantesDelivery,
  marcarDeliveryPedido,
  pasarARecojo,
  registrarDatosDelivery,
  telefonoDeResource,
} from "../arm/src/models/pedidos";
import { textoDeUbicacion } from "../packages/comun/src/ubicacion";

const TENANT = "demo-delivery";
const CLI = "cli-delivery";
let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };
const hoy = () => new Date().toISOString().slice(0, 10);

async function main() {
  // ---------- lectura de datos (pura) ----------
  const a = extraerDatosDelivery("Mi ubicación https://maps.app.goo.gl/abc123 y mi cel es 71234567");
  ok(!!a.ubicacion?.includes("maps.app.goo.gl") && a.telefono === "71234567", "lee enlace de mapa y teléfono boliviano");
  const b = extraerDatosDelivery("Vivo en calle Los Pinos 120, teléfono 69876543. Nota: timbre malo, llamar");
  ok(!!b.direccion?.startsWith("calle Los Pinos 120") && b.telefono === "69876543" && /timbre/.test(b.nota ?? ""), "lee dirección con calle y número, teléfono y nota");
  const d = extraerDatosDelivery("Mi dirección es Av. Banzer 4to anillo #345, mi teléfono es 71234567. Nota: casa verde");
  ok(d.direccion === "Av. Banzer 4to anillo #345" && d.telefono === "71234567" && d.nota === "casa verde", `la dirección no arrastra «mi teléfono» (leyó «${d.direccion}»)`);
  // ---------- ubicaciones: GPS del chat/WhatsApp y enlaces de otras apps ----------
  const g = extraerDatosDelivery("📍 Mi ubicación: https://www.google.com/maps?q=-17.783300,-63.182100");
  ok(g.ubicacion === "https://www.google.com/maps?q=-17.783300,-63.182100" && !g.telefono, "ubicación GPS del chat (enlace de Google Maps) se entiende y no se confunde con teléfono");
  const casos: Array<[string, string]> = [
    ["estoy acá https://maps.app.goo.gl/AbC123xyz gracias", "https://maps.app.goo.gl/AbC123xyz"],
    ["https://www.google.com/maps/place/Casa/@-17.78,-63.18,17z", "https://www.google.com/maps/place/Casa/@-17.78,-63.18,17z"],
    ["https://maps.apple.com/?ll=-17.78,-63.18", "https://maps.apple.com/?ll=-17.78,-63.18"],
    ["https://waze.com/ul?ll=-17.78,-63.18&navigate=yes", "https://waze.com/ul?ll=-17.78,-63.18&navigate=yes"],
    ["https://www.openstreetmap.org/?mlat=-17.78&mlon=-63.18", "https://www.openstreetmap.org/?mlat=-17.78&mlon=-63.18"],
    ["geo:-17.783300,-63.182100", "https://www.google.com/maps?q=-17.783300,-63.182100"],
    ["-17.783300, -63.182100", "https://www.google.com/maps?q=-17.783300,-63.182100"],
    ["Latitud 12.5 longitud 3.2 no es ubicación", ""],
  ];
  for (const [txt, esperado] of casos) {
    const u = extraerDatosDelivery(txt).ubicacion ?? "";
    ok(u === esperado, `ubicación: «${txt.slice(0, 50)}» → ${u || "(nada)"}`);
  }
  ok(!extraerDatosDelivery("mi ubicación es 0.000000, 0.000000").ubicacion && !extraerDatosDelivery("lat 95.123456, lng 10.123456").ubicacion, "coordenadas imposibles (0,0 o fuera de rango) se ignoran");
  ok(textoDeUbicacion(-17.7833, -63.1821) === "📍 Mi ubicación: https://www.google.com/maps?q=-17.783300,-63.182100" && textoDeUbicacion(200, 10) === null, "textoDeUbicacion arma el mensaje del chat/WhatsApp y rechaza coordenadas inválidas");
  const c = extraerDatosDelivery("hola quiero saber el precio");
  ok(!c.direccion && !c.ubicacion && !c.telefono, "un mensaje sin datos no inventa nada");
  ok(faltantesDelivery({}).length === 2 && faltantesDelivery({ ubicacion: "x", telefono: "7" }).length === 0, "faltantes: ubicación/dirección y teléfono");

  // ---------- flujo completo con el ARM local ----------
  await sembrar(TENANT, "demo");
  const p = await crearPedidoDe(TENANT, { resourceId: CLI, tipoEntrega: "delivery", zona: null, items: [{ productoId: "HE-001", cantidad: 1 }] });
  const comp = await registrarComprobante(TENANT, { resourceId: CLI, imagenRef: "comprobantes/t/a.png", imagenMime: "image/png", extraido: { montoBs: p.total_bs, nroOperacion: "OP-D-1", destinatario: "Ferretería El Maestro", fechaOperacion: hoy() } });
  await aprobarComprobante(TENANT, comp.ok ? comp.comprobanteId : -1, "dueno@x");

  const parcial = await registrarDatosDelivery(TENANT, { resourceId: CLI, texto: "Mi ubicación https://maps.google.com/?q=-17.7,-63.1" });
  ok(!!parcial, "con solo la ubicación, el ARM guarda lo leído y sigue esperando el teléfono");
  const completo = await registrarDatosDelivery(TENANT, { resourceId: CLI, texto: "Mi teléfono es 71234567" });
  ok(!!completo, "con ubicación y teléfono, el pedido queda por cotizar");

  // Por WhatsApp el número del cliente ya es su contacto: con solo la ubicación queda por cotizar.
  const CLI_WA = "wa:+59171112233";
  const pWa = await crearPedidoDe(TENANT, { resourceId: CLI_WA, tipoEntrega: "delivery", zona: null, items: [{ productoId: "HE-001", cantidad: 1 }] });
  const compWa = await registrarComprobante(TENANT, { resourceId: CLI_WA, imagenRef: "comprobantes/t/wa.png", imagenMime: "image/png", extraido: { montoBs: pWa.total_bs, nroOperacion: "OP-D-WA", destinatario: "Ferretería El Maestro", fechaOperacion: hoy() } });
  await aprobarComprobante(TENANT, compWa.ok ? compWa.comprobanteId : -1, "dueno@x");
  const soloUbicacion = await registrarDatosDelivery(TENANT, { resourceId: CLI_WA, texto: "[Ubicación] Mi casa (-17.3895, -66.1568)" });
  ok(
    soloUbicacion.ok && soloUbicacion.estado === "pendiente" && soloUbicacion.faltan.length === 0,
    `por WhatsApp, con solo la ubicación queda por cotizar (usa el número del chat): ${JSON.stringify(soloUbicacion)}`,
  );
  ok(telefonoDeResource("wa:+59171112233") === "59171112233" && telefonoDeResource("bsuid:abc") === undefined && telefonoDeResource("cli-x") === undefined, "el teléfono solo sale de un resourceId de WhatsApp");

  await configurarDestino(TENANT, { url: "http://127.0.0.1:9999/arm/events", secreto: "secreto-delivery-pruebas-123456" });

  await cotizarEnvioDePedido(TENANT, p.codigo, {
    costoClienteBs: 30,
    transportista: "Moto Express",
    tiempoEstimado: "Sale en unos 15 minutos",
    notaTienda: "Llamar al llegar",
    usuario: "dueno@x",
  });
  const [evCot] = await db
    .select()
    .from(schema.eventosSalida)
    .where(and(eq(schema.eventosSalida.tenantId, TENANT), eq(schema.eventosSalida.tipo, "envio_cotizado")))
    .orderBy(desc(schema.eventosSalida.creado))
    .limit(1);
  const dEvCot = (evCot?.datos ?? {}) as Record<string, unknown>;
  ok(
    dEvCot.tiempoEstimado === "Sale en unos 15 minutos" && dEvCot.notaTienda === "Llamar al llegar",
    "cotizarEnvioDePedido guarda y emite notaTienda y tiempoEstimado en envio_cotizado",
  );
  const dir = await elegirPagoEnvio(TENANT, { resourceId: CLI, modalidad: "directo" });
  ok(!!dir, "elige pagar directo: queda para que el dueño pida el delivery");
  const [cot] = await db
    .select()
    .from(schema.cotizacionesEnvio)
    .where(and(eq(schema.cotizacionesEnvio.tenantId, TENANT), eq(schema.cotizacionesEnvio.pedidoCodigo, p.codigo)));
  ok(cot.estado === "aceptada" && cot.modalidadPago === "directo", "la cotización queda aceptada con pago directo");
  const mk = await marcarDeliveryPedido(TENANT, p.codigo, "dueno@x");
  ok(mk.ok, "el dueño marca «Ya pedí el delivery»");
  const [evPedido] = await db
    .select()
    .from(schema.eventosSalida)
    .where(and(eq(schema.eventosSalida.tenantId, TENANT), eq(schema.eventosSalida.tipo, "delivery_pedido")))
    .orderBy(desc(schema.eventosSalida.creado))
    .limit(1);
  const dPedido = (evPedido?.datos ?? {}) as Record<string, unknown>;
  ok(
    evPedido?.pedidoCodigo === p.codigo && dPedido.transportista != null && dPedido.modalidad === "directo",
    `«Ya pedí el delivery» avisa al cliente (evento delivery_pedido): ${JSON.stringify(dPedido)}`,
  );

  // ---------- pasarARecojo (D4): ya pedida -> rechazo ----------
  const yaPed = await pasarARecojo(TENANT, { pedidoCodigo: p.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  ok(!yaPed.ok && yaPed.motivo === "ya_pedido", "pasarARecojo rechaza cuando el delivery ya está `pedida`");

  // Helper para crear un pedido pagado de delivery listo para probar cada estado de D4
  await db
    .update(schema.productos)
    .set({ stock: 50 })
    .where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, "HE-001")));
  let seqOp = 2;
  async function nuevoPagadoDelivery() {
    const ped = await crearPedidoDe(TENANT, { resourceId: CLI, tipoEntrega: "delivery", zona: null, items: [{ productoId: "HE-001", cantidad: 1 }] });
    const c = await registrarComprobante(TENANT, {
      resourceId: CLI,
      imagenRef: "comprobantes/t/a.png",
      imagenMime: "image/png",
      pedidoCodigo: ped.codigo,
      concepto: "pedido",
      extraido: { montoBs: ped.total_bs, nroOperacion: `OP-D-${seqOp++}`, destinatario: "Ferretería El Maestro", fechaOperacion: hoy() },
    });
    await aprobarComprobante(TENANT, c.ok ? c.comprobanteId : -1, "dueno@x");
    return ped;
  }

  // 1) Desde pendiente_datos -> ok
  const pPendDatos = await nuevoPagadoDelivery();
  const rPD = await pasarARecojo(TENANT, { pedidoCodigo: pPendDatos.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  ok(rPD.ok && rPD.tipoEntrega === "recojo", "pasarARecojo desde `pendiente_datos` funciona");

  // 2) Desde pendiente -> ok y cierra tarea cotizar_delivery
  const pPend = await nuevoPagadoDelivery();
  await registrarDatosDelivery(TENANT, { resourceId: CLI, pedidoCodigo: pPend.codigo, texto: "https://maps.google.com/?q=-17.7,-63.1 tel 71234567" });
  const rP = await pasarARecojo(TENANT, { pedidoCodigo: pPend.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  const tareasPend = await db
    .select()
    .from(schema.tareasHumanas)
    .where(and(eq(schema.tareasHumanas.tenantId, TENANT), eq(schema.tareasHumanas.pedidoCodigo, pPend.codigo), eq(schema.tareasHumanas.estado, "abierto")));
  ok(rP.ok && tareasPend.length === 0, "pasarARecojo desde `pendiente` cierra tareas abiertas");

  // 3) Desde cotizada -> ok, montos intactos y evento envio_rechazado
  const pCot = await nuevoPagadoDelivery();
  await registrarDatosDelivery(TENANT, { resourceId: CLI, pedidoCodigo: pCot.codigo, texto: "https://maps.google.com/?q=-17.7,-63.1 tel 71234567" });
  await cotizarEnvioDePedido(TENANT, pCot.codigo, { costoClienteBs: 25, transportista: "Moto", usuario: "dueno@x" });
  const rC = await pasarARecojo(TENANT, { pedidoCodigo: pCot.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  const [pedCotDb] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, pCot.codigo)));
  const [evRech] = await db
    .select()
    .from(schema.eventosSalida)
    .where(and(eq(schema.eventosSalida.tenantId, TENANT), eq(schema.eventosSalida.pedidoCodigo, pCot.codigo), eq(schema.eventosSalida.tipo, "envio_rechazado")));
  ok(
    rC.ok && pedCotDb.tipoEntrega === "recojo" && pedCotDb.totalBs === pCot.total_bs && Boolean(evRech),
    "pasarARecojo desde `cotizada` mantiene montos intactos y emite `envio_rechazado`",
  );

  // 4) Desde por_pagar -> ok
  const pPP = await nuevoPagadoDelivery();
  await registrarDatosDelivery(TENANT, { resourceId: CLI, pedidoCodigo: pPP.codigo, texto: "https://maps.google.com/?q=-17.7,-63.1 tel 71234567" });
  await cotizarEnvioDePedido(TENANT, pPP.codigo, { costoClienteBs: 20, transportista: "Moto", usuario: "dueno@x" });
  await elegirPagoEnvio(TENANT, { resourceId: CLI, pedidoCodigo: pPP.codigo, modalidad: "tienda" });
  const rPP = await pasarARecojo(TENANT, { pedidoCodigo: pPP.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  ok(rPP.ok, "pasarARecojo desde `por_pagar` funciona");

  // 5) Desde aceptada (directo) -> ok
  const pAD = await nuevoPagadoDelivery();
  await registrarDatosDelivery(TENANT, { resourceId: CLI, pedidoCodigo: pAD.codigo, texto: "https://maps.google.com/?q=-17.7,-63.1 tel 71234567" });
  await cotizarEnvioDePedido(TENANT, pAD.codigo, { costoClienteBs: 20, transportista: "Moto", usuario: "dueno@x" });
  await elegirPagoEnvio(TENANT, { resourceId: CLI, pedidoCodigo: pAD.codigo, modalidad: "directo" });
  const rAD = await pasarARecojo(TENANT, { pedidoCodigo: pAD.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  ok(rAD.ok, "pasarARecojo desde `aceptada` directo funciona");

  // 6) Desde por_validar -> requiere_persona (crea tarea, no cambia el pedido)
  const pPV = await nuevoPagadoDelivery();
  await registrarDatosDelivery(TENANT, { resourceId: CLI, pedidoCodigo: pPV.codigo, texto: "https://maps.google.com/?q=-17.7,-63.1 tel 71234567" });
  await cotizarEnvioDePedido(TENANT, pPV.codigo, { costoClienteBs: 22, transportista: "Moto", usuario: "dueno@x" });
  await elegirPagoEnvio(TENANT, { resourceId: CLI, pedidoCodigo: pPV.codigo, modalidad: "tienda" });
  await registrarComprobante(TENANT, {
    resourceId: CLI,
    imagenRef: "comprobantes/t/e.png",
    imagenMime: "image/png",
    pedidoCodigo: pPV.codigo,
    concepto: "envio",
    extraido: { montoBs: 22, nroOperacion: `OP-D-${seqOp++}`, destinatario: "Ferretería El Maestro", fechaOperacion: hoy() },
  });
  const rPV = await pasarARecojo(TENANT, { pedidoCodigo: pPV.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  const [pedPvDb] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, pPV.codigo)));
  ok(!rPV.ok && rPV.motivo === "requiere_persona" && Boolean(rPV.tareaId) && pedPvDb.tipoEntrega === "delivery", "pasarARecojo desde `por_validar` devuelve requiere_persona sin cambiar el pedido");

  // 7) Desde aceptada (tienda) -> requiere_persona
  const pAT = await nuevoPagadoDelivery();
  await registrarDatosDelivery(TENANT, { resourceId: CLI, pedidoCodigo: pAT.codigo, texto: "https://maps.google.com/?q=-17.7,-63.1 tel 71234567" });
  await cotizarEnvioDePedido(TENANT, pAT.codigo, { costoClienteBs: 24, transportista: "Moto", usuario: "dueno@x" });
  await elegirPagoEnvio(TENANT, { resourceId: CLI, pedidoCodigo: pAT.codigo, modalidad: "tienda" });
  const cEnv = await registrarComprobante(TENANT, {
    resourceId: CLI,
    imagenRef: "comprobantes/t/e2.png",
    imagenMime: "image/png",
    pedidoCodigo: pAT.codigo,
    concepto: "envio",
    extraido: { montoBs: 24, nroOperacion: `OP-D-${seqOp++}`, destinatario: "Ferretería El Maestro", fechaOperacion: hoy() },
  });
  await aprobarComprobante(TENANT, cEnv.ok ? cEnv.comprobanteId : -1, "dueno@x");
  const rAT = await pasarARecojo(TENANT, { pedidoCodigo: pAT.codigo, resourceId: CLI, usuario: "cli", origen: "cliente" });
  ok(!rAT.ok && rAT.motivo === "requiere_persona" && Boolean(rAT.tareaId), "pasarARecojo desde `aceptada` tienda devuelve requiere_persona con tarea abierta");
}

main().catch((e) => { console.error("FALLÓ", e); fallos++; }).finally(async () => {
  await db.delete(schema.eventosSalida).where(eq(schema.eventosSalida.tenantId, TENANT));
  await db.delete(schema.destinosEventosArm).where(eq(schema.destinosEventosArm.tenantId, TENANT));
  await pool.end();
  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
  process.exit(fallos === 0 ? 0 : 1);
});
