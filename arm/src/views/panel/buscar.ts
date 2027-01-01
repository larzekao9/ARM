/** Normaliza texto para búsquedas en el panel: sin tildes y en minúsculas. */
export function normalizarBusqueda(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Comprueba si todas las palabras de `consulta` aparecen en `texto`, sin importar tildes ni mayúsculas. */
export function coincideBusqueda(consulta: string, texto: string): boolean {
  const palabras = normalizarBusqueda(consulta).split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return true;
  const destino = normalizarBusqueda(texto);
  return palabras.every((w) => destino.includes(w));
}
