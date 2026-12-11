import { and, asc, count, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { hayControlDeStock } from "@/models/datos";
import { db, schema } from "@/models/db";

/**
 * Controlador de lecturas para páginas y vistas del panel (MVC — Fase 5).
 * Centraliza las consultas de presentación para que `app/` y `views/` nunca importen `drizzle-orm` ni `models/db`.
 */

export async function obtenerQrPago(tenantId: string) {
  const [n] = await db.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  return (n?.config as { cuenta_qr?: { imagenRef?: string; imagenMime?: string } | null } | undefined)?.cuenta_qr ?? null;
}

export async function fotoProductoRegistrada(tenantId: string, archivo: string): Promise<boolean> {
  const [reg] = await db
    .select({ id: schema.imagenesProducto.id })
    .from(schema.imagenesProducto)
    .where(and(eq(schema.imagenesProducto.tenantId, tenantId), eq(schema.imagenesProducto.imagenRef, `productos/${tenantId}/${archivo}`)));
  return !!reg;
}

export async function datosMiNegocio(tenantId: string) {
  const [negocio] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!negocio) return null;
  const [[{ productos }], zonas] = await Promise.all([
    db.select({ productos: count() }).from(schema.productos).where(eq(schema.productos.tenantId, tenantId)),
    db.select().from(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, tenantId)),
  ]);
  return { negocio, productos, zonas };
}

export async function productosActivosCatalogo(tenantId: string) {
  return db
    .select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true)))
    .orderBy(asc(schema.categorias.nombre), asc(schema.productos.nombre));
}

export async function devolucionesAbiertasPanel(tenantId: string) {
  const devs = await db
    .select()
    .from(schema.devoluciones)
    .where(and(eq(schema.devoluciones.tenantId, tenantId), inArray(schema.devoluciones.estado, ["solicitada", "aprobada"])))
    .orderBy(asc(schema.devoluciones.id));
  if (devs.length === 0) return [];
  const lineas = await db
    .select()
    .from(schema.devolucionLineas)
    .where(inArray(schema.devolucionLineas.devolucionId, devs.map((d) => d.id)));
  const itemsPed = await db
    .select()
    .from(schema.pedidoItems)
    .where(
      and(
        eq(schema.pedidoItems.tenantId, tenantId),
        inArray(schema.pedidoItems.pedidoCodigo, [...new Set(devs.map((d) => d.pedidoCodigo))]),
      ),
    );
  const nombreProd = new Map(itemsPed.map((i) => [`${i.pedidoCodigo}:${i.productoId}`, i.nombre]));
  return devs.map((d) => {
    const ls = lineas.filter((l) => l.devolucionId === d.id);
    return {
      ...d,
      montoTotalBs: ls.reduce((s, l) => s + l.montoBs, 0),
      detalleItems: ls.map((l) => `${l.cantidad} × ${nombreProd.get(`${d.pedidoCodigo}:${l.productoId}`) ?? l.productoId}`),
    };
  });
}

export async function extrasDetallePedido(tenantId: string, codigo: string, devolucionIds: number[]) {
  const [reembolsos, devLineas] = await Promise.all([
    db
      .select()
      .from(schema.reembolsos)
      .where(and(eq(schema.reembolsos.tenantId, tenantId), eq(schema.reembolsos.pedidoCodigo, codigo)))
      .orderBy(asc(schema.reembolsos.id)),
    devolucionIds.length
      ? db.select().from(schema.devolucionLineas).where(inArray(schema.devolucionLineas.devolucionId, devolucionIds))
      : Promise.resolve([]),
  ]);
  return { reembolsos, devLineas };
}

export async function resumenBarraPanel(tenantId: string) {
  const [neg, [comps], [cots], [devs], [citas], [ents], prods] = await Promise.all([
    db.select({ nombre: schema.negocios.nombre, estado: schema.negocios.estado }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.comprobantes).where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.estado, "por_validar"))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.cotizacionesEnvio).where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.estado, "pendiente"))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.devoluciones).where(and(eq(schema.devoluciones.tenantId, tenantId), inArray(schema.devoluciones.estado, ["solicitada", "aprobada"]))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.estado, "por_confirmar"))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.pedidos)
      .where(
        and(
          eq(schema.pedidos.tenantId, tenantId),
          eq(schema.pedidos.pagoEstado, "pagado"),
          sql`${schema.pedidos.pedidoEstado} <> 'cancelado'`,
          sql`${schema.pedidos.entregaEstado} <> 'entregado'`,
        ),
      ),
    db.select({ stock: schema.productos.stock, stockMinimo: schema.productos.stockMinimo }).from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true))),
  ]);

  const alertasStock = prods.filter(
    (p) => hayControlDeStock(p.stock) && (p.stock === 0 || (p.stockMinimo > 0 ? p.stock <= p.stockMinimo : p.stock <= 3)),
  ).length;
  const totalPendientes = (comps?.n ?? 0) + (cots?.n ?? 0) + (devs?.n ?? 0) + (citas?.n ?? 0) + (ents?.n ?? 0);

  return {
    nombreNegocio: neg[0]?.nombre ?? tenantId,
    publicado: neg[0]?.estado === "publicado",
    totalPendientes,
    entregasActivas: ents?.n ?? 0,
    alertasStock,
  };
}
