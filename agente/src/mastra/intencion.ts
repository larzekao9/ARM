/** Intención de compra del cliente. La usan la recuperación de catálogo y la guardia de salida. */

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** El cliente pide ejecutar el pedido ahora ("armen el pedido", "confirmo", "mándamela", "me lo llevo", etc.). */
const RE_ORDEN_DE_ARMAR =
  /\b(armen|arme|armar|haga|hagan|cree|creen|crear|generen|genere|registre|registren|ordene|ordenen|procedan|proceda|comprar|comprarlo|comprarla|compro)\b[^.\n]{0,30}\b(pedido|orden|compra)\b|\b(confirmo|confirmamos|adelante|procedan|si,? armen|si,? confirmo|mandamela|mandamelo|mandame(?!\s+(?:el|la|los|las|un|una|su|sus|mas)?\s*(?:catalogo|lista|informacion|info|precios?|fotos?|cotizacion|proforma|ubicacion|direccion|numero|datos|opciones))|enviamela|enviamelo|enviame(?!\s+(?:el|la|los|las|un|una|su|sus|mas)?\s*(?:catalogo|lista|informacion|info|precios?|fotos?|cotizacion|proforma|ubicacion|direccion|numero|datos|opciones))|me la llevo|me lo llevo|la compro|lo compro|quiero comprarlo|quiero comprarla|quiero comprar|quiero ese|quiero esa|esa quiero|ese quiero|ya mandame(?!\s+(?:el|la|los|las|un|una|su|sus|mas)?\s*(?:catalogo|lista|informacion|info|precios?|fotos?|cotizacion|proforma|ubicacion|direccion|numero|datos|opciones))|mandeme(?!\s+(?:el|la|los|las|un|una|su|sus|mas)?\s*(?:catalogo|lista|informacion|info|precios?|fotos?|cotizacion|proforma|ubicacion|direccion|numero|datos|opciones)))\b/;

/** ...y ya dijo cómo lo quiere recibir (o la frase implica delivery/envío). */
const RE_TIPO_DE_ENTREGA =
  /\b(recojo|recoger|recogerlo|retiro|retirar|retirarlo|delivery|domicilio|envio|zona|mandamela|mandamelo|mandame(?!\s+(?:el|la|los|las|un|una|su|sus|mas)?\s*(?:catalogo|lista|informacion|info|precios?|fotos?|cotizacion|proforma|ubicacion|direccion|numero|datos|opciones))|enviamela|enviamelo|enviame(?!\s+(?:el|la|los|las|un|una|su|sus|mas)?\s*(?:catalogo|lista|informacion|info|precios?|fotos?|cotizacion|proforma|ubicacion|direccion|numero|datos|opciones)))\b/;

/**
 * ¿El cliente ya dijo CÓMO quiere recibir lo que compra (recojo en tienda o delivery)? Se mira lo que escribió el CLIENTE
 * (no lo que dijo Nova). Sin esto, el código no deja crear el pedido: Nova debe preguntarlo, nunca suponerlo.
 */
const RE_ENTREGA_DICHA = /\b(a mi casa|a mi domicilio|a domicilio|paso a buscar|paso por (la )?tienda|lo busco|la busco|lo paso a recoger|la paso a recoger)\b/;
export function entregaDicha(textosDelCliente: string[]): boolean {
  const t = norm(textosDelCliente.join(" . "));
  return RE_TIPO_DE_ENTREGA.test(t) || RE_ENTREGA_DICHA.test(t);
}

export function pideArmarPedido(texto: string): boolean {
  const t = norm(texto);
  return RE_ORDEN_DE_ARMAR.test(t) && RE_TIPO_DE_ENTREGA.test(t);
}

/** «No, mejor delivery» / «cambio a recojo»: el cliente cambia la forma de recibir un pedido que aún no pagó (se rehace el pedido con la nueva entrega). */
export function pideCambiarEntrega(texto: string): boolean {
  const t = norm(texto);
  return /\b(mejor|cambi\w+|prefiero|ahora|en vez|en lugar)\b/.test(t) && /\b(delivery|domicilio|a mi casa|recojo|recoger\w*|retiro|retirar\w*|paso a buscar)\b/.test(t);
}

/** Respuestas afirmativas simples ("sí", "dale", "ok", "adelante") que confirman una pregunta de compra anterior. */
export function esConfirmacionSimple(texto: string): boolean {
  const t = norm(texto).trim();
  return /^(si|sí|ok|dale|claro|de acuerdo|perfecto|adelante|ya|por favor|confirmo|si por favor|ya mandame|ya mandamela|ya enviamela)$/i.test(t);
}
