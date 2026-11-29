import { cargarNegocio } from "./negocio";

/**
 * ATAJOS (RF-07, caché): preguntas que se repiten todo el día y cuya respuesta es un dato fijo del negocio (horario, ubicación,
 * formas de pago, un saludo). Las responde el CÓDIGO desde la configuración VIVA del negocio: no gastan modelo, son instantáneas y
 * no pueden quedar desactualizadas (no se guarda ninguna copia: si el dueño cambia el horario, la próxima respuesta ya es la nueva).
 * Nunca se atajan precios, stock, pedidos, políticas ni nada que dependa de la conversación.
 */

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export type ClaveAtajo = "saludo" | "horario" | "ubicacion" | "pagos";

const RE: Record<ClaveAtajo, RegExp> = {
  saludo: /^\W*(hola+|holi+|buenas?( tardes| noches| dias)?|buen dia|buenos dias|hey|ola)\W*$/,
  horario: /\b(hora[r]+ios?|a que hora (abren|cierran|atienden|abre|cierra)|hasta que hora|que dias (abren|atienden)|estan abiertos|abren (los )?(hoy|manana|sabados?|domingos?)|atienden (los )?(hoy|manana|sabados?|domingos?)|dias de atencion)\b/,
  ubicacion: /\b(ubi[c]+a[c]+i[oó]n|ubica[dc]os?|donde (estan|queda|quedan|se ubican|los encuentro)|direc+i[oó]n|como llego|como (puedo )?llegar)\b/,
  pagos: /\b(formas? de pago|medios? de pago|metodos? de pago|como (puedo )?pagar|como se paga|aceptan (qr|transferencia|tarjeta|efectivo|yape|plin)|puedo pagar con (tarjeta|efectivo|qr|transferencia))\b/,
};

/** Solo mensajes cortos con UNA sola intención (si mezcla cosas, lo atiende Nova). */
export function detectarAtajo(texto: string): ClaveAtajo | null {
  const t = norm(texto).trim();
  if (!t || t.split(/\s+/).length > 9) return null;
  const claves = (Object.keys(RE) as ClaveAtajo[]).filter((k) => RE[k].test(t));
  return claves.length === 1 ? claves[0] : null;
}

/** La respuesta del atajo, o null si el negocio no tiene ese dato (entonces responde Nova y no se inventa nada). */
export async function responderAtajo(tenantId: string, texto: string): Promise<{ clave: ClaveAtajo; texto: string } | null> {
  const clave = detectarAtajo(texto);
  if (!clave) return null;
  const n = await cargarNegocio(tenantId);

  if (clave === "saludo") {
    const propio = n.agente.estilo?.saludo?.trim();
    if (propio) return { clave, texto: propio };
    return { clave, texto: `Hola, soy ${n.agente.nombre}, la asistente virtual de ${n.negocio.nombre}. ¿En qué puedo ayudarle? Puede preguntarme por productos, precios, su pedido o cómo pagar.` };
  }
  if (clave === "horario") {
    const h = n.horario_atencion.texto?.trim();
    return h ? { clave, texto: `Las personas de nuestro equipo atienden: ${h}. Yo puedo ayudarle con sus consultas y pedidos a cualquier hora.` } : null;
  }
  if (clave === "ubicacion") {
    const u = n.ubicacion;
    const partes = [u?.direccion?.trim(), u?.link ? `Mapa: ${u.link}` : ""].filter(Boolean);
    return partes.length ? { clave, texto: `Nos encontramos en ${partes.join(". ")}.` } : null;
  }
  const formas = n.metodos_pago.map((m) => m.nombre).filter(Boolean);
  if (formas.length === 0) return null;
  return { clave, texto: `Por ahora recibimos pagos solo por: ${formas.join(" y ")}. Los datos para pagar se los envío cuando tenga su pedido armado.` };
}
