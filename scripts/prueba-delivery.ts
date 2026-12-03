/**
 * Pruebas del flujo de delivery (empresa externa: primero se paga, después se cotiza). Sin modelo.
 * Uso: npm run prueba:delivery
 */
import { eq } from "drizzle-orm";
import { crearArmClienteLocal } from "../arm/src/controllers/adaptador-local";
import { cotizarEnvioDePedido, extraerDatosDelivery, faltantesDelivery, marcarDeliveryPedido } from "../arm/src/models/cotizaciones";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import { crearPedidoDe } from "../arm/src/models/pedidos";
import { textoDeUbicacion } from "../packages/comun/src/ubicacion";
import { usarArm } from "../agente/src/arm-cliente";
import { gestionarDelivery, interpretarEleccionEnvio } from "../agente/src/mastra/delivery-flujo";

const TENANT = "demo-delivery";
const CLI = "cli-delivery";
let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };
const hoy = () => new Date().toISOString().slice(0, 10);

async function main() {
  usarArm(crearArmClienteLocal());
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

  // ---------- elección de quién paga el envío ----------
  ok(interpretarEleccionEnvio("yo pago directo al delivery") === "directo", "«yo pago directo» → directo");
  ok(interpretarEleccionEnvio("que ustedes paguen el envío") === "tienda", "«ustedes paguen» → tienda");
  ok(interpretarEleccionEnvio("opción 2") === "tienda" && interpretarEleccionEnvio("opción 1") === "directo", "opción 1 / opción 2");
  ok(interpretarEleccionEnvio("no sé, cuánto era") === null, "ambiguo → no se decide por el cliente");

  // ---------- flujo completo con el ARM local ----------
  await sembrar(TENANT, "demo");
  const p = await crearPedidoDe(TENANT, { resourceId: CLI, tipoEntrega: "delivery", zona: null, items: [{ productoId: "HE-001", cantidad: 1 }] });
  const antes = await gestionarDelivery({ tenantId: TENANT, resourceId: CLI, texto: "hola" });
  ok(antes === null, "antes de pagar, el flujo de delivery no interviene");
  const comp = await registrarComprobante(TENANT, { resourceId: CLI, imagenRef: "comprobantes/t/a.png", imagenMime: "image/png", extraido: { montoBs: p.total_bs, nroOperacion: "OP-D-1", destinatario: "Ferretería El Maestro", fechaOperacion: hoy() } });
  await aprobarComprobante(TENANT, comp.ok ? comp.comprobanteId : -1, "dueno@x");

  const pide = await gestionarDelivery({ tenantId: TENANT, resourceId: CLI, texto: "hola, ya pagué" });
  ok(!!pide && /ubicación/i.test(pide.respuesta) && /teléfono/i.test(pide.respuesta), "pagado: Nova pide ubicación o dirección y teléfono");
  const parcial = await gestionarDelivery({ tenantId: TENANT, resourceId: CLI, texto: "Mi ubicación https://maps.google.com/?q=-17.7,-63.1" });
  ok(!!parcial && /falta/i.test(parcial.respuesta) && /tel/i.test(parcial.respuesta), "con solo la ubicación pide el teléfono");
  const completo = await gestionarDelivery({ tenantId: TENANT, resourceId: CLI, texto: "Mi teléfono es 71234567" });
  ok(!!completo && /persona/i.test(completo.respuesta) && !/Bs/.test(completo.respuesta), "datos completos: espere, una persona cotiza (sin dar precio)");
  const espera = await gestionarDelivery({ tenantId: TENANT, resourceId: CLI, texto: "¿cómo va mi pedido?" });
  ok(!!espera && !/Bs \d/.test(espera.respuesta), "mientras se cotiza, Nova solo dice que espere (nunca un precio de envío)");

  await cotizarEnvioDePedido(TENANT, p.codigo, { costoClienteBs: 30, transportista: "Moto Express", usuario: "dueno@x" });
  const pregunta = await gestionarDelivery({ tenantId: TENANT, resourceId: CLI, texto: "ok, ¿y cuánto sale el envío?" });
  ok(!!pregunta && /30/.test(pregunta.respuesta) && /directo/i.test(pregunta.respuesta) && /tienda/i.test(pregunta.respuesta), "cotizado: dice Bs 30 y ofrece pagar directo o por la tienda");
  const dir = await gestionarDelivery({ tenantId: TENANT, resourceId: CLI, texto: "yo pago directo al delivery" });
  ok(!!dir && /directamente/i.test(dir.respuesta), "elige pagar directo: queda para que el dueño pida el delivery");
  const [cot] = await db.select().from(schema.cotizacionesEnvio).where(eq(schema.cotizacionesEnvio.tenantId, TENANT));
  ok(cot.estado === "aceptada" && cot.modalidadPago === "directo", "la cotización queda aceptada con pago directo");
  const mk = await marcarDeliveryPedido(TENANT, p.codigo, "dueno@x");
  ok(mk.ok, "el dueño marca «Ya pedí el delivery»");
}

main().catch((e) => { console.error("FALLÓ", e); fallos++; }).finally(async () => {
  await pool.end();
  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
  process.exit(fallos === 0 ? 0 : 1);
});
