import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { redondear } from "@nova/contrato";
import { db, schema } from "../db";
import { ImagenInvalida, NOMBRE_FOTO, borrarFotoProducto, esFotoProductoValida, guardarFotoProducto } from "../almacen";

/**
 * VARIANTES (talla, color...) E IMÁGENES DE PRODUCTO.
 * Siempre acotado por `tenantId`.
 */

export async function crearVariante(
  tenantId: string,
  p: {
    productoId: string;
    sku: string;
    nombre: string;
    atributos?: Record<string, string>;
    precioBs?: number | null;
    stock?: number;
    usuario: string;
  },
): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  if (!p.usuario.trim()) throw new Error("Crear variante requiere una persona identificada");
  const sku = p.sku.trim().toUpperCase().slice(0, 60);
  const nombre = p.nombre.trim().slice(0, 120);
  if (!sku || !nombre) return { ok: false, error: "SKU y nombre de la variante son obligatorios." };
  const stock = p.stock ?? 0;
  if (!Number.isInteger(stock) || stock < 0) return { ok: false, error: "El stock debe ser un entero mayor o igual a 0." };
  if (p.precioBs != null && (!Number.isFinite(p.precioBs) || p.precioBs <= 0)) return { ok: false, error: "El precio debe ser mayor a 0." };

  const [prod] = await db
    .select({ id: schema.productos.id })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, p.productoId)));
  if (!prod) return { ok: false, error: "No existe ese producto." };

  try {
    const [v] = await db
      .insert(schema.variantes)
      .values({
        tenantId,
        productoId: p.productoId,
        sku,
        nombre,
        atributos: p.atributos ?? {},
        precioBs: p.precioBs != null ? redondear(p.precioBs) : null,
        stock,
      })
      .returning({ id: schema.variantes.id });
    await db.insert(schema.auditoria).values({
      tenantId,
      quien: p.usuario,
      accion: "variante_creada",
      entidad: "variante",
      entidadId: String(v.id),
      detalle: { productoId: p.productoId, sku, nombre, stock },
    });
    return { ok: true, id: v.id };
  } catch (e: any) {
    const pg = e?.cause ?? e;
    if (pg?.code === "23505") return { ok: false, error: `Ya existe una variante con el SKU ${sku}.` };
    throw e;
  }
}

export async function listarVariantes(tenantId: string, productoId: string) {
  return db
    .select()
    .from(schema.variantes)
    .where(and(eq(schema.variantes.tenantId, tenantId), eq(schema.variantes.productoId, productoId)))
    .orderBy(asc(schema.variantes.id));
}

export async function agregarImagenProducto(
  tenantId: string,
  p: { productoId: string; imagenRef: string; orden?: number; alt?: string | null; usuario: string },
): Promise<{ ok: true; id: number } | { ok: false; error: string; motivo: MotivoErrorFotoLote }> {
  if (!p.usuario.trim()) throw new Error("Agregar imagen requiere una persona identificada");
  const ref = p.imagenRef.trim().slice(0, 300);
  if (!ref || ref.includes("..")) return { ok: false, error: "Referencia de imagen inválida.", motivo: "archivo_invalido" };

  const [prod] = await db
    .select({ id: schema.productos.id })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, p.productoId)));
  if (!prod) return { ok: false, error: "No existe ese producto.", motivo: "producto_no_existe" };

  const [img] = await db
    .insert(schema.imagenesProducto)
    .values({
      tenantId,
      productoId: p.productoId,
      imagenRef: ref,
      orden: p.orden ?? 0,
      alt: p.alt?.trim().slice(0, 160) || null,
    })
    .returning({ id: schema.imagenesProducto.id });
  await db.insert(schema.auditoria).values({
    tenantId,
    quien: p.usuario,
    accion: "imagen_producto_agregada",
    entidad: "producto",
    entidadId: p.productoId,
    detalle: { imagenId: img.id, orden: p.orden ?? 0 },
  });
  return { ok: true, id: img.id };
}

export async function listarImagenesProducto(tenantId: string, productoId: string) {
  return db
    .select()
    .from(schema.imagenesProducto)
    .where(and(eq(schema.imagenesProducto.tenantId, tenantId), eq(schema.imagenesProducto.productoId, productoId)))
    .orderBy(asc(schema.imagenesProducto.orden), asc(schema.imagenesProducto.id));
}

export async function eliminarImagenProducto(tenantId: string, imagenId: number): Promise<boolean> {
  const r = await db
    .delete(schema.imagenesProducto)
    .where(and(eq(schema.imagenesProducto.tenantId, tenantId), eq(schema.imagenesProducto.id, imagenId)))
    .returning({ id: schema.imagenesProducto.id });
  return r.length > 0;
}

export const MAX_FOTOS_POR_PRODUCTO = 6;
export const MAX_ARCHIVOS_LOTE = 50;

export type MotivoErrorFotoLote = "producto_no_existe" | "limite_fotos" | "archivo_invalido";
export type ResultadoFotosLote = { ok: true; subidas: number; errores: Array<{ archivo: string; motivo: MotivoErrorFotoLote }> };

const CODIGO_DESDE_ARCHIVO = /^[A-Za-z0-9_-]{1,40}$/;

/** Extrae el código de producto desde el nombre del archivo (sin extensión, en mayúsculas y recortado). Si trae espacios o símbolos extra, devuelve null (no adivina). */
export function codigoDesdeNombreArchivo(nombre: string): string | null {
  const base = (nombre.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "").trim().toUpperCase();
  return CODIGO_DESDE_ARCHIVO.test(base) ? base : null;
}

/** Sube un lote de fotos asociando cada archivo por su nombre al código del producto del negocio. Máx. 50 archivos por envío. */
export async function subirFotosEnLote(
  tenantId: string,
  archivos: Array<{ nombre: string; bytes: Buffer }>,
  usuario: string,
): Promise<ResultadoFotosLote> {
  if (!usuario.trim()) throw new Error("Subir fotos requiere una persona identificada");
  const lote = archivos.slice(0, MAX_ARCHIVOS_LOTE);
  const errores: Array<{ archivo: string; motivo: MotivoErrorFotoLote }> = [];
  for (const extra of archivos.slice(MAX_ARCHIVOS_LOTE)) {
    errores.push({ archivo: extra.nombre, motivo: "limite_fotos" });
  }

  const candidatos = [...new Set(lote.map((f) => codigoDesdeNombreArchivo(f.nombre)).filter((c): c is string => !!c))];
  const idRealPorCodigo = new Map<string, string>();
  if (candidatos.length > 0) {
    const filas = await db
      .select({ id: schema.productos.id })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), inArray(sql`upper(${schema.productos.id})`, candidatos)));
    for (const fila of filas) idRealPorCodigo.set(fila.id.toUpperCase(), fila.id);
  }

  let subidas = 0;
  for (const f of lote) {
    if (!esFotoProductoValida(f.bytes)) {
      errores.push({ archivo: f.nombre, motivo: "archivo_invalido" });
      continue;
    }
    const codigo = codigoDesdeNombreArchivo(f.nombre);
    const idReal = codigo ? idRealPorCodigo.get(codigo) : undefined;
    if (!idReal) {
      errores.push({ archivo: f.nombre, motivo: "producto_no_existe" });
      continue;
    }
    const r = await subirFotoProducto(tenantId, { productoId: idReal, bytes: f.bytes, alt: null, usuario });
    if (r.ok) {
      subidas++;
    } else {
      errores.push({ archivo: f.nombre, motivo: r.motivo });
    }
  }
  return { ok: true, subidas, errores };
}

/** Fotos de varios productos de una vez (para el listado del panel). */
export async function fotosDeProductos(tenantId: string, productoIds: string[]) {
  if (productoIds.length === 0) return new Map<string, Array<{ id: number; imagenRef: string; alt: string | null }>>();
  const filas = await db
    .select()
    .from(schema.imagenesProducto)
    .where(and(eq(schema.imagenesProducto.tenantId, tenantId), inArray(schema.imagenesProducto.productoId, productoIds)))
    .orderBy(asc(schema.imagenesProducto.orden), asc(schema.imagenesProducto.id));
  const porProducto = new Map<string, Array<{ id: number; imagenRef: string; alt: string | null }>>();
  for (const f of filas) {
    if (f.imagenRef.split("/").length !== 3 || f.imagenRef.split("/")[1] !== tenantId || !NOMBRE_FOTO.test(f.imagenRef.split("/")[2])) continue;
    porProducto.set(f.productoId, [...(porProducto.get(f.productoId) ?? []), { id: f.id, imagenRef: f.imagenRef, alt: f.alt }]);
  }
  return porProducto;
}

/** Sube la foto de un producto: valida el archivo, lo guarda y lo deja registrado (máx. 6 por producto). */
export async function subirFotoProducto(
  tenantId: string,
  p: { productoId: string; bytes: Buffer; alt?: string | null; usuario: string },
): Promise<{ ok: true; id: number } | { ok: false; error: string; motivo: MotivoErrorFotoLote }> {
  const existentes = await listarImagenesProducto(tenantId, p.productoId);
  if (existentes.length >= MAX_FOTOS_POR_PRODUCTO) {
    return { ok: false, error: `Un producto admite hasta ${MAX_FOTOS_POR_PRODUCTO} fotos. Quite una antes de subir otra.`, motivo: "limite_fotos" };
  }
  let ref: string;
  try {
    ref = await guardarFotoProducto(tenantId, p.bytes);
  } catch (e) {
    if (e instanceof ImagenInvalida) return { ok: false, error: e.message, motivo: "archivo_invalido" };
    throw e;
  }
  const r = await agregarImagenProducto(tenantId, { productoId: p.productoId, imagenRef: ref, orden: existentes.length, alt: p.alt, usuario: p.usuario });
  if (!r.ok) await borrarFotoProducto(ref);
  return r;
}

/** Quita una foto: borra el registro y el archivo, y deja rastro en la auditoría. */
export async function quitarFotoProducto(tenantId: string, imagenId: number, usuario: string): Promise<boolean> {
  if (!usuario.trim()) throw new Error("Quitar una foto requiere una persona identificada");
  const [img] = await db
    .select()
    .from(schema.imagenesProducto)
    .where(and(eq(schema.imagenesProducto.tenantId, tenantId), eq(schema.imagenesProducto.id, imagenId)));
  if (!img) return false;
  await eliminarImagenProducto(tenantId, imagenId);
  await borrarFotoProducto(img.imagenRef);
  await db.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: "imagen_producto_eliminada", entidad: "producto", entidadId: img.productoId, detalle: { imagenId } });
  return true;
}

/** Pone la foto indicada en primer lugar, reordena las del mismo producto y deja auditoría. */
export async function fijarFotoPrincipal(tenantId: string, imagenId: number, usuario: string): Promise<boolean> {
  if (!usuario.trim()) throw new Error("Cambiar la foto principal requiere una persona identificada");
  return db.transaction(async (tx) => {
    const [objetivo] = await tx
      .select()
      .from(schema.imagenesProducto)
      .where(and(eq(schema.imagenesProducto.tenantId, tenantId), eq(schema.imagenesProducto.id, imagenId)));
    if (!objetivo) return false;

    const todas = await tx
      .select({ id: schema.imagenesProducto.id })
      .from(schema.imagenesProducto)
      .where(and(eq(schema.imagenesProducto.tenantId, tenantId), eq(schema.imagenesProducto.productoId, objetivo.productoId)))
      .orderBy(asc(schema.imagenesProducto.orden), asc(schema.imagenesProducto.id));

    const reordenadas = [objetivo.id, ...todas.map((f) => f.id).filter((id) => id !== objetivo.id)];
    for (let i = 0; i < reordenadas.length; i++) {
      await tx
        .update(schema.imagenesProducto)
        .set({ orden: i })
        .where(and(eq(schema.imagenesProducto.tenantId, tenantId), eq(schema.imagenesProducto.id, reordenadas[i])));
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "imagen_principal_cambiada",
      entidad: "producto",
      entidadId: objetivo.productoId,
      detalle: { imagenId: objetivo.id },
    });

    return true;
  });
}
