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
  visibleClientes?: boolean;
};

export type CambiosProducto = {
  nombre?: string;
  categoria?: string;
  marca?: string;
  descripcion?: string;
  precioBs?: number;
  mayoreoDesdeUnidades?: number;
};

export type ResultadoEdicion =
  | { ok: true; cambios: string[]; auditoriaId?: number; nombre?: string; precioAntes?: number; precioDespues?: number }
  | { ok: false; error: string };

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
    visibleClientes: datos.visibleClientes ?? true,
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
    if (cambiados.length === 0) return { ok: true as const, cambios: [], nombre: antes.nombre, precioAntes: antes.precioBs, precioDespues: antes.precioBs };
    await tx.update(schema.productos).set(nuevo).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)));
    const [aud] = await tx
      .insert(schema.auditoria)
      .values({
        tenantId,
        quien: usuario,
        accion: "producto_editado",
        entidad: "producto",
        entidadId: productoId,
        detalle: Object.fromEntries(cambiados.map((k) => [k, { antes: ant[k], despues: (nuevo as Record<string, unknown>)[k] }])),
      })
      .returning({ id: schema.auditoria.id });
    return {
      ok: true as const,
      cambios: cambiados,
      auditoriaId: aud?.id,
      nombre: typeof nuevo.nombre === "string" ? nuevo.nombre : antes.nombre,
      precioAntes: antes.precioBs,
      precioDespues: typeof nuevo.precioBs === "number" ? nuevo.precioBs : antes.precioBs,
    };
  });
}

const VENTANA_DESHACER_MS = 10 * 60 * 1000;
const CAMPOS_EDITABLES_PRODUCTO = new Set(["nombre", "marca", "descripcion", "precioBs", "mayoreoDesdeUnidades", "categoriaId"]);

/** Deshace una edición reciente (< 10 min) del mismo usuario si nadie cambió el producto después. */
export async function deshacerEdicionProducto(
  tenantId: string,
  auditoriaId: number,
  usuario: string,
): Promise<{ ok: true; nombre: string } | { ok: false; mensaje: string }> {
  if (!usuario.trim()) throw new Error("Deshacer requiere una persona identificada");
  if (!Number.isInteger(auditoriaId) || auditoriaId <= 0) {
    return { ok: false, mensaje: "No se encontró el cambio a deshacer." };
  }

  return db.transaction(async (tx) => {
    const [aud] = await tx
      .select()
      .from(schema.auditoria)
      .where(
        and(
          eq(schema.auditoria.tenantId, tenantId),
          eq(schema.auditoria.id, auditoriaId),
          eq(schema.auditoria.accion, "producto_editado"),
        ),
      );
    if (!aud || !aud.entidadId) return { ok: false as const, mensaje: "No se encontró el cambio a deshacer." };
    if (aud.quien !== usuario) return { ok: false as const, mensaje: "Solo quien hizo el cambio puede deshacerlo." };
    if (Date.now() - aud.creado.getTime() > VENTANA_DESHACER_MS) {
      return { ok: false as const, mensaje: "Pasó el tiempo para deshacer este cambio. Edítelo manualmente." };
    }

    const detalle = aud.detalle as Record<string, { antes: unknown; despues: unknown }> | null;
    if (!detalle || typeof detalle !== "object" || Object.keys(detalle).length === 0) {
      return { ok: false as const, mensaje: "No hay cambios para revertir." };
    }

    const [prod] = await tx
      .select()
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, aud.entidadId)))
      .for("update");
    if (!prod) return { ok: false as const, mensaje: "Ese producto ya no existe." };

    const actual = prod as Record<string, unknown>;
    const restaurar: Record<string, unknown> = {};
    for (const [campo, cambio] of Object.entries(detalle)) {
      if (!CAMPOS_EDITABLES_PRODUCTO.has(campo)) continue;
      if (actual[campo] !== cambio.despues) {
        return { ok: false as const, mensaje: "Este producto ya cambió de nuevo. Revíselo antes de corregirlo." };
      }
      restaurar[campo] = cambio.antes;
    }
    if (Object.keys(restaurar).length === 0) {
      return { ok: false as const, mensaje: "No hay cambios para revertir." };
    }

    await tx
      .update(schema.productos)
      .set(restaurar as Partial<typeof schema.productos.$inferInsert>)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, aud.entidadId)));

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "producto_edicion_deshecha",
      entidad: "producto",
      entidadId: aud.entidadId,
      detalle: { auditoriaId, restaurar },
    });

    const nombreFinal = typeof restaurar.nombre === "string" ? restaurar.nombre : prod.nombre;
    return { ok: true as const, nombre: nombreFinal };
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

/** Mostrar u ocultar un producto a los clientes. No toca el stock ni las ventas de mostrador. */
export async function fijarVisibleClientes(tenantId: string, productoId: string, visible: boolean, usuario: string): Promise<boolean> {
  if (!usuario.trim()) throw new Error("Cambiar un producto requiere una persona identificada");
  return db.transaction(async (tx) => {
    const r = await tx
      .update(schema.productos)
      .set({ visibleClientes: visible })
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)))
      .returning({ id: schema.productos.id });
    if (r.length === 0) return false;
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: visible ? "producto_mostrado" : "producto_ocultado",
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
