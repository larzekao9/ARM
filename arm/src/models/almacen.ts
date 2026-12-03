import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
