import { MARCA_QR } from "@nova/comun/qr";
import { pareceConsultaDeEstado } from "@nova/comun/intenciones";
import { sinTildes } from "@nova/comun/busqueda";
import type { EstadoDePedido } from "@nova/contrato";
import { arm } from "../arm-cliente";

/**
 * FLUJO DEL DELIVERY (empresa externa; se cotiza SIEMPRE y DESPUÉS de que el cliente paga el pedido). Lo conduce el CÓDIGO, no el modelo:
 *  1. Pedido pagado (lo aprueba una persona) → se piden ubicación o dirección con calle y número, teléfono y una nota. El ARM lee el texto del cliente.
 *  2. Con los datos completos, una persona del equipo cotiza con la empresa; mientras tanto Nova solo dice que espere (nunca da un precio de envío).
 *  3. Cotizado → Nova dice el precio y pregunta: ¿paga el cliente directo a la empresa, o la tienda (y se le cobra aparte)?
 *  4. Con «tienda», el cliente paga el envío con otro comprobante que valida una persona. Al final, una persona pide el delivery.
 * Todo monto sale de la cotización del ARM. Nova no tiene herramienta para cotizar, aceptar por el cliente ni cobrar.
 */

export type ResultadoFlujoDelivery = { respuesta: string; detalleTraza: string };

const bs = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** «yo pago directo a la empresa» / «ustedes paguen el envío». Si dice las dos cosas o ninguna, no se decide por él. */
export function interpretarEleccionEnvio(texto: string): "directo" | "tienda" | null {
  const t = sinTildes(texto);
  const tienda = /\b(ustedes|la tienda|el negocio|opcion 2|paguen|pague la tienda|sumen\w*|sumalo|sumelo|incluy\w+|agreguen\w*|cobren\w*|cobremelo|cobramelo)\b/.test(t);
  const directo = /\b(yo (lo )?(pago|pagare|pagar|pagaria)|pago yo|lo pago yo|pagare yo|directo|directamente|al (delivery|motorizado|repartidor|conductor|transportista|chofer)|a la empresa|por mi cuenta|opcion 1)\b/.test(t);
  if (tienda === directo) return null;
  return tienda ? "tienda" : "directo";
}

/** Mensajes cortos que no traen datos ni elección («hola», «ya pagué», «ok», «cómo va mi pedido»): ahí Nova retoma el paso del delivery que toca. */
function esMensajeDeRetomar(texto: string): boolean {
  const t = sinTildes(texto).trim();
  if (pareceConsultaDeEstado(texto)) return true;
  return t.length <= 40 && /^(hola|buen[oa]s?|ey|oye|ya|listo|ok|okey|dale|si|sip|claro|gracias|pagado|ya pague|ya transferi)\b/.test(t);
}

export async function gestionarDelivery(p: { tenantId: string; resourceId: string; threadId?: string | null; texto: string }): Promise<ResultadoFlujoDelivery | null> {
  const ctx = { tenantId: p.tenantId };
  const pedidos = await arm.estadoPedido(ctx, { resourceId: p.resourceId });
  const ped = pedidos.find((x: EstadoDePedido) => x.delivery && x.estado === "pagado");
  const d = ped?.delivery;
  if (!ped || !d) return null;
  const retomar = esMensajeDeRetomar(p.texto);

  switch (d.estado) {
    case "pendiente_datos":
    case "pendiente": {
      const r = await arm.registrarDatosDelivery(ctx, { resourceId: p.resourceId, texto: p.texto, pedidoCodigo: ped.codigo });
      if (r.ok) {
        const recibido = r.recibido.join(", ");
        if (r.faltan.length > 0) {
          return {
            respuesta: `Gracias, anoté su ${recibido}. Para cotizar su delivery del pedido ${ped.codigo} todavía me falta: ${r.faltan.join(" y ")}.`,
            detalleTraza: `Delivery ${ped.codigo}: datos parciales (${recibido}); faltan ${r.faltan.join(", ")}.`,
          };
        }
        return {
          respuesta: `Gracias, ya tengo los datos de su delivery del pedido ${ped.codigo} (${recibido}). Una persona del equipo cotizará el envío con la empresa de delivery y le confirmo el precio apenas lo tenga. Por favor espere un momento.`,
          detalleTraza: `Delivery ${ped.codigo}: datos completos (${recibido}); queda para cotizar por una persona.`,
        };
      }
      if (!retomar) return null;
      if (d.estado === "pendiente") {
        return {
          respuesta: `Su pedido ${ped.codigo} ya está pagado y una persona del equipo está cotizando su envío con la empresa de delivery. Le confirmo el precio apenas lo tenga; por favor espere.`,
          detalleTraza: `Delivery ${ped.codigo}: esperando cotización de una persona.`,
        };
      }
      return {
        respuesta: `Su pago del pedido ${ped.codigo} ya fue confirmado por una persona del equipo. Para coordinar el delivery necesito: su ubicación (enlace del mapa de WhatsApp o Google Maps) o su dirección con calle y número, y su teléfono de contacto. Si quiere, agregue una nota o referencia.`,
        detalleTraza: `Delivery ${ped.codigo}: se piden ubicación/dirección y teléfono (faltan: ${d.faltan.join(", ")}).`,
      };
    }

    case "cotizada": {
      const monto = d.costoEnvioBs ?? 0;
      const empresa = d.transportista ? ` con ${d.transportista}` : "";
      const eleccion = interpretarEleccionEnvio(p.texto);
      if (eleccion) {
        const r = await arm.elegirPagoEnvio(ctx, { resourceId: p.resourceId, modalidad: eleccion, pedidoCodigo: ped.codigo });
        if (!r.ok) return null;
        if (eleccion === "directo") {
          return {
            respuesta: `Perfecto: usted pagará el envío (Bs ${bs(r.montoBs)}) directamente a la empresa de delivery. Una persona del equipo pedirá el delivery de su pedido ${ped.codigo} y le avisará cualquier novedad.`,
            detalleTraza: `Delivery ${ped.codigo}: el cliente paga el envío directo (Bs ${monto}); el dueño debe pedir el delivery.`,
          };
        }
        const negocio = await arm.obtenerNegocio(ctx);
        const pagos = negocio.metodos_pago.map((m) => `${m.nombre}${m.detalle ? ` (${m.detalle})` : ""}`).join(" o ");
        return {
          respuesta: `Perfecto: la tienda se encarga del delivery. Se le cobra el envío aparte: Bs ${bs(r.montoBs)}.${pagos ? ` Para pagar: ${pagos}.` : ""}${negocio.qr_pago && negocio.metodos_pago.some((m) => m.tipo === "qr") ? `\n${MARCA_QR}\n` : " "}Envíe aquí la captura del comprobante del envío; una persona lo validará y luego pedirá el delivery de su pedido ${ped.codigo}.`,
          detalleTraza: `Delivery ${ped.codigo}: paga la tienda; el cliente debe pagar Bs ${monto} y enviar el comprobante del envío.`,
        };
      }
      if (!retomar && !/\b(envio|delivery|pagar|pago)\b/.test(sinTildes(p.texto))) return null;
      return {
        respuesta: `El envío de su pedido ${ped.codigo} cuesta Bs ${bs(monto)}${empresa}. ¿Cómo prefiere pagarlo?\n1) Usted lo paga directo a la empresa de delivery.\n2) La tienda lo paga y se le cobra Bs ${bs(monto)} aparte (con otro comprobante).`,
        detalleTraza: `Delivery ${ped.codigo}: cotizado en Bs ${monto}; se pregunta quién paga el envío.`,
      };
    }

    case "por_pagar": {
      if (!retomar) return null;
      return {
        respuesta: `Para el delivery de su pedido ${ped.codigo} falta el pago del envío: Bs ${bs(d.costoEnvioBs ?? 0)}. Envíe aquí la captura del comprobante del envío y una persona lo validará.`,
        detalleTraza: `Delivery ${ped.codigo}: falta el comprobante del envío.`,
      };
    }

    default:
      return null; // por_validar, aceptada, pedida: lo comunica el estado del pedido
  }
}
