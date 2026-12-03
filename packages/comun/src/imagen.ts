/** Utilidades puras de imágenes (las usan Nova y el ARM). */

/** Verifica por los primeros bytes que de verdad sea una imagen (no se confía en el tipo que declara quien la manda). */
export function tipoReal(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

/** Tipo real de una imagen por sus primeros bytes (null si no es JPG, PNG ni WEBP). */
export const tipoDeImagen = tipoReal;

