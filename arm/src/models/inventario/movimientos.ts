import { and, eq, sql } from "drizzle-orm";
import { SIN_CONTROL_STOCK, StockInsuficiente, hayControlDeStock } from "@nova/contrato";
import { db, schema } from "../db";

/**
 * Escrituras de stock del ARM (único dueño de `productos.stock`, `productos.stock_minimo` y `movimientos_stock`).
 *
 * Regla única «sin control de stock»: si un producto tiene `stock >= SIN_CONTROL_STOCK`,
 * ninguna operación modifica su stock ni registra movimientos.
 * Todo cambio real de stock deja una línea en `movimientos_stock` con tipo, cantidad con signo,
 * stock resultante, referencia y quién lo hizo.
 */

export type EjecutorStock = Pick<typeof db, "select" | "update" | "insert">;

export type LineaStock = {
  productoId: string;
  cantidad: number;
};

export type OpcionesMovimiento = {
  referencia?: string | null;
  motivo?: string | null;
  usuario?: string;
};

export type TipoAjuste = "entrada" | "salida" | "ajuste";
export type ResultadoAjuste =
  | { ok: true; stockAntes: number; stockDespues: number; auditoriaId: number; nombre: string }
  | { ok: false; motivo: "no_existe" | "sin_control" | "cantidad_invalida" | "stock_insuficiente" | "falta_motivo"; mensaje: string };

const limpiarMotivo = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
const ordenarLineas = (items: LineaStock[]) => [...items].sort((a, b) => a.productoId.localeCompare(b.productoId));

/**
 * Resta stock de varias líneas en orden determinista por `productoId` (evita deadlocks).
 * Exige `activo = true` y `stock >= cantidad`. Si el producto no controla stock, no toca el valor ni escribe movimiento.
 * Si alguna línea no tiene stock suficiente o está descontinuada, lanza `StockInsuficiente`.
 */
async function restarStockControlado(
  tx: EjecutorStock,
  tenantId: string,
  items: LineaStock[],
  p: { tipo: "reserva" | "salida"; referencia?: string | null; motivo?: string | null; usuario?: string },
): Promise<{ movimientos: number }> {
  const motivo = limpiarMotivo(p.motivo) || null;
  const usuario = p.usuario?.trim() || "sistema";
  const referencia = p.referencia ?? null;

  const registros: Array<typeof schema.movimientosStock.$inferInsert> = [];
  for (const l of ordenarLineas(items)) {
    if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) {
      throw new StockInsuficiente(l.productoId);
    }
    const r = await tx
      .update(schema.productos)
      .set({
        stock: sql`case when ${schema.productos.stock} >= ${SIN_CONTROL_STOCK} then ${schema.productos.stock} else ${schema.productos.stock} - ${l.cantidad} end`,
      })
      .where(
        and(
          eq(schema.productos.tenantId, tenantId),
          eq(schema.productos.id, l.productoId),
          eq(schema.productos.activo, true),
          sql`${schema.productos.stock} >= ${l.cantidad}`,
        ),
      )
      .returning({ id: schema.productos.id, stock: schema.productos.stock });

    if (r.length === 0) throw new StockInsuficiente(l.productoId);
    if (hayControlDeStock(r[0].stock)) {
      registros.push({
        tenantId,
        productoId: l.productoId,
        tipo: p.tipo,
        cantidad: -l.cantidad,
        stockDespues: r[0].stock,
        referencia,
        motivo,
        usuario,
      });
    }
  }

  if (registros.length) {
    await tx.insert(schema.movimientosStock).values(registros);
  }
  return { movimientos: registros.length };
}

/**
 * Suma stock de varias líneas en orden determinista por `productoId`.
 * Si el producto no controla stock (`>= SIN_CONTROL_STOCK`), no toca el valor ni escribe movimiento.
 */
async function sumarStockControlado(
  tx: EjecutorStock,
  tenantId: string,
  items: LineaStock[],
  p: { tipo: "liberacion" | "entrada"; referencia?: string | null; motivo?: string | null; usuario?: string },
): Promise<{ stockAfectado: boolean; movimientos: number }> {
  const motivo = limpiarMotivo(p.motivo) || null;
  const usuario = p.usuario?.trim() || "sistema";
  const referencia = p.referencia ?? null;

  let movimientos = 0;
  for (const l of ordenarLineas(items)) {
    if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) continue;
    const [r] = await tx
      .update(schema.productos)
      .set({
        stock: sql`case when ${schema.productos.stock} >= ${SIN_CONTROL_STOCK} then ${schema.productos.stock} else ${schema.productos.stock} + ${l.cantidad} end`,
      })
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, l.productoId)))
      .returning({ stock: schema.productos.stock });

    if (r && hayControlDeStock(r.stock)) {
      movimientos++;
      await tx.insert(schema.movimientosStock).values({
        tenantId,
        productoId: l.productoId,
        tipo: p.tipo,
        cantidad: l.cantidad,
        stockDespues: r.stock,
        referencia,
        motivo,
        usuario,
      });
    }
  }
  return { stockAfectado: movimientos > 0, movimientos };
}

/** Reserva stock al crear un pedido (movimiento `reserva`, cantidad negativa). Lanza `StockInsuficiente` si falta stock. */
export async function reservar(
  tx: EjecutorStock,
  tenantId: string,
  items: LineaStock[],
  opciones: OpcionesMovimiento = {},
): Promise<{ movimientos: number }> {
  return restarStockControlado(tx, tenantId, items, {
    tipo: "reserva",
    referencia: opciones.referencia,
    motivo: opciones.motivo ?? "pedido creado",
    usuario: opciones.usuario ?? "sistema",
  });
}

/** Libera stock previamente reservado al cancelar, vencer o reemplazar un pedido (movimiento `liberacion`). */
export async function liberar(
  tx: EjecutorStock,
  tenantId: string,
  items: LineaStock[],
  opciones: OpcionesMovimiento = {},
): Promise<{ stockRestaurado: boolean; movimientos: number }> {
  const r = await sumarStockControlado(tx, tenantId, items, {
    tipo: "liberacion",
    referencia: opciones.referencia,
    motivo: opciones.motivo ?? "reserva liberada",
    usuario: opciones.usuario ?? "sistema",
  });
  return { stockRestaurado: r.stockAfectado, movimientos: r.movimientos };
}

/** Descuenta stock de forma definitiva (venta en mostrador o salida transaccional; movimiento `salida`). Lanza `StockInsuficiente` si falta stock. */
export async function descontar(
  tx: EjecutorStock,
  tenantId: string,
  items: LineaStock[],
  opciones: OpcionesMovimiento = {},
): Promise<{ movimientos: number }> {
  return restarStockControlado(tx, tenantId, items, {
    tipo: "salida",
    referencia: opciones.referencia,
    motivo: opciones.motivo ?? "venta",
    usuario: opciones.usuario ?? "sistema",
  });
}

/** Repone stock al inventario (devolución recibida, anulación de venta o reposición; movimiento `entrada`). */
export async function reponer(
  tx: EjecutorStock,
  tenantId: string,
  items: LineaStock[],
  opciones: OpcionesMovimiento = {},
): Promise<{ stockRepuesto: boolean; movimientos: number }> {
  const r = await sumarStockControlado(tx, tenantId, items, {
    tipo: "entrada",
    referencia: opciones.referencia,
    motivo: opciones.motivo ?? "reposición de stock",
    usuario: opciones.usuario ?? "sistema",
  });
  return { stockRepuesto: r.stockAfectado, movimientos: r.movimientos };
}

/**
 * Entrada (+N), salida (-N) o ajuste (fija el stock en N tras un conteo). SOLO desde el panel, con una persona identificada.
 * Corre en una transacción con la fila bloqueada: dos ajustes a la vez no se pisan.
 */
export async function ajustarStock(
  tenantId: string,
  productoId: string,
  tipo: TipoAjuste,
  cantidad: number,
  usuario: string,
  motivo?: string,
): Promise<ResultadoAjuste> {
  if (!usuario.trim()) throw new Error("Ajustar el stock requiere una persona identificada");
  if (!Number.isInteger(cantidad) || cantidad < 0 || cantidad > 1_000_000 || (tipo !== "ajuste" && cantidad === 0)) {
    return { ok: false, motivo: "cantidad_invalida", mensaje: "La cantidad debe ser un número entero válido." };
  }
  const razon = limpiarMotivo(motivo);
  if ((tipo === "ajuste" || tipo === "salida") && !razon) {
    return { ok: false, motivo: "falta_motivo", mensaje: "Escriba el motivo (conteo, venta en tienda, merma…)." };
  }

  return db.transaction(async (tx) => {
    const [p] = await tx
      .select({ stock: schema.productos.stock, nombre: schema.productos.nombre })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)))
      .for("update");
    if (!p) return { ok: false as const, motivo: "no_existe" as const, mensaje: "Ese producto no existe en su negocio." };
    if (!hayControlDeStock(p.stock)) return { ok: false as const, motivo: "sin_control" as const, mensaje: "Este negocio no controla el stock de este producto." };

    const nuevo = tipo === "entrada" ? p.stock + cantidad : tipo === "salida" ? p.stock - cantidad : cantidad;
    if (nuevo < 0) return { ok: false as const, motivo: "stock_insuficiente" as const, mensaje: `Solo hay ${p.stock} en stock: no se pueden sacar ${cantidad}.` };
    if (nuevo >= SIN_CONTROL_STOCK) return { ok: false as const, motivo: "cantidad_invalida" as const, mensaje: "Esa cantidad es demasiado grande." };

    await tx
      .update(schema.productos)
      .set({ stock: nuevo })
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)));
    await tx.insert(schema.movimientosStock).values({
      tenantId,
      productoId,
      tipo,
      cantidad: nuevo - p.stock,
      stockDespues: nuevo,
      motivo: razon || null,
      usuario,
    });
    const [aud] = await tx
      .insert(schema.auditoria)
      .values({
        tenantId,
        quien: usuario,
        accion: `stock_${tipo}`,
        entidad: "producto",
        entidadId: productoId,
        detalle: { antes: p.stock, despues: nuevo, motivo: razon },
      })
      .returning({ id: schema.auditoria.id });
    return { ok: true as const, stockAntes: p.stock, stockDespues: nuevo, auditoriaId: aud.id, nombre: p.nombre };
  });
}

const VENTANA_DESHACER_STOCK_MS = 10 * 60 * 1000;
const ACCIONES_STOCK_DESHACER = new Set(["stock_entrada", "stock_salida", "stock_ajuste"]);

/**
 * Deshace un movimiento de stock reciente (< 10 min) del mismo usuario aplicando la diferencia inversa
 * sobre el stock actual (para no pisar ventas intermedias). Idempotente bajo bloqueo por producto.
 */
export async function deshacerMovimientoStock(
  tenantId: string,
  auditoriaId: number,
  usuario: string,
): Promise<{ ok: true; nombre: string; stockAntes: number; stockDespues: number } | { ok: false; mensaje: string }> {
  if (!usuario.trim()) throw new Error("Deshacer requiere una persona identificada");
  if (!Number.isInteger(auditoriaId) || auditoriaId <= 0) {
    return { ok: false, mensaje: "No se encontró el movimiento a deshacer." };
  }

  return db.transaction(async (tx) => {
    const [aud] = await tx
      .select()
      .from(schema.auditoria)
      .where(and(eq(schema.auditoria.tenantId, tenantId), eq(schema.auditoria.id, auditoriaId)));
    if (!aud || !aud.entidadId || !ACCIONES_STOCK_DESHACER.has(aud.accion)) {
      return { ok: false as const, mensaje: "No se encontró el movimiento a deshacer." };
    }
    if (aud.quien !== usuario) {
      return { ok: false as const, mensaje: "Solo quien registró el movimiento puede deshacerlo." };
    }
    if (Date.now() - aud.creado.getTime() > VENTANA_DESHACER_STOCK_MS) {
      return { ok: false as const, mensaje: "Pasó el tiempo para deshacer este movimiento." };
    }

    const det = aud.detalle as { antes?: unknown; despues?: unknown } | null;
    const antesOrig = typeof det?.antes === "number" ? det.antes : null;
    const despuesOrig = typeof det?.despues === "number" ? det.despues : null;
    if (antesOrig === null || despuesOrig === null) {
      return { ok: false as const, mensaje: "No se pudo calcular el cambio anterior." };
    }

    const productoId = aud.entidadId;
    const [p] = await tx
      .select({ stock: schema.productos.stock, nombre: schema.productos.nombre })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)))
      .for("update");
    if (!p) return { ok: false as const, mensaje: "Ese producto ya no existe." };
    if (!hayControlDeStock(p.stock)) return { ok: false as const, mensaje: "Este producto no controla stock." };

    const referencia = `deshacer:${auditoriaId}`;
    const [yaDeshecho] = await tx
      .select({ id: schema.movimientosStock.id })
      .from(schema.movimientosStock)
      .where(
        and(
          eq(schema.movimientosStock.tenantId, tenantId),
          eq(schema.movimientosStock.productoId, productoId),
          eq(schema.movimientosStock.referencia, referencia),
        ),
      );
    if (yaDeshecho) {
      return { ok: false as const, mensaje: "Este movimiento ya fue deshecho." };
    }

    const deltaInverso = -(despuesOrig - antesOrig);
    const nuevo = p.stock + deltaInverso;
    if (nuevo < 0) {
      return {
        ok: false as const,
        mensaje: `No se puede deshacer: el stock actual (${p.stock}) quedaría en negativo.`,
      };
    }
    if (nuevo >= SIN_CONTROL_STOCK) {
      return { ok: false as const, mensaje: "Esa cantidad es demasiado grande." };
    }

    await tx
      .update(schema.productos)
      .set({ stock: nuevo })
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)));
    await tx.insert(schema.movimientosStock).values({
      tenantId,
      productoId,
      tipo: "ajuste",
      cantidad: deltaInverso,
      stockDespues: nuevo,
      referencia,
      motivo: "Deshecho al momento",
      usuario,
    });
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "stock_deshecho",
      entidad: "producto",
      entidadId: productoId,
      detalle: { auditoriaId, antes: p.stock, despues: nuevo, deltaInverso },
    });

    return { ok: true as const, nombre: p.nombre, stockAntes: p.stock, stockDespues: nuevo };
  });
}

export const ajustar = ajustarStock;

/**
 * Carga el stock inicial (o republicado desde borrador) de un producto dentro de una transacción.
 * Usado por los casos de uso (`casos-de-uso/alta-producto.ts`): el catálogo nunca escribe stock directamente.
 */
export async function cargarStockInicial(
  tx: Pick<typeof db, "update" | "insert">,
  tenantId: string,
  productoId: string,
  p: { stock: number; stockMinimo?: number; stockAntes?: number; controlaStock: boolean; motivo: string; usuario: string },
): Promise<number> {
  const destino = p.controlaStock ? Math.max(0, p.stock) : SIN_CONTROL_STOCK;
  const cambios: Partial<typeof schema.productos.$inferInsert> = { stock: destino };
  if (p.stockMinimo !== undefined) cambios.stockMinimo = Math.max(0, p.stockMinimo);

  await tx
    .update(schema.productos)
    .set(cambios)
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)));

  const antes = p.stockAntes ?? 0;
  const delta = destino - antes;
  if (p.controlaStock && hayControlDeStock(antes) && hayControlDeStock(destino) && delta !== 0) {
    await tx.insert(schema.movimientosStock).values({
      tenantId,
      productoId,
      tipo: "carga",
      cantidad: delta,
      stockDespues: destino,
      motivo: p.motivo,
      usuario: p.usuario,
    });
  }
  return destino;
}

export const cargarInicial = cargarStockInicial;

/** Fija el umbral de alerta de stock bajo para un producto (F3 §8). 0 desactiva la alerta propia. */
export async function fijarStockMinimo(tenantId: string, productoId: string, stockMinimo: number, usuario: string): Promise<boolean> {
  if (!usuario.trim()) throw new Error("Cambiar stock mínimo requiere una persona identificada");
  if (!Number.isInteger(stockMinimo) || stockMinimo < 0) return false;
  const r = await db
    .update(schema.productos)
    .set({ stockMinimo })
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)))
    .returning({ id: schema.productos.id });
  if (r.length) {
    await db.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "stock_minimo_fijado",
      entidad: "producto",
      entidadId: productoId,
      detalle: { stockMinimo },
    });
  }
  return r.length > 0;
}

export const fijarMinimo = fijarStockMinimo;
