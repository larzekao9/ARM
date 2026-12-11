import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { tipoReal, tipoDeImagen } from "@nova/comun/imagen";
import { raizProyecto } from "@nova/comun/raiz";

export { tipoDeImagen };

/**
 * Almacenamiento PRIVADO de comprobantes. Local: local/storage/ (fuera de public/, ignorado por git).
 * Nunca se sirve directamente: solo el panel, con sesión, puede leerlas. En producción irá a un blob privado.
 */
const MAX_BYTES = 8 * 1024 * 1024;
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const raizStorage = () => path.join(raizProyecto(), "local", "storage");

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

/** Guarda un archivo cualquiera (ya validado por quien llama) en local/storage/<carpeta>/<tenant>/ con nombre aleatorio. */
export function guardarArchivoPrivado(tenantId: string, carpeta: "catalogos" | "conocimiento" | "audios", bytes: Buffer, ext: "csv" | "xlsx" | "pdf" | "ogg" | "mp3" | "m4a" | "wav" | "webm"): string {
  if (!/^[a-z0-9_-]+$/i.test(tenantId)) throw new ImagenInvalida("tenantId inválido");
  const ref = `${carpeta}/${tenantId}/${randomUUID()}.${ext}`;
  const destino = path.join(raizStorage(), ref);
  mkdirSync(path.dirname(destino), { recursive: true });
  writeFileSync(destino, bytes, { mode: 0o600 });
  return ref;
}

// ---------- Fotos de producto (se muestran al público, a diferencia de los comprobantes) ----------

const MAX_BYTES_FOTO = 5 * 1024 * 1024;
const EXT_FOTO: Record<string, "jpg" | "png" | "webp"> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export const MIME_FOTO: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
/** Nombre de archivo permitido para servir una foto: UUID + extensión (nada de rutas). */
export const NOMBRE_FOTO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

/** Guarda la foto de un producto en local/storage/productos/<tenant>/. El tipo se verifica por los bytes, no por lo que declare quien la sube. */
export function guardarFotoProducto(tenantId: string, bytes: Buffer): string {
  if (!/^[a-z0-9_-]+$/i.test(tenantId)) throw new ImagenInvalida("tenantId inválido");
  if (bytes.length === 0 || bytes.length > MAX_BYTES_FOTO) throw new ImagenInvalida("La foto está vacía o supera 5 MB");
  const mime = tipoReal(bytes);
  const ext = mime ? EXT_FOTO[mime] : undefined;
  if (!ext) throw new ImagenInvalida("Solo se aceptan fotos JPG, PNG o WEBP");
  const ref = `productos/${tenantId}/${randomUUID()}.${ext}`;
  const destino = path.join(raizStorage(), ref);
  mkdirSync(path.dirname(destino), { recursive: true });
  writeFileSync(destino, bytes, { mode: 0o600 });
  return ref;
}

/** Lee una foto de producto. Solo dentro de productos/<tenant>/ y solo con nombre UUID. */
export function leerFotoProducto(tenantId: string, archivo: string): Buffer {
  if (!/^[a-z0-9_-]+$/i.test(tenantId) || !NOMBRE_FOTO.test(archivo)) throw new ImagenInvalida("Foto no válida");
  return readFileSync(path.join(raizStorage(), "productos", tenantId, archivo));
}

/** Borra el archivo de una foto (si ya no existe, no pasa nada). */
export function borrarFotoProducto(ref: string): void {
  const destino = path.resolve(raizStorage(), ref);
  if (!destino.startsWith(path.join(raizStorage(), "productos") + path.sep)) return;
  try { unlinkSync(destino); } catch { /* ya no estaba */ }
}
