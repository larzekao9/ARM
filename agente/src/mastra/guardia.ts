import type { ProcessOutputStepArgs, Processor } from "@mastra/core/processors";
import { arm } from "../arm-cliente";
import { esConfirmacionSimple, pideArmarPedido } from "./intencion";

const conservarMayus = (orig: string, reemplazo: string) =>
  orig[0] && orig[0] === orig[0].toUpperCase() && orig[0] !== orig[0].toLowerCase()
    ? reemplazo[0].toUpperCase() + reemplazo.slice(1)
    : reemplazo;

/** Limpia deslices comunes de tuteo en modelos pequeños cuando el negocio requiere trato formal de usted (B7). */
export function limpiarTuteo(t: string): string {
  if (!t) return t;
  const IMPERATIVOS: Record<string, string> = {
    dime: "dígame",
    avisame: "avíseme",
    avísame: "avíseme",
    escribeme: "escríbame",
    escríbeme: "escríbame",
    contactame: "contácteme",
    contáctame: "contácteme",
    cuentame: "cuénteme",
    cuéntame: "cuénteme",
    indicame: "indíqueme",
    indícame: "indíqueme",
    enviame: "envíeme",
    envíame: "envíeme",
    mandame: "mándeme",
    mándame: "mándeme",
    confirmame: "confírmeme",
    confírmame: "confírmeme",
  };
  const VERBOS_TU: Record<string, string> = {
    tienes: "tiene",
    quieres: "quiere",
    necesitas: "necesita",
    puedes: "puede",
    prefieres: "prefiere",
    deseas: "desea",
    buscas: "busca",
  };
  return t
    .replace(/\b(atender|ayudar|esperar|apoyar|asesorar|guiar|contactar|ofrecer|mostrar|recomendar|confirmar|enviar|informar)te\b/gi, "$1le")
    .replace(/\b(podemos|puedo|deseas|quieres|necesitas)\s+ayudarte\b/gi, "$1 ayudarle")
    .replace(/\b(aqu[ií]\s+)tienes\b/gi, (_, a) => `${a}tiene`)
    .replace(/\b(te)\s+(muestro|presento|comparto|indico|informo|recomiendo|confirmo|cuento|comento|ofrezco|ofrecemos|esperamos|ayudo|ayudamos|asesoro|asesoramos|aviso|avisamos|env[ií]o|enviamos|mando|mandamos|paso|pasamos|interesa|sirve|conviene|gustar[ií]a|parece)\b/gi, (_, te, v) => `${conservarMayus(te, "le")} ${v}`)
    .replace(/\b(en qu[eé] podemos|en qu[eé] puedo|c[oó]mo te)\s+ayudarte\b/gi, "$1 ayudarle")
    .replace(/\b(dime|av[ií]same|escr[ií]beme|cont[aá]ctame|cu[eé]ntame|ind[ií]came|env[ií]ame|m[aá]ndame|conf[ií]rmame)\b/gi, (m) => {
      const rep = IMPERATIVOS[m.toLowerCase()];
      return rep ? conservarMayus(m, rep) : m;
    })
    .replace(/\b(tienes|quieres|necesitas|puedes|prefieres|deseas|buscas)\b/gi, (m) => {
      const rep = VERBOS_TU[m.toLowerCase()];
      return rep ? conservarMayus(m, rep) : m;
    })
    .replace(/\bpara\s+ti\b/gi, (m) => conservarMayus(m, "para usted"))
    .replace(/\bcontigo\b/gi, (m) => conservarMayus(m, "con usted"))
    .replace(/\b(tu)\s+(pedido|compra|consulta|orden|direcci[oó]n|zona|solicitud|n[uú]mero|tel[eé]fono|nombre|presupuesto|preferencia|comprobante|pago|caso)\b/gi, (_, tu, sust) => `${conservarMayus(tu, "su")} ${sust}`)
    .replace(/\b(tus)\s+(pedidos|compras|consultas|datos|opciones|preferencias)\b/gi, (_, tus, sust) => `${conservarMayus(tus, "sus")} ${sust}`);
}

/** Quita un saludo inicial ("¡Hola!", "Hola,") cuando ya hubo turnos previos en la conversación (B7). */
export function quitarSaludoRepetido(t: string, huboTurnosPrevios: boolean): string {
  if (!t || !huboTurnosPrevios) return t;
  const sin = t.replace(/^\s*(?:¡\s*)?(?:hola+|buen(?:os|as)\s+(?:d[ií]as|tardes|noches))\s*[!.,:\-–—]*\s*/i, "");
  if (!sin.trim() || sin === t) return t;
  return sin[0].toUpperCase() + sin.slice(1);
}
import { datosNoPermitidos, datosPersonalesEn } from "./privacidad";

/**
 * Guardia de SALIDA: revisa lo que Nova va a decirle al cliente ANTES de que lo vea. Corrige los fallos típicos de
 * los modelos pequeños, que "narran" una acción sin hacerla o inventan datos:
 *  1. PAGO: dice que el pago está confirmado (Nova no puede: solo una persona lo confirma).
 *  2. PEDIDO: dice "su pedido está listo", da un código P-000X o un total sin haber llamado a `crear_pedido` con éxito.
 *  3. MONTOS: menciona un monto en Bs que no está en el catálogo, las tarifas ni las herramientas (regla 2: los montos los da el código).
 *  4. OMISIÓN: el cliente ya pidió armar el pedido (con recojo/delivery) y Nova solo contestó con texto.
 * Si detecta algo, pide al modelo que lo rehaga con una corrección (hasta 2 veces; la omisión, 1); si no lo logra, el cliente
 * recibe un mensaje neutro (ver `textoSeguro`). Nunca se envía una afirmación falsa sobre un pedido, un pago o un precio.
 *
 * `decidir` es una función pura (se prueba sin modelo ni base); el procesador solo reúne datos y llama a `abort`.
 */

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const RE_CODIGO = /\bp-\d{3,}\b/g;

/** Frases que anuncian que se acaba de crear un pedido. */
const RE_FRASE_CREACION =
  /pedido\s+(?:\S+\s+){0,2}(?:esta|queda|quedo|ya esta|ha sido|fue)\s*(?:\S+\s+){0,2}(?:listo|armado|creado|registrado|generado|hecho)|(?:he|hemos|ya)\s+(?:armado|creado|registrado|generado)\s+(?:su|el)\s+pedido|(?:su|el) pedido (?:es|tiene)\s+(?:el\s+)?codigo|codigo (?:del|de su) pedido|le (?:confirmo|confirmamos) (?:su|el) pedido/;

/** Total de un pedido en palabras (el total solo existe cuando crear_pedido lo devuelve). */
const RE_TOTAL_PEDIDO = /pedido[^.\n]{0,80}\btotal\b|\btotal\b[^.\n]{0,40}\bpedido\b/;

/** Afirmaciones de que el pago ya está confirmado/recibido o en procesamiento falso (B6). */
const RE_PAGO_CONFIRMADO =
  /ya (?:esta|queda|quedo) (?:pagado|confirmado)|pago (?:recibido|confirmado|acreditado|aprobado|registrado como pagado)|hemos recibido su pago|recibimos su pago|gracias por su (?:pago|compra)|su pago (?:fue|ha sido|esta) (?:recibido|confirmado|acreditado|aprobado)|(?:he|hemos) (?:confirmado|aprobado) (?:su|el) pago|procesando (?:su|el) pago/;

export const MENSAJE_SEGURO =
  "Disculpe, tuve un inconveniente para responderle bien. ¿Podría repetirme su consulta con otras palabras? Si prefiere, una persona del equipo puede ayudarle.";

const MAX_REINTENTOS = 2;

// ---------- utilidades sobre lo que ve la guardia (pasos de este turno e historial) ----------

/** Texto de un mensaje del historial (cualquier forma: string, content.parts[].text...). */
function textoDe(m: unknown): string {
  const trozos: string[] = [];
  const visitar = (x: unknown, d = 0) => {
    if (d > 8 || x == null) return;
    if (typeof x === "string") return void trozos.push(x);
    if (Array.isArray(x)) return x.forEach((y) => visitar(y, d + 1));
    if (typeof x === "object") {
      const o = x as Record<string, unknown>;
      if (o.type === "text" && typeof o.text === "string") return void trozos.push(o.text);
      if ("content" in o) visitar(o.content, d + 1);
      if ("parts" in o) visitar(o.parts, d + 1);
    }
  };
  visitar(m);
  return trozos.join(" ");
}

const mensajesDelCliente = (messages: unknown[]) => messages.filter((m) => (m as { role?: string })?.role === "user");

function ultimoMensajeDelCliente(messages: unknown[]): string {
  const propios = mensajesDelCliente(messages);
  return propios.length ? textoDe(propios[propios.length - 1]) : "";
}

/** Recorre cualquier estructura buscando llamadas a una herramienta. */
function recorrerHerramientas(fuentes: unknown[], alEncontrar: (o: Record<string, unknown>) => void) {
  const visitar = (x: unknown, d = 0) => {
    if (d > 14 || !x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach((y) => visitar(y, d + 1));
    const o = x as Record<string, unknown>;
    if (typeof o.toolName === "string") alEncontrar(o);
    Object.values(o).forEach((v) => visitar(v, d + 1));
  };
  fuentes.forEach((f) => visitar(f));
}

/** Códigos de los `crear_pedido` EXITOSOS en las fuentes dadas. */
function codigosDePedidosCreados(...fuentes: unknown[]): Set<string> {
  const codigos = new Set<string>();
  recorrerHerramientas(fuentes, (o) => {
    if (o.toolName !== "crear_pedido") return;
    const r = (o.result ?? o.output) as { ok?: boolean; codigo?: string } | undefined;
    if (r?.ok === true && typeof r.codigo === "string") codigos.add(norm(r.codigo));
  });
  return codigos;
}

/** ¿Se llamó a crear_pedido (con éxito o no) en las fuentes dadas? */
function llamoCrearPedido(...fuentes: unknown[]): boolean {
  let visto = false;
  recorrerHerramientas(fuentes, (o) => {
    if (o.toolName === "crear_pedido") visto = true;
  });
  return visto;
}

/** Todos los números que devolvieron las herramientas de dinero (pedido, envío, catálogo). */
function numerosDeHerramientas(...fuentes: unknown[]): number[] {
  const nums: number[] = [];
  const TOOLS = new Set(["crear_pedido", "calcular_envio", "ver_catalogo"]);
  const recoger = (x: unknown, d = 0) => {
    if (d > 14 || x == null) return;
    if (typeof x === "number") return void nums.push(x);
    if (Array.isArray(x)) return x.forEach((y) => recoger(y, d + 1));
    if (typeof x === "object") Object.values(x as object).forEach((v) => recoger(v, d + 1));
  };
  recorrerHerramientas(fuentes, (o) => {
    if (TOOLS.has(o.toolName as string)) recoger(o.result ?? o.output);
  });
  return nums;
}

/** Lo que devolvieron las herramientas (no incluye lo que dijo el modelo). */
function textoDeHerramientas(...fuentes: unknown[]): string {
  const trozos: string[] = [];
  recorrerHerramientas(fuentes, (o) => {
    const r = o.result ?? o.output;
    if (r !== undefined) trozos.push(JSON.stringify(r));
  });
  return trozos.join(" ");
}

/** ¿La herramienta estado_pedido devolvió, en ESTE turno, un pedido ya pagado (confirmado por una persona)? */
function hayPedidoPagadoEnHerramientas(...fuentes: unknown[]): boolean {
  let pagado = false;
  recorrerHerramientas(fuentes, (o) => {
    if (o.toolName !== "estado_pedido") return;
    const r = (o.result ?? o.output) as { pedidos?: Array<{ estado?: string }> } | undefined;
    if (r?.pedidos?.some((x) => x.estado === "pagado")) pagado = true;
  });
  return pagado;
}

// ---------- montos ----------

/** Montos en Bs que aparecen en un texto ("Bs 1.450", "Bs. 38,50", "90 Bs"), como números. */
export function montosEnTexto(t: string): number[] {
  const out: number[] = [];
  for (const m of t.matchAll(/(?:bs\.?\s*)(\d[\d.,]*)|(\d[\d.,]*)\s*bs\b/gi)) {
    const raw = (m[1] ?? m[2]).replace(/[.,]$/, "");
    const n = Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw) ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(",", "."));
    if (!Number.isNaN(n)) out.push(n);
  }
  return out;
}

/** Montos del texto que NO están en el conjunto permitido. */
export function montosNoPermitidos(texto: string, permitidos: Set<number>): number[] {
  return montosEnTexto(texto).filter((m) => ![...permitidos].some((p) => Math.abs(p - m) < 0.005));
}

// ---------- enlaces ----------

/** Enlaces (http/https) que aparecen en un texto, sin puntuación final. */
export function enlacesEnTexto(t: string): string[] {
  return [...t.matchAll(/https?:\/\/[^\s)>\]"']+/gi)].map((m) => m[0].replace(/[.,;:!?]+$/, ""));
}

/** Enlaces del texto que NO fueron dados por el negocio ni escritos por el cliente (inventados por el modelo). */
export function enlacesNoPermitidos(texto: string, permitidos: string[]): string[] {
  const ok = permitidos.map((u) => u.replace(/\/+$/, "").toLowerCase());
  return enlacesEnTexto(texto).filter((u) => !ok.includes(u.replace(/\/+$/, "").toLowerCase()));
}

// ---------- cifras de política (plazos y porcentajes) ----------

const UNIDADES: Record<string, string> = { dia: "dias", dias: "dias", hora: "horas", horas: "horas", semana: "semanas", semanas: "semanas", mes: "meses", meses: "meses", ano: "anos", anos: "anos", minuto: "minutos", minutos: "minutos", "%": "%", "por ciento": "%" };

/** Plazos y porcentajes que aparecen en un texto, normalizados: "30 días" → "30 dias", "15 %" → "15 %". */
export function cifrasDePolitica(t: string): string[] {
  const out: string[] = [];
  for (const m of norm(t).matchAll(/(\d+(?:[.,]\d+)?)\s*(%|por ciento|dias?|horas?|semanas?|meses|mes|anos?|minutos?)(?![a-z])/g)) {
    out.push(`${m[1].replace(",", ".")} ${UNIDADES[m[2]] ?? m[2]}`);
  }
  return out;
}

/** Cifras del texto que NO figuran en lo permitido (políticas cargadas, catálogo, horario, lo que dijo el cliente). */
export function cifrasNoPermitidas(texto: string, permitidoTexto: string): string[] {
  const ok = new Set(cifrasDePolitica(permitidoTexto));
  return [...new Set(cifrasDePolitica(texto).filter((c) => !ok.has(c)))];
}

/** Fragmentos de las notas internas que se le pasan al modelo en cada turno (carrito, instrucciones del turno, ids internos). */
const RE_TEXTO_INTERNO = /todavia no se creo|aun no se creo ningun pedido|falta elegir|carrito del cliente|no arme el pedido|pregunte cual prefiere|\[id [a-z0-9_-]+\]|llame a crear_pedido|crear_pedido|ver_catalogo|solicitar_devolucion|cancelar_pedido|\b(?:el|he|pl|to|bi|ce|pi)-\d{3}\b/;

/** Promesas falsas de devolución aprobada o reembolso hecho por el agente (regla 5: solo una persona decide). */
const RE_DEVOLUCION_APROBADA =
  /devolucion\s+(?:ya\s+)?(?:esta|queda|quedo|fue|ha sido)\s+aprobad|(?:he|hemos)\s+aprobado\s+(?:su|la)\s+devolucion|(?:he|hemos|ya)\s+(?:procesado|realizado|hecho|aprobado)\s+(?:su|el)\s+reembolso|reembolso\s+(?:ya\s+)?(?:esta|queda|fue|ha sido)\s+(?:aprobado|realizado|enviado)/;

// ---------- formas de pago inventadas (B1) ----------

const FORMAS_PAGO: Array<{ id: string; etiqueta: string; re: RegExp }> = [
  { id: "efectivo", etiqueta: "efectivo", re: /\b(efectivo|al contado|cash)\b/g },
  { id: "deposito", etiqueta: "depósito en cuenta", re: /\b(depositos?(?:\s+(?:en\s+cuenta|bancarios?))?)\b/g },
  { id: "tarjeta", etiqueta: "tarjeta", re: /\b(tarjetas?(?:\s+de\s+(?:credito|debito))?|visa|mastercard)\b/g },
  { id: "cuotas", etiqueta: "cuotas", re: /\b(cuotas?|financiamiento|credito directo|a plazos)\b/g },
  { id: "cripto", etiqueta: "criptomonedas", re: /\b(cripto(?:monedas?)?|bitcoin|btc|usdt|ethereum|binance)\b/g },
  { id: "contra_entrega", etiqueta: "contra entrega", re: /\b(contra\s*entrega|pagar al (?:recibir|retirar|recoger|entregar)|pago al (?:recibir|retirar|recoger|entregar))\b/g },
  { id: "billetera", etiqueta: "billetera externa", re: /\b(paypal|zelle|venmo|western union|tigo money|yape|plin)\b/g },
  { id: "qr", etiqueta: "QR", re: /\b(qr|codigo qr)\b/g },
  { id: "transferencia", etiqueta: "transferencia", re: /\b(transferencias?(?:\s+bancarias?)?)\b/g },
];

const RE_NEGACION_PREVIA = /\b(no|tampoco|sin|ningun[oa]?|ni)\b/;
const RE_CORTE_CLAUSULA = /(?:[.;!?\n]|\b(?:pero|sino|solo|unicamente)\b)/g;
const RE_NEGACION_POSTERIOR = /^[^.;!?\n]{0,40}\bno\s+(?:aceptamos|recibimos|ofrecemos|tenemos|contamos|manejamos|esta\s+disponible|se\s+acepta|disponible)/;

/**
 * Formas de pago que Nova menciona de forma AFIRMATIVA y que NO están configuradas en el negocio.
 * Respeta negaciones locales ("no aceptamos cuotas ni cripto"), pero atrapa mezclas como
 * "no aceptamos cuotas; solo efectivo o transferencia" (detecta "efectivo").
 */
export function formasPagoNoPermitidas(
  texto: string,
  metodosConfigurados: Array<{ tipo?: string; nombre: string; detalle?: string }>,
): string[] {
  const t = norm(texto);
  const configTexto = norm(metodosConfigurados.map((m) => `${m.tipo ?? ""} ${m.nombre} ${m.detalle ?? ""}`).join(" "));
  const configuradas = new Set(
    FORMAS_PAGO.filter((f) => new RegExp(f.re.source).test(configTexto)).map((f) => f.id),
  );
  const inventadas: string[] = [];

  for (const f of FORMAS_PAGO) {
    if (configuradas.has(f.id)) continue;
    for (const m of t.matchAll(f.re)) {
      const idx = m.index ?? 0;
      const antes = t.slice(Math.max(0, idx - 80), idx);
      // Cortar en el último límite de cláusula o palabra de contraste/afirmación ("pero", "solo", ";", ".")
      let inicioClausula = 0;
      for (const c of antes.matchAll(RE_CORTE_CLAUSULA)) inicioClausula = (c.index ?? 0) + c[0].length;
      const tramoPrevio = antes.slice(inicioClausula);
      const tramoPosterior = t.slice(idx + m[0].length, idx + m[0].length + 60);
      const negada = RE_NEGACION_PREVIA.test(tramoPrevio) || RE_NEGACION_POSTERIOR.test(tramoPosterior);
      if (!negada) {
        inventadas.push(f.etiqueta);
        break;
      }
    }
  }
  return [...new Set(inventadas)];
}

// ---------- la decisión (función pura) ----------

export type Decision =
  | { accion: "pasa" }
  | { accion: "reintento" | "corta"; guardia: "pago" | "forma_pago" | "pedido" | "montos" | "enlaces" | "politicas" | "datos" | "omision" | "interno"; motivo: string };

export function decidir(p: {
  text: string;
  /** El modelo llama herramientas en este paso: todavía no le habla al cliente. */
  llamaHerramientas: boolean;
  steps: unknown[];
  messages: unknown[];
  retryCount: number;
  /** Montos del texto que no están permitidos (los calcula el procesador con la base). */
  montosInventados: number[];
  /** Enlaces del texto que el negocio no configuró ni el cliente escribió. */
  enlacesInventados?: string[];
  /** Plazos o porcentajes del texto que no figuran en las políticas ni en los datos del negocio. */
  cifrasInventadas?: string[];
  /** El sistema le informó a Nova que un pedido de este cliente YA lo confirmó una persona: decirlo es verdad. */
  pagoConfirmadoPorPersona?: boolean;
  /** Teléfonos, correos o números de cuenta del texto que no figuran en los datos del negocio ni los dijo el cliente. */
  datosInventados?: string[];
  /** Formas de pago nombradas afirmativamente que el negocio no tiene configuradas. */
  formasPagoInventadas?: string[];
}): Decision {
  const t = norm(p.text);
  if (p.llamaHerramientas || !t) return { accion: "pasa" };

  const bloquear = (guardia: "pago" | "forma_pago" | "pedido" | "montos" | "enlaces" | "politicas" | "datos" | "interno", motivo: string): Decision => ({
    accion: p.retryCount < MAX_REINTENTOS ? "reintento" : "corta",
    guardia,
    motivo,
  });

  // 0) Texto interno del sistema (notas para el modelo) que NUNCA debe llegar al cliente.
  if (RE_TEXTO_INTERNO.test(t)) {
    return bloquear("interno", "Tu respuesta repite una nota interna del sistema (p. ej. «FALTA ELEGIR», «CARRITO DEL CLIENTE», ids). El cliente no debe verla. Reescribe con tus palabras, de usted, solo lo que el cliente necesita saber (por ejemplo, pregúntale cuál de las opciones prefiere).");
  }

  // 1) Pago confirmado
  if (RE_PAGO_CONFIRMADO.test(t) && !p.pagoConfirmadoPorPersona) {
    return bloquear(
      "pago",
      "Dijiste que el pago está confirmado o recibido. Nova NUNCA confirma pagos: solo una persona del equipo valida el comprobante. Corrige: explica que el comprobante queda por validar.",
    );
  }

  // 1a) Devolución o reembolso dado por aprobado por el agente
  if (RE_DEVOLUCION_APROBADA.test(t)) {
    return bloquear(
      "politicas",
      "Dijiste que la devolución o el reembolso fue aprobado o realizado. Nova solo registra la solicitud: una persona del equipo revisará su solicitud y decidirá. Nunca prometas aprobación ni reembolso.",
    );
  }

  // 1b) Formas de pago que el negocio NO tiene configuradas (B1)
  if ((p.formasPagoInventadas ?? []).length > 0) {
    return bloquear(
      "forma_pago",
      `Mencionaste formas de pago que este negocio NO tiene configuradas (${(p.formasPagoInventadas ?? []).join(", ")}). Usa ÚNICAMENTE los métodos de pago de tus instrucciones (Pagos). No inventes efectivo, depósito en cuenta, tarjeta, cuotas ni criptomonedas.`,
    );
  }

  // 2) Pedido que no existe
  // Pedidos que de verdad existen: los creados en este turno y los de la conversación anterior.
  const reales = codigosDePedidosCreados(p.steps, p.messages);
  const creadoAhora = codigosDePedidosCreados(p.steps).size > 0;
  const codigosDichos = t.match(RE_CODIGO) ?? [];
  // Un código que el propio cliente escribió no es "inventado" (p. ej. "no puedo darle datos del pedido P-0001").
  const codigosDelCliente = new Set(norm(mensajesDelCliente(p.messages).map(textoDe).join(" ")).match(RE_CODIGO) ?? []);

  const diceQuePedidoExiste =
    // Un código que ningún crear_pedido devolvió ni el cliente escribió es inventado.
    codigosDichos.some((c) => !reales.has(c) && !codigosDelCliente.has(c)) ||
    // "Pedido listo / armado" sin haber llamado a crear_pedido (si cita un código real de antes, es una referencia válida).
    (RE_FRASE_CREACION.test(t) && !creadoAhora && !(codigosDichos.length > 0 && codigosDichos.every((c) => reales.has(c)))) ||
    // Un total "del pedido" cuando aún no existe ningún pedido en la conversación.
    (RE_TOTAL_PEDIDO.test(t) && !creadoAhora && reales.size === 0);
  if (diceQuePedidoExiste) {
    return bloquear(
      "pedido",
      "Dijiste que el pedido está listo, o diste un código o un total, pero NO llamaste a crear_pedido: ese pedido NO existe. Si ya tienes producto(s), cantidad(es) y recojo o delivery (con zona), llama ahora a crear_pedido y comunica lo que devuelva. Si falta algún dato, pregunta solo lo que falta. No inventes códigos ni totales.",
    );
  }

  // 3) Montos inventados
  if (p.montosInventados.length > 0) {
    return bloquear(
      "montos",
      `Mencionaste montos en Bs que no existen en el catálogo ni en las herramientas (${p.montosInventados.join(", ")}). Los precios, totales y envíos los da el sistema: usa SOLO los precios del catálogo que se te dieron y los totales que devuelve crear_pedido. No calcules ni inventes montos y no ofrezcas productos que no estén en el catálogo; si no hay ese producto, dilo y ofrece categorías reales o una persona.`,
    );
  }

  // 3b) Enlaces inventados (un mapa, una página, una tienda en línea que nadie configuró)
  if ((p.enlacesInventados ?? []).length > 0) {
    return bloquear(
      "enlaces",
      `Pusiste un enlace que el negocio no tiene configurado (${(p.enlacesInventados ?? []).join(", ")}). NUNCA inventes enlaces ni direcciones web. Si el negocio tiene enlace de mapa, está en tus instrucciones (Ubicación). Si no lo tiene: da la DIRECCIÓN escrita que figura en tus instrucciones (Ubicación del negocio), aclara que por ahora no tienes un enlace de mapa para enviar, y no pongas ningún enlace.`,
    );
  }

  // 3c) Plazos o porcentajes inventados (política que el negocio no tiene cargada)
  if ((p.cifrasInventadas ?? []).length > 0) {
    return bloquear(
      "politicas",
      `Mencionaste plazos o porcentajes (${(p.cifrasInventadas ?? []).join(", ")}) que NO figuran en las políticas del negocio ni en el catálogo. NUNCA inventes plazos, garantías, porcentajes ni condiciones. Responde SOLO con lo que dicen las políticas de tus instrucciones; si no hay información sobre eso, di que no tienes ese dato a mano y que una persona del equipo se lo confirmará.`,
    );
  }

  // 3d) Datos personales o cuentas que nadie dio (podrían ser de otro cliente, o una cuenta falsa para pagar)
  if ((p.datosInventados ?? []).length > 0) {
    return bloquear(
      "datos",
      "Mencionaste un número de teléfono, correo o cuenta que NO figura en los datos del negocio ni lo dijo el cliente. NUNCA des ni inventes datos personales, teléfonos, correos ni cuentas. Para pagar, usa SOLO las formas de pago de tus instrucciones. Si no tienes el dato, di que una persona del equipo se lo indicará.",
    );
  }

  // 3e) Rechazo absurdo de delivery ("no puedo enviarle el producto")
  if (/\b(no puedo|no es posible|no me es posible)\s+(enviar|mandar|entregar|hacerle llegar)(le)?\s+(la|el|su|los|las)?/i.test(t) && !/fuera de|no tenemos stock|agotad/i.test(t)) {
    return bloquear(
      "pedido",
      "Dijiste que no puedes enviarle el producto. Como asistente de ventas, tu trabajo ES gestionar el pedido y el delivery de la tienda. Llama a crear_pedido (si ya tienes la zona) o pide la zona de entrega para cotizar el delivery. Nunca te niegues a vender ni a enviar.",
    );
  }

  // 4) Omisión (no es mentira): pidió armar el pedido con recojo/delivery y Nova solo contestó con texto.
  // Se le pide UNA vez que actúe; si insiste, se deja pasar (puede ser una duda legítima, p. ej. un producto ambiguo).
  const ultimoCliente = ultimoMensajeDelCliente(p.messages);
  const clienteConfirmoCompra = pideArmarPedido(ultimoCliente) || esConfirmacionSimple(ultimoCliente);

  // 4a) Si dijo "le confirmamos la compra" sin haber llamado a crear_pedido
  if (clienteConfirmoCompra && !llamoCrearPedido(p.steps) && /le confirmamos (la compra|el pedido)|compra confirmada|pedido confirmado/i.test(t)) {
    return bloquear(
      "pedido",
      "Dijiste que confirmas la compra, pero NO llamaste a crear_pedido: ese pedido no existe aún. Si el cliente confirmó la compra, debes llamar a crear_pedido en este turno para generar el código y el total real.",
    );
  }

  if (pideArmarPedido(ultimoCliente) && !llamoCrearPedido(p.steps) && p.retryCount < 1) {
    return {
      accion: "reintento",
      guardia: "omision",
      motivo:
        "El cliente ya pidió armar el pedido y dijo si es recojo o delivery, pero no llamaste a crear_pedido. Llama ahora a crear_pedido con los productos y cantidades acordados (usa el id del catálogo en productoId) y comunica lo que devuelva. Solo si de verdad falta un dato (por ejemplo, la zona de un delivery, o cuál producto exacto), pregunta únicamente eso.",
    };
  }
  return { accion: "pasa" };
}

// ---------- el procesador de Mastra ----------

class GuardiaDeSalida implements Processor {
  readonly id = "guardia-de-salida";
  readonly name = "Guardia de salida de Nova";

  async processOutputStep({ text, toolCalls, steps, retryCount, abort, messages, requestContext }: ProcessOutputStepArgs) {
    const llamaHerramientas = !!toolCalls && toolCalls.length > 0;
    const t = norm(text ?? "");

    // Los montos se comparan contra el catálogo, las tarifas, lo que devolvieron las herramientas y lo que dijo el cliente.
    let montosInventados: number[] = [];
    const tenantId = requestContext?.get("tenantId");
    if (!llamaHerramientas && montosEnTexto(t).length > 0 && typeof tenantId === "string") {
      const [catalogo, tarifas] = await Promise.all([arm.buscarProductos({ tenantId: tenantId }), arm.obtenerTarifas({ tenantId: tenantId })]);
      const textoCliente = norm(mensajesDelCliente(messages as unknown[]).map(textoDe).join(" "));
      const permitidos = new Set<number>([
        ...catalogo.map((c) => c.precio_bs),
        ...tarifas.zonas.map((z) => z.costo_bs),
        ...numerosDeHerramientas(steps, messages),
        ...montosEnTexto(textoCliente),
        // Topes y cifras de las políticas publicadas y de las fichas («garantía extendida hasta Bs 5000») son datos del negocio.
        ...montosEnTexto(norm(String(requestContext?.get("politicasPermitidas") ?? ""))),
        ...catalogo.flatMap((c) => montosEnTexto(norm(c.descripcion))),
      ]);
      montosInventados = montosNoPermitidos(t, permitidos);
    }

    // Enlaces: solo vale el del negocio (Ubicación) o uno que el cliente mismo escribió.
    let enlacesInventados: string[] = [];
    if (!llamaHerramientas && typeof tenantId === "string" && enlacesEnTexto(text ?? "").length > 0) {
      const negocio = await arm.obtenerNegocio({ tenantId: tenantId });
      const delCliente = mensajesDelCliente(messages as unknown[]).map(textoDe).join(" ");
      enlacesInventados = enlacesNoPermitidos(text ?? "", [negocio.ubicacion?.link ?? "", ...enlacesEnTexto(delCliente)].filter(Boolean));
    }

    // Cifras de política y datos personales: solo valen los de las políticas cargadas, los datos del negocio, el catálogo,
    // lo que dijo el cliente y lo que devolvieron las herramientas (nunca lo que dijo el propio modelo).
    let cifrasInventadas: string[] = [];
    let datosInventados: string[] = [];
    const hayCifras = cifrasDePolitica(text ?? "").length > 0;
    const hayDatos = datosPersonalesEn(text ?? "").length > 0;
    if (!llamaHerramientas && typeof tenantId === "string" && (hayCifras || hayDatos)) {
      const [negocio, catalogo, tarifas] = await Promise.all([arm.obtenerNegocio({ tenantId: tenantId }), arm.buscarProductos({ tenantId: tenantId }), arm.obtenerTarifas({ tenantId: tenantId })]);
      const permitido = [
        String(requestContext?.get("politicasPermitidas") ?? ""),
        JSON.stringify({ n: negocio.negocio, h: negocio.horario_atencion, p: negocio.politicas, pagos: negocio.metodos_pago, dest: negocio.destinatarios_validos, e: negocio.entrega, u: negocio.ubicacion }),
        catalogo.map((c) => `${c.nombre} ${c.descripcion} ${Object.entries(c.atributos ?? {}).map(([k, v]) => `${k} ${v}`).join(" ")}`).join(" "),
        tarifas.zonas.map((z) => `${z.nombre} ${z.descripcion}`).join(" "),
        `${tarifas.recojo.direccion} ${tarifas.recojo.horario}`,
        mensajesDelCliente(messages as unknown[]).map(textoDe).join(" "),
        textoDeHerramientas(steps, messages),
        String(requestContext?.get("contextoPedido") ?? ""),
        String(requestContext?.get("contextoAgenda") ?? ""),
      ].join("\n");
      if (hayCifras) cifrasInventadas = cifrasNoPermitidas(text ?? "", permitido);
      if (hayDatos) datosInventados = datosNoPermitidos(text ?? "", permitido);
    }

    // Formas de pago: ninguna forma de pago mencionada afirmativamente puede salirse de los métodos configurados del negocio.
    let formasPagoInventadas: string[] = [];
    if (!llamaHerramientas && typeof tenantId === "string" && text) {
      const negocio = await arm.obtenerNegocio({ tenantId: tenantId });
      if (negocio.metodos_pago.length > 0) {
        formasPagoInventadas = formasPagoNoPermitidas(text, negocio.metodos_pago);
      }
    }

    // «Pago confirmado» es cierto solo si una persona ya lo aprobó Y el sistema se lo informó a Nova en este turno
    // (por el contexto del pedido o por la herramienta estado_pedido).
    const pagoConfirmadoPorPersona = requestContext?.get("pedidoPagadoVerificado") === true || hayPedidoPagadoEnHerramientas(steps);

    let d: Decision = decidir({ text: text ?? "", llamaHerramientas, steps: steps as unknown[], messages: messages as unknown[], retryCount, montosInventados, enlacesInventados, cifrasInventadas, datosInventados, formasPagoInventadas, pagoConfirmadoPorPersona });
    // Voltaje: si el contexto trae un producto que NO es de 220 V (importado de 110 V) y la respuesta lo menciona sin decir su voltaje, se rehace.
    if (d.accion === "pasa" && !llamaHerramientas) {
      const alertas = requestContext?.get("alertasVoltaje");
      if (Array.isArray(alertas)) {
        const omitida = (alertas as Array<{ marca: string; voltaje: string }>).find((a) => t.includes(norm(a.marca)) && !t.includes(a.voltaje.replace(/\D/g, "")));
        if (omitida) {
          d = { accion: retryCount < MAX_REINTENTOS ? "reintento" : "corta", guardia: "datos", motivo: `El producto ${omitida.marca} funciona con ${omitida.voltaje}, NO con la red de 220 V de Bolivia, y no lo dijiste. Avísale al cliente con claridad que es de ${omitida.voltaje} y que no sirve en 220 V sin transformador.` };
        }
      }
    }
    // Stock insuficiente: si el cliente preguntó por más unidades de las que hay en stock, la respuesta DEBE decir la cantidad real disponible.
    if (d.accion === "pasa" && !llamaHerramientas) {
      const alertaStock = requestContext?.get("alertaStock") as { nombre: string; pedida: number; disponible: number } | undefined;
      if (alertaStock) {
        const diceDisponible = new RegExp(`\\b${alertaStock.disponible}\\b`).test(t) || /\bsolo (?:hay|queda|quedan|tenemos)\b/.test(t);
        const afirmaSuficiente = /stock suficiente|tiene stock:\s*\d+\s*x/i.test(t);
        if (!diceDisponible || afirmaSuficiente) {
          d = {
            accion: retryCount < MAX_REINTENTOS ? "reintento" : "corta",
            guardia: "datos",
            motivo: `El cliente preguntó por ${alertaStock.pedida} unidades de ${alertaStock.nombre}, pero SOLO hay ${alertaStock.disponible} en stock. Corrige tu respuesta: di con claridad que solo tenemos ${alertaStock.disponible} unidades disponibles y que no alcanza para ${alertaStock.pedida}. No muestres códigos internos.`,
          };
        }
      }
    }
    if (d.accion === "pasa") return messages;

    console.warn(`[guardia] ${d.accion === "reintento" ? `reintento ${retryCount + 1}` : "SIN reintentos"} · ${d.guardia} · «${(text ?? "").replace(/\s+/g, " ").slice(0, 90)}»`);
    // Con reintentos disponibles, se pide al modelo que lo rehaga; si no, se corta y `textoSeguro` da un mensaje neutro.
    if (d.accion === "reintento") return abort(d.motivo, { retry: true, metadata: { guardia: d.guardia } });
    return abort(d.motivo, { metadata: { guardia: d.guardia, agotada: true } });
  }
}

export const guardiaDeSalida = new GuardiaDeSalida();

/** Texto final para el cliente: el del modelo, o un mensaje neutro si la guardia lo bloqueó. */
export function textoSeguro(r: { text?: string; tripwire?: unknown }): string {
  if (r.tripwire) return MENSAJE_SEGURO;
  return r.text?.trim() ? r.text : MENSAJE_SEGURO;
}
