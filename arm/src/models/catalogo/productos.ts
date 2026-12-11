import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { asegurarCategoria } from "./categorias";
import {
  limpiarDescripcionProducto,
  limpiarMarcaProducto,
  validarCategoriaProducto,
  validarCodigoProducto,
  validarMayoreo,
  validarNombreProducto,
  validarPrecioBs,
} from "./validaciones";

/**
 * Definición y ciclo de vida de productos (Fase 1 · plan-modulos-arm.md).
 * Regla §3.1: `catalogo` define nombre, precio, categoría, marca, descripción, mayoreo y estado activo.
 * NUNCA escribe `stock` ni `movimientos_stock`: eso pertenece al módulo de inventario y se coordina en `casos-de-uso/`.
 */

type Ejecutor = Pick<typeof db, "select" | "insert" | "update">;

export type DatosProductoCatalogo = {
  id: string;
  nombre: string;
  categoria: string;
  marca?: string;
  descripcion?: string;
  precioBs: number;
  mayoreoDesdeUnidades?: number;
  atributos?: Record<string, string>;
  marcaPorDefecto?: string;
  permitirCategoriaPorDefecto?: boolean;
};

export type CambiosProducto = {
  nombre?: string;
  categoria?: string;
  marca?: string;
  descripcion?: string;
  precioBs?: number;
  mayoreoDesdeUnidades?: number;
};

export type ResultadoEdicion = { ok: true; cambios: string[] } | { ok: false; error: string };

/**
 * Crea la ficha maestra de un producto dentro de una transacción (con stock inicial 0).
 * Quien necesite fijar stock inicial o mínimo debe llamar después al módulo de inventario (ver `casos-de-uso/alta-producto.ts`).
 */
export async function definirProducto(
  tx: Ejecutor,
  tenantId: string,
  datos: DatosProductoCatalogo,
  usuario: string,
  opciones: { auditar?: boolean } = {},
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!usuario.trim()) throw new Error("Crear un producto requiere una persona identificada");

  const vId = validarCodigoProducto(datos.id);
  if (!vId.ok) return vId;
  const vNom = validarNombreProducto(datos.nombre);
  if (!vNom.ok) return vNom;
  const vCat = validarCategoriaProducto(datos.categoria, { permitirPorDefecto: datos.permitirCategoriaPorDefecto });
  if (!vCat.ok) return vCat;
  const vPre = validarPrecioBs(datos.precioBs);
  if (!vPre.ok) return vPre;
  const vMay = validarMayoreo(datos.mayoreoDesdeUnidades, 10);
  if (!vMay.ok) return vMay;

  const [existe] = await tx
    .select({ id: schema.productos.id })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, vId.valor)));
  if (existe) return { ok: false, error: `Ya existe un producto con el código ${vId.valor}.` };

  const categoriaId = await asegurarCategoria(tx, tenantId, vCat.valor);
  await tx.insert(schema.productos).values({
    tenantId,
    id: vId.valor,
    nombre: vNom.valor,
    categoriaId,
    marca: limpiarMarcaProducto(datos.marca, datos.marcaPorDefecto ?? ""),
    descripcion: limpiarDescripcionProducto(datos.descripcion),
    precioBs: vPre.valor,
    stock: 0,
    mayoreoDesdeUnidades: vMay.valor,
    atributos: datos.atributos ?? {},
    activo: true,
  });

  if (opciones.auditar !== false) {
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "producto_creado",
      entidad: "producto",
      entidadId: vId.valor,
      detalle: { nombre: vNom.valor, categoria: vCat.valor, precioBs: vPre.valor },
    });
  }
  return { ok: true, id: vId.valor };
}

/** Actualiza los datos maestros de un producto existente al republicar un borrador (conserva el nombre y reactiva; NO toca stock). */
export async function actualizarProductoDesdeBorrador(
  tx: Ejecutor,
  tenantId: string,
  productoId: string,
  datos: { categoria: string; marca?: string; descripcion?: string; precioBs: number; mayoreoDesdeUnidades: number },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const vCat = validarCategoriaProducto(datos.categoria, { permitirPorDefecto: true });
  if (!vCat.ok) return vCat;
  const vPre = validarPrecioBs(datos.precioBs);
  if (!vPre.ok) return vPre;
  const vMay = validarMayoreo(datos.mayoreoDesdeUnidades);
  if (!vMay.ok) return vMay;

  const categoriaId = await asegurarCategoria(tx, tenantId, vCat.valor);
  await tx
    .update(schema.productos)
    .set({
      categoriaId,
      marca: limpiarMarcaProducto(datos.marca),
      descripcion: limpiarDescripcionProducto(datos.descripcion),
      precioBs: vPre.valor,
      mayoreoDesdeUnidades: vMay.valor,
      activo: true,
    })
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)));
  return { ok: true };
}

/**
 * Corrige un producto del propio negocio. El precio nuevo solo vale para pedidos NUEVOS: los pedidos ya hechos conservan el precio con el que se vendieron.
 * (El stock NO se cambia aquí: eso es el inventario, con su historial.)
 */
export async function editarProducto(
  tenantId: string,
  productoId: string,
  cambios: CambiosProducto,
  usuario: string,
): Promise<ResultadoEdicion> {
  if (!usuario.trim()) throw new Error("Editar el catálogo requiere una persona identificada");
  const nuevo: Partial<typeof schema.productos.$inferInsert> = {};

  if (cambios.nombre !== undefined) {
    const v = validarNombreProducto(cambios.nombre);
    if (!v.ok) return v;
    nuevo.nombre = v.valor;
  }
  if (cambios.marca !== undefined) nuevo.marca = limpiarMarcaProducto(cambios.marca);
  if (cambios.descripcion !== undefined) nuevo.descripcion = limpiarDescripcionProducto(cambios.descripcion);
  if (cambios.precioBs !== undefined) {
    const v = validarPrecioBs(cambios.precioBs);
    if (!v.ok) return v;
    nuevo.precioBs = v.valor;
  }
  if (cambios.mayoreoDesdeUnidades !== undefined) {
    const v = validarMayoreo(cambios.mayoreoDesdeUnidades);
    if (!v.ok) return v;
    nuevo.mayoreoDesdeUnidades = v.valor;
  }
  if (cambios.categoria !== undefined) {
    const v = validarCategoriaProducto(cambios.categoria, { permitirPorDefecto: true });
    if (!v.ok) return v;
  }
  if (Object.keys(nuevo).length === 0 && cambios.categoria === undefined) {
    return { ok: false, error: "No hay nada que cambiar." };
  }

  return db.transaction(async (tx) => {
    const [antes] = await tx
      .select()
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)))
      .for("update");
    if (!antes) return { ok: false as const, error: "Ese producto no existe en su negocio." };
    if (cambios.categoria !== undefined) nuevo.categoriaId = await asegurarCategoria(tx, tenantId, cambios.categoria);
    const cambiados: string[] = [];
    const ant = antes as Record<string, unknown>;
    for (const [k, v] of Object.entries(nuevo)) if (ant[k] !== v) cambiados.push(k);
    if (cambiados.length === 0) return { ok: true as const, cambios: [] };
    await tx.update(schema.productos).set(nuevo).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)));
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "producto_editado",
      entidad: "producto",
      entidadId: productoId,
      detalle: Object.fromEntries(cambiados.map((k) => [k, { antes: ant[k], despues: (nuevo as Record<string, unknown>)[k] }])),
    });
    return { ok: true as const, cambios: cambiados };
  });
}

/** Descontinuar (activo=false) o reactivar un producto. No borra nada: los pedidos viejos lo siguen mostrando. */
export async function fijarActivo(tenantId: string, productoId: string, activo: boolean, usuario: string): Promise<boolean> {
  if (!usuario.trim()) throw new Error("Cambiar un producto requiere una persona identificada");
  return db.transaction(async (tx) => {
    const r = await tx
      .update(schema.productos)
      .set({ activo })
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)))
      .returning({ id: schema.productos.id });
    if (r.length === 0) return false;
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: activo ? "producto_reactivado" : "producto_descontinuado",
      entidad: "producto",
      entidadId: productoId,
    });
    return true;
  });
}

export const descontinuarProducto = (tenantId: string, productoId: string, usuario: string) =>
  fijarActivo(tenantId, productoId, false, usuario);

export const reactivarProducto = (tenantId: string, productoId: string, usuario: string) =>
  fijarActivo(tenantId, productoId, true, usuario);
