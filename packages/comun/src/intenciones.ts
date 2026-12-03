/**
 * Detectores de intención por texto (funciones puras): Nova los usa para encaminar el mensaje y el ARM para armar contexto.
 * Viven aquí, en el código compartido, para que ninguno de los dos importe módulos del otro.
 */

const sinTildes = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** ¿El cliente pregunta por una política del negocio (garantía, devoluciones, plazos...)? */
const RE_POLITICA = /\b(garanti\w*|devol\w*|cambio\w*|cambiar|reembols\w*|politica\w*|condicion\w*|plazo\w*|factura\w*|credito|fiado|cuotas?|anticipo|reserva\w*|apartar|demora\w*|tarda\w*|cuanto tiempo|aceptan|aceptas|formas? de pago|medios? de pago|cobertura|requisitos?|metodos? de pago)\b/;

export function pareceConsultaDePolitica(texto: string): boolean {
  return RE_POLITICA.test(sinTildes(texto));
}

/** Señales de que el cliente YA tiene un problema (no es una duda previa a comprar): eso lo atiende una persona. */
const RE_PROBLEMA = /\b(no funciona|no sirve|defectuos\w*|da[nñ]ad\w*|roto|rota|mal estado|llego mal|compre|compr[eé]|me vendieron|mi pedido|mi compra|reclamo|queja|estafa\w*|llego roto|exijo|quiero devolver|quiero mi dinero|devuelvanme)\b/;

export const tieneProblemaDeclarado = (texto: string) => RE_PROBLEMA.test(sinTildes(texto));

/** ¿El cliente pregunta por el estado de su pedido o su pago? */
const RE_ESTADO = /\b(mi pedido|mis pedidos|mi compra|mis compras|estado (?:de|del) (?:mi )?pedido|como va|ya llego|cuando (?:llega|esta|estara|puedo recoger)|seguimiento|p-\d{3,}|ya (?:esta )?pagad\w*|ya (?:se |me )?confirm\w*|ya esta listo|confirmaron mi pago|mi comprobante|mi pago|mi orden|que paso con)\b/;

export const pareceConsultaDeEstado = (texto: string) => RE_ESTADO.test(sinTildes(texto));
