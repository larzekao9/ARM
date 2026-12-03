/**
 * Teléfono del cliente que entra por el chat. Se guarda solo con dígitos y código de país (como llegará de WhatsApp):
 * un celular boliviano de 8 dígitos (empieza con 6 o 7) se completa con 591. Devuelve null si no parece un teléfono.
 */
export function normalizarTelefono(texto: unknown): string | null {
  if (typeof texto !== "string") return null;
  let d = texto.replace(/[\s().-]/g, "");
  if (!/^\+?\d+$/.test(d)) return null;
  d = d.replace(/^\+/, "").replace(/^00/, "");
  if (/^[67]\d{7}$/.test(d)) d = `591${d}`;
  return /^\d{10,15}$/.test(d) ? d : null;
}

/** Nombre del cliente: sin enlaces, sin símbolos raros, hasta 80 caracteres. */
export function limpiarNombre(texto: unknown): string | null {
  if (typeof texto !== "string") return null;
  const n = texto.replace(/[\u0000-\u001f\u007f<>`{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return n.length >= 2 && !/https?:|www\.|@/i.test(n) ? n : null;
}
