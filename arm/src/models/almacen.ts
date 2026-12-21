import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { BlobNotFoundError, del as blobDel, get as blobGet, head as blobHead, put as blobPut } from "@vercel/blob";
import { tipoReal, tipoDeImagen } from "@nova/comun/imagen";
import { raizProyecto } from "@nova/comun/raiz";

export { tipoDeImagen };

/**
 * Almacenamiento de archivos del ARM (fotos de producto, QR de pago y comprobantes).
 *
 * Dos drivers seleccionables por `ALMACEN_DRIVER` (`local` por defecto | `blob` para Vercel Blob):
 * - `local`: guarda en `local/storage/` (fuera de `public/`, ignorado por git).
 * - `blob`: usa `@vercel/blob` con `access: "private"` (sin URL pública directa; QR y comprobantes
 *   solo se sirven por rutas autenticadas del panel, y las fotos de producto pasan siempre por
 *   `/tienda/<slug>/foto/<archivo>` para respetar tienda apagada → 404 y ocultar `tenant_id`).
 */

const MAX_BYTES = 8 * 1024 * 1024;
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export const raizStorage = () => path.join(raizProyecto(), "local", "storage");

export class ImagenInvalida extends Error {}

export type NivelAcceso = "publico" | "privado";

export interface AlmacenDriver {
  readonly nombre: "local" | "blob";
  guardar(ref: string, bytes: Buffer, opciones: { mime: string; acceso: NivelAcceso }): Promise<void>;
  leer(ref: string, opciones: { acceso: NivelAcceso }): Promise<Buffer>;
  existe(ref: string, opciones: { acceso: NivelAcceso }): Promise<boolean>;
  borrar(ref: string): Promise<void>;
}

/** Subconjunto mínimo de `@vercel/blob` inyectable en pruebas sin red. */
export interface ClienteBlob {
  put: (
    pathname: string,
    body: Buffer,
    options: { access: "private"; addRandomSuffix: false; allowOverwrite: true; contentType: string },
  ) => Promise<unknown>;
  get: (
    pathname: string,
    options: { access: "private" },
  ) => Promise<{ statusCode: number; stream: ReadableStream<Uint8Array> | null } | null>;
  head: (pathname: string) => Promise<unknown>;
  del: (pathname: string) => Promise<void>;
}

function validarRefSegura(ref: string): string {
  const limpio = ref.trim();
  if (!limpio || limpio.startsWith("/") || limpio.includes("..") || limpio.includes("\\")) {
    throw new ImagenInvalida("Ruta no permitida");
  }
  return limpio;
}

export function crearAlmacenLocal(raiz: string = raizStorage()): AlmacenDriver {
  const baseResuelta = path.resolve(/*turbopackIgnore: true*/ raiz);
  const resolver = (ref: string) => {
    const limpio = validarRefSegura(ref);
    const destino = path.resolve(/*turbopackIgnore: true*/ baseResuelta, limpio);
    if (!destino.startsWith(baseResuelta + path.sep)) throw new ImagenInvalida("Ruta no permitida");
    return destino;
  };

  return {
    nombre: "local",
    async guardar(ref, bytes) {
      const destino = resolver(ref);
      mkdirSync(path.dirname(destino), { recursive: true });
      writeFileSync(destino, bytes, { mode: 0o600 });
    },
    async leer(ref) {
      return readFileSync(resolver(ref));
    },
    async existe(ref) {
      return existsSync(resolver(ref));
    },
    async borrar(ref) {
      try {
        unlinkSync(resolver(ref));
      } catch {
        /* ya no estaba */
      }
    },
  };
}

const CLIENTE_BLOB_REAL: ClienteBlob = {
  put: (pathname, body, options) => blobPut(pathname, body, options),
  get: (pathname, options) => blobGet(pathname, options),
  head: (pathname) => blobHead(pathname),
  del: (pathname) => blobDel(pathname),
};

/**
 * Driver Vercel Blob (`access: "private"`).
 * Usa el token inyectado por Vercel (`BLOB_READ_WRITE_TOKEN` u OIDC); nunca secretos en código.
 */
export function crearAlmacenBlob(cliente: ClienteBlob = CLIENTE_BLOB_REAL): AlmacenDriver {
  return {
    nombre: "blob",
    async guardar(ref, bytes, { mime }) {
      const limpio = validarRefSegura(ref);
      await cliente.put(limpio, bytes, {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: mime,
      });
    },
    async leer(ref) {
      const limpio = validarRefSegura(ref);
      const res = await cliente.get(limpio, { access: "private" });
      if (!res || res.statusCode !== 200 || !res.stream) {
        throw new ImagenInvalida("Archivo no encontrado");
      }
      return Buffer.from(await new Response(res.stream).arrayBuffer());
    },
    async existe(ref) {
      const limpio = validarRefSegura(ref);
      try {
        await cliente.head(limpio);
        return true;
      } catch (e) {
        // Solo «no existe» cuenta como falso: un fallo de red, permisos o límite NO debe parecer un archivo ausente
        // (fotos:revisar --borrar eliminaría filas de fotos que sí existen).
        if (e instanceof BlobNotFoundError) return false;
        throw e;
      }
    },
    async borrar(ref) {
      const limpio = validarRefSegura(ref);
      try {
        await cliente.del(limpio);
      } catch {
        /* ya no estaba */
      }
    },
  };
}

let driverOverride: AlmacenDriver | null = null;

/** Solo para pruebas: inyecta un driver (p. ej. blob simulado sin red) o restaura el por defecto (`null`). */
export function fijarAlmacenParaPruebas(driver: AlmacenDriver | null): void {
  driverOverride = driver;
}

/** Devuelve el driver activo según `ALMACEN_DRIVER` (`local` por defecto, `blob` para Vercel Blob). */
export function almacenActual(): AlmacenDriver {
  if (driverOverride) return driverOverride;
  const modo = (process.env.ALMACEN_DRIVER ?? "local").trim().toLowerCase();
  if (modo === "blob") return crearAlmacenBlob();
  return crearAlmacenLocal();
}

// ---------- Comprobantes y QR (PRIVADOS: nunca URL pública) ----------

export function validarImagenPrivada(tenantId: string, bytes: Buffer): string {
  if (!/^[a-z0-9_-]+$/i.test(tenantId)) throw new ImagenInvalida("tenantId inválido");
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new ImagenInvalida("La imagen está vacía o supera 8 MB");
  const mime = tipoReal(bytes);
  if (!mime || !TIPOS[mime]) throw new ImagenInvalida("Solo se aceptan imágenes JPG, PNG o WEBP");
  return mime;
}

export async function guardarImagenPrivada(tenantId: string, bytes: Buffer): Promise<{ ref: string; mime: string }> {
  const mime = validarImagenPrivada(tenantId, bytes);
  const ref = `comprobantes/${tenantId}/${randomUUID()}.${TIPOS[mime]}`;
  await almacenActual().guardar(ref, bytes, { mime, acceso: "privado" });
  return { ref, mime };
}

export async function leerImagenPrivada(ref: string): Promise<Buffer> {
  return almacenActual().leer(ref, { acceso: "privado" });
}

// ---------- Fotos de producto (servidas por el ARM, nunca redirigidas a URL del proveedor) ----------

const MAX_BYTES_FOTO = 5 * 1024 * 1024;
const EXT_FOTO: Record<string, "jpg" | "png" | "webp"> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export const MIME_FOTO: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
/** Nombre de archivo permitido para servir una foto: UUID + extensión (nada de rutas). */
export const NOMBRE_FOTO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

/** Valida tamaño (≤ 5 MB) y firma real de bytes (JPG/PNG/WEBP) sin escribir en disco. */
export function esFotoProductoValida(bytes: Buffer): boolean {
  if (bytes.length === 0 || bytes.length > MAX_BYTES_FOTO) return false;
  const mime = tipoReal(bytes);
  return !!mime && !!EXT_FOTO[mime];
}

/** Guarda la foto de un producto con el formato `productos/<tenant>/<uuid>.<ext>`. */
export async function guardarFotoProducto(tenantId: string, bytes: Buffer): Promise<string> {
  if (!/^[a-z0-9_-]+$/i.test(tenantId)) throw new ImagenInvalida("tenantId inválido");
  if (bytes.length === 0 || bytes.length > MAX_BYTES_FOTO) throw new ImagenInvalida("La foto está vacía o supera 5 MB");
  const mime = tipoReal(bytes);
  const ext = mime ? EXT_FOTO[mime] : undefined;
  if (!ext || !mime) throw new ImagenInvalida("Solo se aceptan fotos JPG, PNG o WEBP");
  const ref = `productos/${tenantId}/${randomUUID()}.${ext}`;
  await almacenActual().guardar(ref, bytes, { mime, acceso: "publico" });
  return ref;
}

/** Lee una foto de producto. Solo dentro de `productos/<tenant>/` y solo con nombre UUID. */
export async function leerFotoProducto(tenantId: string, archivo: string): Promise<Buffer> {
  if (!/^[a-z0-9_-]+$/i.test(tenantId) || !NOMBRE_FOTO.test(archivo)) throw new ImagenInvalida("Foto no válida");
  return almacenActual().leer(`productos/${tenantId}/${archivo}`, { acceso: "publico" });
}

/** Comprueba si una foto existe en el driver de almacenamiento activo. */
export async function existeFotoProducto(ref: string): Promise<boolean> {
  try {
    return await almacenActual().existe(ref, { acceso: "publico" });
  } catch (e) {
    if (e instanceof ImagenInvalida) return false; // ruta no permitida: no es un archivo válido
    throw e; // fallo del almacenamiento: que quien llama decida, nunca «no existe»
  }
}

/** Borra el archivo de una foto (si ya no existe, no pasa nada). */
export async function borrarFotoProducto(ref: string): Promise<void> {
  const limpio = ref.trim();
  if (!limpio.startsWith("productos/") || limpio.includes("..")) return;
  await almacenActual().borrar(limpio);
}
