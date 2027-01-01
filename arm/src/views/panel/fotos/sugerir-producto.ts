/**
 * Sugiere un producto a partir del nombre de archivo de una foto.
 * Orden:
 * 1. Código exacto (sin extensión, mayúsculas).
 * 2. Código seguido de espacio, `(n)` o `_n`, solo si apunta a un único producto.
 * Si no coincide o es ambiguo, devuelve null.
 */
export function sugerirProducto(
  nombreArchivo: string,
  productos: ReadonlyArray<{ id: string }>,
): string | null {
  const sinRuta = nombreArchivo.split(/[\\/]/).pop() ?? "";
  const base = sinRuta.replace(/\.[^.]+$/, "").trim().toUpperCase();
  if (!base) return null;

  // 1. Coincidencia exacta
  for (const p of productos) {
    if (p.id.toUpperCase() === base) return p.id;
  }

  // 2. Código seguido de espacio, (n) o _n
  const coincidencias: string[] = [];
  for (const p of productos) {
    const cod = p.id.toUpperCase();
    if (!base.startsWith(cod) || base.length <= cod.length) continue;
    const resto = base.slice(cod.length);
    if (
      resto.startsWith(" ") ||
      /^\(\d+\)$/.test(resto) ||
      /^_\d+$/.test(resto)
    ) {
      coincidencias.push(p.id);
    }
  }

  return coincidencias.length === 1 ? coincidencias[0] : null;
}
