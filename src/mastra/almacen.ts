import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { raizProyecto } from "./raiz";

/**
 * Almacenamiento PRIVADO de comprobantes. Local: storage/ en la raíz (fuera de public/, ignorado por git).
 * Nunca se sirve directamente: solo el panel, con sesión, puede leerlas. En producción irá a un blob privado.
 */
const MAX_BYTES = 8 * 1024 * 1024;
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const raizStorage = () => path.join(raizProyecto(), "storage");

/** Verifica por los primeros bytes que de verdad sea una imagen (no se confía en el tipo que declara quien la manda). */
function tipoReal(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

/** Tipo real de una imagen por sus primeros bytes (null si no es JPG, PNG ni WEBP). */
export const tipoDeImagen = tipoReal;

export class ImagenInvalida extends Error {}

export function guardarImagenPrivada(tenantId: string, bytes: Buffer): { ref: string; mime: string } {
  if (!/^[a-z0-9_-]+$/i.test(tenantId)) throw new ImagenInvalida("tenantId inválido");
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new ImagenInvalida("La imagen está vacía o supera 8 MB");
  const mime = tipoReal(bytes);
  if (!mime || !TIPOS[mime]) throw new ImagenInvalida("Solo se aceptan imágenes JPG, PNG o WEBP");
  const ref = `comprobantes/${tenantId}/${randomUUID()}.${TIPOS[mime]}`;
  const destino = path.join(raizStorage(), ref);
  mkdirSync(path.dirname(destino), { recursive: true });
  writeFileSync(destino, bytes, { mode: 0o600 });
  return { ref, mime };
}

export function leerImagenPrivada(ref: string): Buffer {
  const destino = path.resolve(raizStorage(), ref);
  // Protección contra rutas tipo ../../: la imagen debe quedar DENTRO de storage/.
  if (!destino.startsWith(raizStorage() + path.sep)) throw new ImagenInvalida("Ruta no permitida");
  return readFileSync(destino);
}

/** Guarda un archivo cualquiera (ya validado por quien llama) en storage/<carpeta>/<tenant>/ con nombre aleatorio. */
export function guardarArchivoPrivado(tenantId: string, carpeta: "catalogos" | "conocimiento" | "audios", bytes: Buffer, ext: "csv" | "xlsx" | "pdf" | "ogg" | "mp3" | "m4a" | "wav" | "webm"): string {
  if (!/^[a-z0-9_-]+$/i.test(tenantId)) throw new ImagenInvalida("tenantId inválido");
  const ref = `${carpeta}/${tenantId}/${randomUUID()}.${ext}`;
  const destino = path.join(raizStorage(), ref);
  mkdirSync(path.dirname(destino), { recursive: true });
  writeFileSync(destino, bytes, { mode: 0o600 });
  return ref;
}
