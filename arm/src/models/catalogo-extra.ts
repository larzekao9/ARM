import { and, asc, eq } from "drizzle-orm";
import { redondear } from "@nova/contrato";
import { db, schema } from "./db";

/**
 * VARIANTES (talla, color...) E IMÁGENES DE PRODUCTO (F3 §8–9).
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
): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  if (!p.usuario.trim()) throw new Error("Agregar imagen requiere una persona identificada");
  const ref = p.imagenRef.trim().slice(0, 300);
  if (!ref || ref.includes("..")) return { ok: false, error: "Referencia de imagen inválida." };

  const [prod] = await db
    .select({ id: schema.productos.id })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, p.productoId)));
  if (!prod) return { ok: false, error: "No existe ese producto." };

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
