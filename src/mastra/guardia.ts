import type { ProcessOutputStepArgs, Processor } from "@mastra/core/processors";
import { leerCatalogo, leerTarifas } from "./datos";
import { cargarNegocio } from "./negocio";
import { pideArmarPedido } from "./intencion";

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

/** Afirmaciones de que el pago ya está confirmado/recibido. */
const RE_PAGO_CONFIRMADO =
  /ya (?:esta|queda|quedo) (?:pagado|confirmado)|pago (?:recibido|confirmado|acreditado|aprobado|registrado como pagado)|hemos recibido su pago|recibimos su pago|gracias por su pago|su pago (?:fue|ha sido|esta) (?:recibido|confirmado|acreditado|aprobado)|(?:he|hemos) (?:confirmado|aprobado) (?:su|el) pago/;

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

// ---------- la decisión (función pura) ----------

export type Decision =
  | { accion: "pasa" }
  | { accion: "reintento" | "corta"; guardia: "pago" | "pedido" | "montos" | "enlaces" | "omision"; motivo: string };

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
}): Decision {
  const t = norm(p.text);
  if (p.llamaHerramientas || !t) return { accion: "pasa" };

  const bloquear = (guardia: "pago" | "pedido" | "montos" | "enlaces", motivo: string): Decision => ({
    accion: p.retryCount < MAX_REINTENTOS ? "reintento" : "corta",
    guardia,
    motivo,
  });

  // 1) Pago confirmado
  if (RE_PAGO_CONFIRMADO.test(t)) {
    return bloquear(
      "pago",
      "Dijiste que el pago está confirmado o recibido. Nova NUNCA confirma pagos: solo una persona del equipo valida el comprobante. Corrige: explica que el comprobante queda por validar.",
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

  // 4) Omisión (no es mentira): pidió armar el pedido con recojo/delivery y Nova solo contestó con texto.
  // Se le pide UNA vez que actúe; si insiste, se deja pasar (puede ser una duda legítima, p. ej. un producto ambiguo).
  if (pideArmarPedido(ultimoMensajeDelCliente(p.messages)) && !llamoCrearPedido(p.steps) && p.retryCount < 1) {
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
      const [catalogo, tarifas] = await Promise.all([leerCatalogo(tenantId), leerTarifas(tenantId)]);
      const textoCliente = norm(mensajesDelCliente(messages as unknown[]).map(textoDe).join(" "));
      const permitidos = new Set<number>([
        ...catalogo.map((c) => c.precio_bs),
        ...tarifas.zonas.map((z) => z.costo_bs),
        ...numerosDeHerramientas(steps, messages),
        ...montosEnTexto(textoCliente),
      ]);
      montosInventados = montosNoPermitidos(t, permitidos);
    }

    // Enlaces: solo vale el del negocio (Ubicación) o uno que el cliente mismo escribió.
    let enlacesInventados: string[] = [];
    if (!llamaHerramientas && typeof tenantId === "string" && enlacesEnTexto(text ?? "").length > 0) {
      const negocio = await cargarNegocio(tenantId);
      const delCliente = mensajesDelCliente(messages as unknown[]).map(textoDe).join(" ");
      enlacesInventados = enlacesNoPermitidos(text ?? "", [negocio.ubicacion?.link ?? "", ...enlacesEnTexto(delCliente)].filter(Boolean));
    }

    const d = decidir({ text: text ?? "", llamaHerramientas, steps: steps as unknown[], messages: messages as unknown[], retryCount, montosInventados, enlacesInventados });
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
