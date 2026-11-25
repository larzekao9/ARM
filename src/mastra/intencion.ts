/** Intención de compra del cliente. La usan la recuperación de catálogo y la guardia de salida. */

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** El cliente pide ejecutar el pedido ahora ("armen el pedido", "confirmo", "procedan")... */
const RE_ORDEN_DE_ARMAR =
  /\b(armen|arme|armar|haga|hagan|cree|creen|crear|generen|genere|registre|registren|ordene|ordenen|procedan|proceda)\b[^.\n]{0,30}\b(pedido|orden|compra)\b|\b(confirmo|confirmamos|adelante|procedan|si,? armen|si,? confirmo)\b/;
/** ...y ya dijo cómo lo quiere recibir. */
const RE_TIPO_DE_ENTREGA = /\b(recojo|recoger|recogerlo|retiro|retirar|retirarlo|delivery|domicilio|envio|zona)\b/;

export function pideArmarPedido(texto: string): boolean {
  const t = norm(texto);
  return RE_ORDEN_DE_ARMAR.test(t) && RE_TIPO_DE_ENTREGA.test(t);
}
