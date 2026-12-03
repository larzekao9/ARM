import { sinTildes } from "@nova/comun/busqueda";
import { buscarZona } from "@nova/comun/zonas";
import type { Producto } from "@nova/contrato";
import { arm } from "../arm-cliente";
import { cantidadDe, resolverProducto, type Carrito } from "./carrito";
import { pideArmarPedido } from "./intencion";

/**
 * COTIZACIÓN POR CÓDIGO (Punto 3). Cuando el cliente pregunta «¿cuánto me saldría X con delivery a Y?», el subtotal, el envío y el total
 * los calcula el ARM (`arm.cotizarCarrito`); Nova solo los comunica. Si el envío queda «por cotizar» NO se inventa ningún envío:
 * se avisa que una persona lo cotizará. Ningún total sale de cuentas del agente ni del modelo.
 */

const RE_PREGUNTA_TOTAL = /\b(cuanto (me )?(saldria|sale|salen|costaria|seria|quedaria|queda|pagaria|cuesta)|cuanto es (el )?total|total (con|a pagar|seria)|cuanto en total|precio (total|final))\b/;
const RE_DELIVERY = /\b(delivery|domicilio|envio|enviar|mandar|a mi casa|llevar)\b/;
const RE_RECOJO = /\b(recojo|recoger|retiro|retirar|paso a buscar|en tienda)\b/;

const bs = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export function pareceCotizacion(texto: string): boolean {
  const t = sinTildes(texto);
  return RE_PREGUNTA_TOTAL.test(t) && (RE_DELIVERY.test(t) || RE_RECOJO.test(t) || /\bcon\b|\by\b/.test(t));
}

export type CotizacionPorCodigo = { texto: string; montos: number[] };

/** Quita el tramo de entrega/zona para que nombres de barrios no interfieran al identificar el producto. */
function limpiarTramoEntrega(texto: string): string {
  return sinTildes(texto)
    .replace(/\b(?:con|por|para|en)\s+(?:delivery|envio|domicilio|recojo\s+en\s+tienda|recojo)\b.*$/i, " ")
    .replace(/\bsi\s+(?:lo|la|los|las)\s+(?:recojo|retiro|pido|llevo)\b.*$/i, " ")
    .replace(/\bcuanto\s+(?:me\s+)?(?:saldria|sale|salen|costaria|seria|quedaria|queda|pagaria|cuesta)\b/g, " ");
}

function resolverDisponible(catalogo: Producto[], fragmento: string, sinonimos: Record<string, string[]>): Producto | null {
  const r = resolverProducto(catalogo, fragmento, sinonimos);
  if (r.elegido) return r.elegido;
  // Si empató únicamente contra una variante agotada (stock 0), se elige la disponible si es única entre las con stock.
  if (r.opciones.length > 1) {
    const conStock = r.opciones.filter((p) => p.stock > 0);
    if (conStock.length === 1) return conStock[0];
  }
  const rDisp = resolverProducto(catalogo.filter((p) => p.stock > 0), fragmento, sinonimos);
  return rDisp.elegido;
}

/** Productos y cantidades de los que habla la pregunta: el carrito del cliente o, si no hay, lo que nombra el propio mensaje (o el turno previo). */
function lineasDeLaPregunta(
  catalogo: Producto[],
  texto: string,
  carrito: Carrito | undefined,
  sinonimos: Record<string, string[]>,
  textoReciente?: string,
): { productoId: string; nombre: string; cantidad: number }[] | null {
  if (carrito && carrito.ambiguos.length === 0 && carrito.lineas.length > 0) return carrito.lineas;
  const limpio = limpiarTramoEntrega(texto);
  const { cantidad, resto } = cantidadDe(limpio);
  const elegido =
    resolverDisponible(catalogo, resto, sinonimos) ??
    (textoReciente ? resolverDisponible(catalogo, limpiarTramoEntrega(textoReciente), sinonimos) : null);
  if (!elegido) return null;
  return [{ productoId: elegido.id, nombre: elegido.nombre, cantidad: cantidad ?? 1 }];
}

/** Devuelve la respuesta ya redactada con los montos del ARM, o null si el mensaje no es una cotización que se pueda calcular sola. */
export async function cotizarPorCodigo(p: {
  tenantId: string;
  texto: string;
  carrito?: Carrito;
  textoReciente?: string;
}): Promise<CotizacionPorCodigo | null> {
  if (!pareceCotizacion(p.texto) || pideArmarPedido(p.texto)) return null;
  const t = sinTildes(p.texto);
  const [catalogo, negocio, tarifas] = await Promise.all([
    arm.buscarProductos({ tenantId: p.tenantId }),
    arm.obtenerNegocio({ tenantId: p.tenantId }),
    arm.obtenerTarifas({ tenantId: p.tenantId }),
  ]);
  const lineas = lineasDeLaPregunta(catalogo, p.texto, p.carrito, negocio.sinonimos ?? {}, p.textoReciente);
  if (!lineas) return null;

  const zona = buscarZona(tarifas.zonas, p.texto);
  const pideDelivery = RE_DELIVERY.test(t) || !!zona;
  const entrega = pideDelivery && !RE_RECOJO.test(t) ? "delivery" : RE_RECOJO.test(t) ? "recojo" : null;
  if (!entrega) return null;
  if (entrega === "delivery" && negocio.entrega?.delivery === false) return null; // solo recojo: lo explica el flujo normal
  const c = await arm.cotizarCarrito(
    { tenantId: p.tenantId },
    { items: lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })), entrega },
  );
  if (!c.ok) return null; // sin stock, zona inválida...: lo explica el flujo normal con los datos reales
  const detalle = lineas.map((l) => `${l.cantidad} × ${l.nombre}`).join(", ");
  if (c.envioPorCotizar) {
    return {
      texto: `${detalle}: total de productos Bs ${bs(c.subtotal_bs)}. El delivery lo hace una empresa externa y se cotiza aparte: una persona del equipo lo cotizará después de que pague su pedido, por eso todavía no puedo darle el precio del envío. Si desea avanzar, le armo el pedido: usted paga los productos y, ya confirmado el pago, me pasa su ubicación y teléfono para cotizar el envío.`,
      montos: [c.subtotal_bs],
    };
  }
  const envioTxt = entrega === "delivery" ? `envío${c.zona ? ` a ${c.zona}` : ""} Bs ${bs(c.envio_bs)}` : "recojo en tienda sin costo de envío";
  return {
    texto: `${detalle}: subtotal Bs ${bs(c.subtotal_bs)}, ${envioTxt}. Total: Bs ${bs(c.total_bs)}. ¿Desea que le arme el pedido?`,
    montos: [c.subtotal_bs, c.envio_bs, c.total_bs],
  };
}
