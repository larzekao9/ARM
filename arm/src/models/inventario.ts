import { and, asc, desc, eq, getTableColumns, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { anularPedidoPendiente, hayControlDeStock, SIN_CONTROL_STOCK } from "./datos";

/**
 * INVENTARIO serio. Todo cambio de stock deja una línea en `movimientos_stock` (libro de movimientos):
 *  - reserva / liberacion: los hace el pedido (ver `datos.ts`); aquí vive el VENCIMIENTO de reservas.
 *  - entrada / salida / ajuste: los hace una PERSONA desde el panel (llegó mercadería, venta en tienda, conteo físico).
 *  - descontinuar: el producto deja de ofrecerse sin borrarse (los pedidos viejos lo siguen mostrando).
 * El stock nunca baja de 0 (check en la base) y los productos "sin control de stock" no se tocan.
 * El agente NO tiene herramientas aquí: el inventario lo maneja una persona o el código.
 */

/** Horas que se guarda el stock de un pedido que no se paga. Configurable con NOVA_RESERVA_HORAS (por defecto 24). */
export function horasDeReserva(): number {
  const n = Number(process.env.NOVA_RESERVA_HORAS);
  return Number.isFinite(n) && n > 0 ? n : 24;
}

export type TipoAjuste = "entrada" | "salida" | "ajuste";
export type ResultadoAjuste =
  | { ok: true; stockAntes: number; stockDespues: number }
  | { ok: false; motivo: "no_existe" | "sin_control" | "cantidad_invalida" | "stock_insuficiente" | "falta_motivo"; mensaje: string };

const limpiarMotivo = (t: string | undefined) => (t ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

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
  // Un ajuste de conteo cambia las existencias "porque sí": exige explicar por qué (queda en el historial).
  if ((tipo === "ajuste" || tipo === "salida") && !razon) return { ok: false, motivo: "falta_motivo", mensaje: "Escriba el motivo (conteo, venta en tienda, merma…)." };

  return db.transaction(async (tx) => {
    const [p] = await tx
      .select({ stock: schema.productos.stock })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)))
      .for("update");
    if (!p) return { ok: false as const, motivo: "no_existe" as const, mensaje: "Ese producto no existe en su negocio." };
    if (!hayControlDeStock(p.stock)) return { ok: false as const, motivo: "sin_control" as const, mensaje: "Este negocio no controla el stock de este producto." };

    const nuevo = tipo === "entrada" ? p.stock + cantidad : tipo === "salida" ? p.stock - cantidad : cantidad;
    if (nuevo < 0) return { ok: false as const, motivo: "stock_insuficiente" as const, mensaje: `Solo hay ${p.stock} en stock: no se pueden sacar ${cantidad}.` };
    if (nuevo >= SIN_CONTROL_STOCK) return { ok: false as const, motivo: "cantidad_invalida" as const, mensaje: "Esa cantidad es demasiado grande." };

    await tx.update(schema.productos).set({ stock: nuevo }).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId)));
    await tx.insert(schema.movimientosStock).values({
      tenantId,
      productoId,
      tipo,
      cantidad: nuevo - p.stock,
      stockDespues: nuevo,
      motivo: razon || null,
      usuario,
    });
    await tx.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: `stock_${tipo}`, entidad: "producto", entidadId: productoId, detalle: { antes: p.stock, despues: nuevo, motivo: razon } });
    return { ok: true as const, stockAntes: p.stock, stockDespues: nuevo };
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
    await tx.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: activo ? "producto_reactivado" : "producto_descontinuado", entidad: "producto", entidadId: productoId });
    return true;
  });
}

/**
 * Cancela los pedidos `pendiente_pago` que llevan más de `horas` sin pagarse y devuelve su stock.
 * Un pedido con comprobante por validar está `por_validar` (no `pendiente_pago`): NUNCA se vence mientras una persona lo revisa.
 * Devuelve los códigos cancelados. Idempotente: se puede llamar tantas veces como se quiera.
 */
export async function liberarReservasVencidas(tenantId: string, horas = horasDeReserva()): Promise<string[]> {
  const limite = new Date(Date.now() - horas * 3600_000);
  const vencidos = await db
    .select({ codigo: schema.pedidos.codigo })
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.estado, "pendiente_pago"), lt(schema.pedidos.creado, limite)))
    .orderBy(asc(schema.pedidos.numero));
  if (vencidos.length === 0) return [];
  const liberados: string[] = [];
  for (const v of vencidos) {
    const ok = await db.transaction((tx) => anularPedidoPendiente(tx, tenantId, v.codigo, `reserva vencida (${horas} h sin pagar)`));
    if (ok) liberados.push(v.codigo);
  }
  if (liberados.length) {
    await db.insert(schema.auditoria).values({ tenantId, quien: "sistema", accion: "reservas_vencidas", entidad: "pedidos", entidadId: tenantId, detalle: { codigos: liberados, horas } });
  }
  return liberados;
}

const ultimaLimpieza = new Map<string, number>();
/** Versión barata para llamar en cada mensaje: como mucho una vez por minuto por negocio. */
export async function liberarReservasSiHaceFalta(tenantId: string): Promise<void> {
  const ahora = Date.now();
  if (ahora - (ultimaLimpieza.get(tenantId) ?? 0) < 60_000) return;
  ultimaLimpieza.set(tenantId, ahora);
  try {
    await liberarReservasVencidas(tenantId);
  } catch (e) {
    console.error("[inventario] no se pudieron liberar reservas vencidas:", (e as Error).message);
  }
}

export type FilaInventario = {
  id: string;
  nombre: string;
  categoria: string;
  marca: string;
  activo: boolean;
  stock: number;
  stockMinimo: number;
  controlado: boolean;
  /** Unidades que hoy están apartadas en pedidos sin pagar o por validar (ya descontadas del stock). */
  apartado: number;
};

/** Inventario para el panel: incluye los descontinuados. `apartado` = lo que está en pedidos aún no pagados. */
export async function leerInventario(tenantId: string): Promise<FilaInventario[]> {
  const [prods, aparta] = await Promise.all([
    db.select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre }).from(schema.productos).innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId)).where(eq(schema.productos.tenantId, tenantId)).orderBy(asc(schema.categorias.nombre), asc(schema.productos.nombre)),
    db
      .select({ productoId: schema.pedidoItems.productoId, n: sql<number>`sum(${schema.pedidoItems.cantidad})::int` })
      .from(schema.pedidoItems)
      .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.pedidoItems.tenantId), eq(schema.pedidos.codigo, schema.pedidoItems.pedidoCodigo)))
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), inArray(schema.pedidos.estado, ["pendiente_pago", "por_validar"])))
      .groupBy(schema.pedidoItems.productoId),
  ]);
  const apartado = new Map(aparta.map((a) => [a.productoId, a.n]));
  return prods.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    categoria: p.categoria,
    marca: p.marca,
    activo: p.activo,
    stock: p.stock,
    stockMinimo: p.stockMinimo,
    controlado: hayControlDeStock(p.stock),
    apartado: apartado.get(p.id) ?? 0,
  }));
}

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
    await db.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: "stock_minimo_fijado", entidad: "producto", entidadId: productoId, detalle: { stockMinimo } });
  }
  return r.length > 0;
}

/** Productos activos con control de stock en o por debajo de su `stock_minimo` configurado (F3 §8). */
export async function alertasStockBajo(tenantId: string) {
  const filas = await leerInventario(tenantId);
  return filas.filter((p) => p.activo && p.controlado && p.stockMinimo > 0 && p.stock <= p.stockMinimo);
}

export type Movimiento = { id: number; productoId: string; nombre: string; tipo: string; cantidad: number; stockDespues: number; referencia: string | null; motivo: string | null; usuario: string; creado: Date };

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
