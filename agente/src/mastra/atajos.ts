import { MARCA_QR } from "@nova/comun/qr";
import { arm } from "../arm-cliente";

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
  pagos: /\b(formas? de pago|medios? de pago|metodos? de pago|como (puedo |se )?pagar|como se paga|donde pago|datos para pagar|a que cuenta|aceptan (qr|transferencia|tarjetas?|efectivo|yape|plin|cuotas?|cripto\w*|bitcoin|usdt|paypal|deposito|credito|debito)|puedo pagar (con |en )?(tarjetas?|efectivo|qr|transferencia|cuotas?|cripto\w*|bitcoin|usdt|paypal|deposito|plazos|contra\s*entrega|al (recibir|retirar|recoger|entregar))|pagar (en cuotas?|a plazos|contra\s*entrega|al (recibir|retirar|recoger|entregar)|con cripto\w*|con tarjetas?|en efectivo)|hacen (cuotas?|financiamiento|credito)|tienen (cuotas?|financiamiento))\b/,
};

/** Palabras que indican que el mensaje mezcla una compra o pedido (entonces no se ataja solo como consulta de pagos). */
const RE_MEZCLA_PEDIDO = /\b(quiero comprar|quiero \d+|armen|armar|recojo|delivery|enviame|mandame|cuanto cuesta|precio de)\b/;

/** Solo mensajes cortos con UNA sola intención (si mezcla cosas, lo atiende Nova). */
export function detectarAtajo(texto: string): ClaveAtajo | null {
  const t = norm(texto).trim();
  if (!t) return null;
  const palabras = t.split(/\s+/).length;
  if (palabras > 14) return null;
  const claves = (Object.keys(RE) as ClaveAtajo[]).filter((k) => RE[k].test(t));
  if (claves.length !== 1) return null;
  const clave = claves[0];
  if (clave !== "pagos" && palabras > 9) return null;
  if (clave === "pagos" && RE_MEZCLA_PEDIDO.test(t)) return null;
  return clave;
}

/** La respuesta del atajo, o null si el negocio no tiene ese dato (entonces responde Nova y no se inventa nada). */
export async function responderAtajo(tenantId: string, texto: string, resourceId?: string): Promise<{ clave: ClaveAtajo; texto: string } | null> {
  const clave = detectarAtajo(texto);
  if (!clave) return null;
  const n = await arm.obtenerNegocio({ tenantId: tenantId });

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

  // B2 (H-14): si el cliente ya tiene un pedido abierto, damos el código, total y datos reales de pago por plantilla.
  if (resourceId) {
    const pedidos = await arm.estadoPedido({ tenantId }, { resourceId });
    const abierto = pedidos.find((p) => p.estado === "pendiente_pago" || p.estado === "por_validar" || p.estado === "rechazado");
    if (abierto) {
      if (abierto.estado === "por_validar") {
        return {
          clave,
          texto: `Su pedido ${abierto.codigo} (total Bs ${abierto.total_bs}) ya tiene un comprobante recibido y está en revisión por una persona del equipo. Le avisaremos en cuanto el pago quede validado.`,
        };
      }
      const detalles = n.metodos_pago.map((m) => `• ${m.nombre}: ${m.detalle}`).join("\n");
      const avisoRechazo = abierto.estado === "rechazado" ? `El comprobante anterior fue rechazado (${abierto.situacion}). ` : "";
      return {
        clave,
        texto: `${avisoRechazo}Para su pedido ${abierto.codigo} (total Bs ${abierto.total_bs}), recibimos pagos solo por:\n${detalles}${n.qr_pago && n.metodos_pago.some((m) => m.tipo === "qr") ? `\n${MARCA_QR}` : ""}\n\nUna vez que realice el pago, envíe la captura del comprobante aquí para que una persona del equipo lo valide.`,
      };
    }
  }

  return { clave, texto: `Por ahora recibimos pagos solo por: ${formas.join(" y ")}. Los datos para pagar se los envío cuando tenga su pedido armado.` };
}
