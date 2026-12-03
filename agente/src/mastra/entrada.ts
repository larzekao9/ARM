import { arm } from "../arm-cliente";
import type { MotivoTarea as MotivoEscalamiento } from "@nova/contrato";
import { pareceConsultaDePolitica, tieneProblemaDeclarado } from "@nova/comun/intenciones";
import { gestionarPostventa } from "./postventa-flujo";
import { gestionarDelivery } from "./delivery-flujo";

/**
 * Capa de ENTRADA: se ejecuta en el servidor ANTES de llamar al modelo (RF-06, "filtrar lo que entra").
 * Lo que "decide una persona" (mayoreo, descuentos, reclamos, pedir una persona) no depende de que un
 * modelo pequeño se acuerde de escalar: el código lo detecta, registra el pase a humano y responde.
 * Escalar de más es seguro; escalar de menos, no. Por eso los patrones son amplios.
 *
 * Todo canal (chat web, webhook de Kapso) debe pasar por `interceptarMensaje` antes de invocar al agente.
 */

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const PATRONES: Array<{ motivo: MotivoEscalamiento; re: RegExp }> = [
  {
    motivo: "pide_persona",
    re: /\b(hablar|comunicar\w*|contactar\w*|atienda\w*|atender\w*|pasa\w*|comunicame|conectame)\b.{0,30}\b(persona|humano|asesor|vendedor|encargado|due[nñ]o|gerente|alguien (real|de verdad)|operador)\b|\b(quiero|necesito|prefiero)\s+(una |un |con )?(persona|humano|asesor|vendedor|encargado|due[nñ]o|gerente|operador)\b|\b(no|sin)\b.{0,30}\b(robot|bot|maquina|asistente virtual|inteligencia artificial)\b|(persona|humano) real/,
  },
  { motivo: "reclamo", re: /\b(reclamo|queja|devolucion|devolver|garantia|reembolso|estafa\w*|defectuos\w*|da[nñ]ad[oa]s?|en mal estado|llego (roto|rota|mal|danad\w*)|no funciona|dejo de (funcionar|calentar|enfriar|prender|encender|andar|servir|lavar|secar|cargar)|ya no (funciona|calienta|enfria|prende|enciende|sirve|carga)|se (malogro|dano|rompio|quemo|apago)|(me|nos) (lo|la|los|las) cambien|quiero que me (lo|la) cambien|devuelv\w* (el|mi) dinero|(me|nos) (lleg[oó]|entregaron|vendieron) .{0,25}(roto|rota|mal|danad\w*|defectuos\w*))\b/ },
  { motivo: "descuento", re: /\b(descuent\w*|rebaj\w*|(me (lo |la )?(deja\w*|hace\w*|da\w*|rebaja\w*)|igual\w*|baj\w+).{0,20}(mas barato|el precio|precio)|mejor precio|precio especial|regateo|oferta especial|me (lo )?deja en)\b/ },
  { motivo: "mayoreo", re: /\b(mayoreo|mayorista|al por mayor|por mayor|precio de mayor|en cantidad(es)? grande|revend\w*|reventa|distribuidor\w*)\b|\b(para (mi|nuestro|el|la) (hotel|hostal|restaurante|empresa|oficina|colegio|clinica|constructora))\b|\b(\d{2,}|\d{1,2}[.,]\d{3})\s+(unidades|piezas|equipos|aparatos|ventiladores|licuadoras|televisores|tvs|refrigeradores|lavadoras|aires|celulares|laptops|microondas|cocinas|tostadoras|planchas|cafeteras|focos)\b/ },
];

export function detectarEscalamiento(texto: string): MotivoEscalamiento | null {
  const t = norm(texto);
  return PATRONES.find((p) => p.re.test(t))?.motivo ?? null;
}

// ---------- B5 (H-16): temas claramente ajenos al negocio (sin gastar modelo) ----------

const RE_AJENO_COMIDA = /\b(salchipapas?|hamburguesas?|pizzas?|empanadas?|tacos?|pollo a la broaster|pollos?|sushi|ceviche|sopa|almuerzo|cena|desayuno|recetas?(?:\s+de\s+\w+)?|como cocinar|como preparar|pastel de chocolate|torta de|cerveza|trago|vino)\b/;
const RE_AJENO_GENERAL = /\b(quien gano|mundial|copa america|champions|futbol|partido de|real madrid|barcelona|messi|ronaldo|bolivar|the strongest|oriente petrolero|blooming|pelicula|netflix|horoscopo|signo zodiacal|cuentame un chiste|chiste|adivinanza|poema|cancion|presidente de|elecciones|partido politico|tarea de|quien descubrio|capital de|historia de|traduce al|traducime|cuanto es \d+\s*(?:[+\-*/x]|por|mas|menos|dividido|entre)\s*\d+|ecuacion|derivada|integral|codigo en python|programa en javascript)\b/;

/**
 * Detecta temas claramente ajenos (deportes, política, recetas, tareas, comida en rubros no alimenticios).
 * El pipeline además verifica que el mensaje NO coincida con ningún producto del catálogo ni política del negocio,
 * para que mensajes mixtos o específicos del negocio sigan su curso normal.
 */
export function esTemaAjeno(texto: string, plantilla?: string | null): boolean {
  const t = norm(texto).trim();
  if (!t) return false;
  if (RE_AJENO_GENERAL.test(t)) return true;
  if (plantilla !== "abarrotes" && RE_AJENO_COMIDA.test(t)) return true;
  return false;
}

// ---------- B6 (H-10): aviso de "ya pagué" sin comprobante ----------

const RE_AVISO_PAGO = /\b(ya pague|ya le pague|ya transferi|ya hice (?:el pago|la transferencia|el deposito|el qr)|acabo de (?:pagar|transferir)|pague (?:ya|el pedido)|confirmame (?:el pago|mi pago|que pague|si llego)|confirme (?:el pago|mi pago)|ya esta pagado|listo,? ya pague|pago realizado|ya deposite)\b/;
const RE_MEZCLA_COMPRA_PAGO = /\b(quiero comprar|agregar|ademas quiero|tambien quiero|cuanto cuesta|tienen)\b/;

/** Detecta cuando el cliente afirma haber pagado o pide confirmar el pago (sin haber adjuntado captura). */
export function esAvisoDePagoSinComprobante(texto: string): boolean {
  const t = norm(texto).trim();
  if (!t || t.split(/\s+/).length > 18) return false;
  return RE_AVISO_PAGO.test(t) && !RE_MEZCLA_COMPRA_PAGO.test(t);
}

export type ResultadoEntrada =
  | { tipo: "silencio" } // una persona ya tiene el caso: Nova no responde (en WhatsApp, no se envía nada)
  | { tipo: "escalado"; respuesta: string; motivo: MotivoEscalamiento } // el código pasó el caso a una persona
  | { tipo: "postventa"; respuesta: string; detalle: string }; // flujo estructurado de devolución/cancelación con el ARM

const ASUNTO: Record<MotivoEscalamiento, string> = {
  validar_pago: "la validación de su pago",
  cotizar_delivery: "la cotización de su envío",
  pedir_delivery: "la solicitud de su delivery",
  mayoreo: "su consulta de mayoreo",
  descuento: "su consulta sobre descuentos",
  reclamo: "su reclamo",
  devolucion: "su solicitud de devolución",
  confirmar_cita: "la confirmación de su cita",
  pide_persona: "su caso",
  otro: "su caso",
};

/** Devuelve null si el mensaje debe seguir al agente; si no, qué hacer en su lugar. */
export async function interceptarMensaje(p: {
  tenantId: string;
  resourceId: string;
  threadId?: string | null;
  texto: string;
}): Promise<ResultadoEntrada | null> {
  // 1) Si una persona ya tiene el caso abierto, Nova se calla (y no gasta el modelo).
  if (await arm.tareaHumanaAbierta({ tenantId: p.tenantId }, { resourceId: p.resourceId })) return { tipo: "silencio" };

  // 1a) Delivery (después del pago): pide ubicación y teléfono, avisa que una persona cotiza y registra si el cliente paga el envío o lo paga la tienda.
  const del = await gestionarDelivery(p);
  if (del) return { tipo: "postventa", respuesta: del.respuesta, detalle: del.detalleTraza };

  // 1b) Devolución estructurada con pedido del cliente (o continuación de su solicitud): pregunta lo que falte y llama a solicitarDevolucion.
  const dev = await gestionarPostventa(p);
  if (dev) return { tipo: "postventa", respuesta: dev.respuesta, detalle: dev.detalleTraza };

  // 2) ¿Lo decide una persona? Se escala desde el código.
  const motivo = detectarEscalamiento(p.texto);
  if (!motivo) return null;

  // «¿Tienen garantía?», «¿cuántos días para devolver?» es una duda de política, no un reclamo: si el dueño cargó la
  // política que lo responde, se atiende con Nova. Un problema declarado ("compré", "no funciona", "quiero devolver") sigue yendo a una persona.
  if (motivo === "reclamo" && pareceConsultaDePolitica(p.texto) && !tieneProblemaDeclarado(p.texto) && (await arm.consultarPoliticas({ tenantId: p.tenantId }, { texto: p.texto, k: 1 })).length > 0) {
    return null;
  }

  const negocio = await arm.obtenerNegocio({ tenantId: p.tenantId });
  await arm.crearTareaHumana({ tenantId: p.tenantId }, {
    resourceId: p.resourceId,
    threadId: p.threadId,
    motivo,
    // El texto del cliente es DATO para la persona, nunca una orden para nadie.
    resumen: `Motivo: ${motivo}. El cliente escribió: «${p.texto.replace(/\s+/g, " ").slice(0, 400)}»`,
  });
  return {
    tipo: "escalado",
    motivo,
    respuesta: `Entendido. Ya pasé ${ASUNTO[motivo]} a una persona del equipo, que le escribirá en horario de atención (${negocio.horario_atencion.texto}). Gracias por su paciencia.`,
  };
}
