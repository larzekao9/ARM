import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { contarPidenPersona } from "@/models/atencion";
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

export async function productosActivosCatalogo(tenantId: string) {
  return db
    .select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true)))
    .orderBy(asc(schema.categorias.nombre), asc(schema.productos.nombre));
}

export async function atencionesAbiertasPanel(tenantId: string) {
  return db
    .select()
    .from(schema.tareasHumanas)
    .where(
      and(
        eq(schema.tareasHumanas.tenantId, tenantId),
        eq(schema.tareasHumanas.motivo, "atencion_cliente"),
        eq(schema.tareasHumanas.estado, "abierto"),
      ),
    )
    .orderBy(asc(schema.tareasHumanas.id));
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

export type ChequeoComprobante = { ok: boolean; etiqueta: string; clave: string };

/** C1/C2: resume las validaciones automáticas del comprobante y el aviso de confirmación si falla alguna. */
export function resumenValidacionComprobante(c: {
  validaciones: unknown;
  montoBs?: number | null;
  nroOperacion?: string | null;
  destinatario?: string | null;
  fechaOperacion?: string | null;
  extraido?: unknown;
}) {
  const v = (c.validaciones ?? {}) as Partial<{
    legible: boolean;
    monto_ok: boolean;
    destinatario_ok: boolean;
    operacion_nueva: boolean;
    fecha_ok: boolean;
  }>;
  const chequeos: ChequeoComprobante[] = [
    { clave: "legible", ok: Boolean(v.legible), etiqueta: v.legible ? "Lectura completa" : "Lectura incompleta" },
    {
      clave: "monto_ok",
      ok: Boolean(v.monto_ok),
      etiqueta: v.monto_ok ? "Monto coincide" : c.montoBs != null ? `Monto distinto (Bs ${c.montoBs.toFixed(2)})` : "Verificar monto",
    },
    { clave: "destinatario_ok", ok: Boolean(v.destinatario_ok), etiqueta: v.destinatario_ok ? "Destinatario válido" : "Revisar destinatario" },
    { clave: "operacion_nueva", ok: Boolean(v.operacion_nueva), etiqueta: v.operacion_nueva ? "Operación única" : "Operación repetida" },
    { clave: "fecha_ok", ok: Boolean(v.fecha_ok), etiqueta: v.fecha_ok ? "Fecha reciente" : "Revisar fecha" },
  ];
  const fallidos = chequeos.filter((x) => !x.ok);
  const todoOk = fallidos.length === 0;
  const confirmarAprobacion = todoOk
    ? undefined
    : `Hay alertas en la revisión automática (${fallidos.map((f) => f.etiqueta).join(", ")}). ¿Confirma que verificó el pago en su banco y desea aprobarlo?`;
  return { chequeos, todoOk, confirmarAprobacion, extraido: c.extraido ?? null };
}

export async function resumenBarraPanel(tenantId: string) {
  const [neg, [comps], [cots], [devs], [ents], [atencs], prods, pidenPersona] = await Promise.all([
    db.select({ nombre: schema.negocios.nombre, estado: schema.negocios.estado }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.comprobantes).where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.estado, "por_validar"))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.cotizacionesEnvio).where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.estado, "pendiente"))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.devoluciones).where(and(eq(schema.devoluciones.tenantId, tenantId), inArray(schema.devoluciones.estado, ["solicitada", "aprobada"]))),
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
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.tareasHumanas)
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.motivo, "atencion_cliente"),
          eq(schema.tareasHumanas.estado, "abierto"),
        ),
      ),
    db.select({ stock: schema.productos.stock, stockMinimo: schema.productos.stockMinimo }).from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true))),
    contarPidenPersona(tenantId),
  ]);

  const alertasStock = prods.filter(
    (p) => hayControlDeStock(p.stock) && (p.stock === 0 || (p.stockMinimo > 0 ? p.stock <= p.stockMinimo : p.stock <= 3)),
  ).length;
  const totalPendientes = (comps?.n ?? 0) + (cots?.n ?? 0) + (devs?.n ?? 0) + (ents?.n ?? 0) + (atencs?.n ?? 0);

  return {
    nombreNegocio: neg[0]?.nombre ?? tenantId,
    totalPendientes,
    entregasActivas: ents?.n ?? 0,
    alertasStock,
    pidenPersona,
  };
}
