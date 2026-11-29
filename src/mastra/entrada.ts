import { abrirEscalamiento, escalamientoAbierto, type MotivoEscalamiento } from "./datos";
import { buscarConocimiento, pareceConsultaDePolitica, tieneProblemaDeclarado } from "./conocimiento";
import { cargarNegocio } from "./negocio";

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
  { motivo: "descuento", re: /\b(descuento\w*|rebaja\w*|(me (lo |la )?(deja\w*|hace\w*|da\w*|rebaja\w*)|igual\w*|baj\w+).{0,20}(mas barato|el precio|precio)|mejor precio|precio especial|regateo|oferta especial|me (lo )?deja en)\b/ },
  { motivo: "mayoreo", re: /\b(mayoreo|mayorista|al por mayor|por mayor|precio de mayor|en cantidad(es)? grande|revend\w*|reventa|distribuidor\w*)\b|\b(para (mi|nuestro|el|la) (hotel|hostal|restaurante|empresa|oficina|colegio|clinica|constructora))\b|\b(\d{2,}|\d{1,2}[.,]\d{3})\s+(unidades|piezas|equipos|aparatos|ventiladores|licuadoras|televisores|tvs|refrigeradores|lavadoras|aires|celulares|laptops|microondas|cocinas|tostadoras|planchas|cafeteras|focos)\b/ },
];

export function detectarEscalamiento(texto: string): MotivoEscalamiento | null {
  const t = norm(texto);
  return PATRONES.find((p) => p.re.test(t))?.motivo ?? null;
}

export type ResultadoEntrada =
  | { tipo: "silencio" } // una persona ya tiene el caso: Nova no responde (en WhatsApp, no se envía nada)
  | { tipo: "escalado"; respuesta: string; motivo: MotivoEscalamiento }; // el código pasó el caso a una persona

const ASUNTO: Record<MotivoEscalamiento, string> = {
  mayoreo: "su consulta de mayoreo",
  descuento: "su consulta sobre descuentos",
  reclamo: "su reclamo",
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
  if (await escalamientoAbierto(p.tenantId, p.resourceId)) return { tipo: "silencio" };

  // 2) ¿Lo decide una persona? Se escala desde el código.
  const motivo = detectarEscalamiento(p.texto);
  if (!motivo) return null;

  // «¿Tienen garantía?», «¿cuántos días para devolver?» es una duda de política, no un reclamo: si el dueño cargó la
  // política que lo responde, se atiende con Nova. Un problema declarado ("compré", "no funciona", "quiero devolver") sigue yendo a una persona.
  if (motivo === "reclamo" && pareceConsultaDePolitica(p.texto) && !tieneProblemaDeclarado(p.texto) && (await buscarConocimiento(p.tenantId, p.texto, 1)).length > 0) {
    return null;
  }

  const negocio = await cargarNegocio(p.tenantId);
  await abrirEscalamiento(p.tenantId, {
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
