/** Hook de arranque de Next.js: avisa si `ARM_URL_PUBLICA` falta o es inválida en producción (no bloquea el arranque). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { verificarUrlPublicaAlArrancar } = await import("@/models/catalogo");
    verificarUrlPublicaAlArrancar();
  }
}
