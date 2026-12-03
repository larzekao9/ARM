/**
 * Marca que Nova escribe en un mensaje de pago por QR. El canal la reemplaza por la IMAGEN del QR del negocio
 * (chat web: <img>; WhatsApp: archivo adjunto). Si el canal no sabe mostrarla, se quita sin dejar rastro.
 */
export const MARCA_QR = "[[QR_PAGO]]";
export const sinMarcaQr = (texto: string) => texto.split(MARCA_QR).join("").replace(/\n{3,}/g, "\n\n").trim();
