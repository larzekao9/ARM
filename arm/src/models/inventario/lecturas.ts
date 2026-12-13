import { and, asc, desc, eq, getTableColumns, inArray, ne, sql } from "drizzle-orm";
import { hayControlDeStock } from "@nova/contrato";
import { db, schema } from "../db";

export type FilaInventario = {
  id: string;
  nombre: string;
  categoria: string;
  marca: string;
  activo: boolean;
  visible: boolean;
  stock: number;
  stockMinimo: number;
  controlado: boolean;
  /** Unidades que hoy están apartadas en pedidos sin pagar o por validar (ya descontadas del stock). */
  apartado: number;
};

/** Inventario para el panel: incluye los descontinuados. `apartado` = lo que está en pedidos aún no pagados. */
export async function leerInventario(tenantId: string): Promise<FilaInventario[]> {
  const [prods, aparta] = await Promise.all([
    db
      .select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre })
      .from(schema.productos)
      .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
      .where(eq(schema.productos.tenantId, tenantId))
      .orderBy(asc(schema.categorias.nombre), asc(schema.productos.nombre)),
    db
      .select({ productoId: schema.pedidoItems.productoId, n: sql<number>`sum(${schema.pedidoItems.cantidad})::int` })
      .from(schema.pedidoItems)
      .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.pedidoItems.tenantId), eq(schema.pedidos.codigo, schema.pedidoItems.pedidoCodigo)))
      .where(
        and(
          eq(schema.pedidoItems.tenantId, tenantId),
          ne(schema.pedidos.pedidoEstado, "cancelado"),
          inArray(schema.pedidos.pagoEstado, ["pendiente", "por_validar", "rechazado"]),
        ),
      )
      .groupBy(schema.pedidoItems.productoId),
  ]);
  const apartado = new Map(aparta.map((a) => [a.productoId, a.n]));
  return prods.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    categoria: p.categoria,
    marca: p.marca,
    activo: p.activo,
    visible: p.visibleClientes,
    stock: p.stock,
    stockMinimo: p.stockMinimo,
    controlado: hayControlDeStock(p.stock),
    apartado: apartado.get(p.id) ?? 0,
  }));
}

/** Productos activos con control de stock en o por debajo de su `stock_minimo` configurado (F3 §8). */
export async function alertasStockBajo(tenantId: string) {
  const filas = await leerInventario(tenantId);
  return filas.filter((p) => p.activo && p.controlado && p.stockMinimo > 0 && p.stock <= p.stockMinimo);
}

export type Movimiento = {
  id: number;
  productoId: string;
  nombre: string;
  tipo: string;
  cantidad: number;
  stockDespues: number;
  referencia: string | null;
  motivo: string | null;
  usuario: string;
  creado: Date;
};

/** Últimos movimientos del negocio (o de un solo producto). */
export async function leerMovimientos(tenantId: string, opciones: { productoId?: string; limite?: number } = {}): Promise<Movimiento[]> {
  const filtros = [eq(schema.movimientosStock.tenantId, tenantId)];
  if (opciones.productoId) filtros.push(eq(schema.movimientosStock.productoId, opciones.productoId));
  return db
    .select({
      id: schema.movimientosStock.id,
      productoId: schema.movimientosStock.productoId,
      nombre: schema.productos.nombre,
      tipo: schema.movimientosStock.tipo,
      cantidad: schema.movimientosStock.cantidad,
      stockDespues: schema.movimientosStock.stockDespues,
      referencia: schema.movimientosStock.referencia,
      motivo: schema.movimientosStock.motivo,
      usuario: schema.movimientosStock.usuario,
      creado: schema.movimientosStock.creado,
    })
    .from(schema.movimientosStock)
    .innerJoin(schema.productos, and(eq(schema.productos.tenantId, schema.movimientosStock.tenantId), eq(schema.productos.id, schema.movimientosStock.productoId)))
    .where(and(...filtros))
    .orderBy(desc(schema.movimientosStock.id))
    .limit(Math.min(opciones.limite ?? 30, 200));
}
