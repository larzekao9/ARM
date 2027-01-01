/**
 * Extracción pura de nombre y dirección desde texto escrito por el cliente (sin acceso a base de datos).
 */

export type DatosCliente = { nombre?: string; direccion?: string };

const limpiar = (t: string, max: number) => t.replace(/[\u0000-\u001f\u007f<>`{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const PALABRAS_NO_NOMBRE = new Set(["cliente", "de", "del", "la", "el", "un", "una", "nuevo", "nueva", "yo", "para", "quien", "usted", "por", "su", "mi"]);
const RE_NOMBRE = /\b(?:me llamo|mi nombre es|mi nombre completo es|a nombre de|soy)\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,20}(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,20}){0,2})/i;
const CORTES_NOMBRE = /^(y|e|que|quiero|necesito|vivo|estoy|mi|mis|para|pero|con|en|por|ya|como|busco|queria|queremos)$/i;

/** Dirección: tras «mi dirección es», «vivo en», «dirección:» o con una palabra de calle (calle, avenida, barrio…). */
const RE_DIRECCION = [
  /\b(?:mi\s+)?direcci[oó]n(?:\s+(?:es|seria|sería|de entrega))?\s*[:\-]?\s*(.{6,160})/i,
  /\bvivo\s+en\s+(.{6,160})/i,
  /\b((?:calle|avenida|av\.?|barrio|urbanizaci[oó]n|urb\.?|condominio|edificio)\s+.{3,150})/i,
];

export function extraerDatosDelCliente(texto: string): DatosCliente {
  const t = texto.replace(/\s+/g, " ").trim();
  const salida: DatosCliente = {};

  const n = RE_NOMBRE.exec(t);
  if (n) {
    const palabras: string[] = [];
    for (const w of n[1].split(/\s+/)) {
      if (CORTES_NOMBRE.test(w)) break;
      palabras.push(w);
    }
    if (palabras.length && !PALABRAS_NO_NOMBRE.has(palabras[0].toLowerCase())) {
      salida.nombre = palabras.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
    }
  }

  for (const re of RE_DIRECCION) {
    const d = re.exec(t);
    if (!d) continue;
    // Se corta en el final de la frase (punto tras una palabra de 3+ letras: «Av. Banzer» no corta) y no se aceptan enlaces ni correos.
    // Se corta también si después de la dirección viene «mi teléfono/celular…» o «y mi…».
    const dir = limpiar(d[1].split(/(?<=[A-Za-zÁ-úÑñ]{3}|\d{2})\.\s/)[0].split(/[,;]?\s+(?:y\s+)?mi\s+(?:tel[eé]fono|celular|cel|n[uú]mero|whatsapp)\b/i)[0], 160);
    if (dir.length < 6 || /https?:|www\.|@/i.test(dir)) continue;
    salida.direccion = dir;
    break;
  }
  return salida;
}
