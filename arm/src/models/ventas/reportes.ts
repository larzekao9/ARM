import { and, eq, sql } from "drizzle-orm";
import { redondear } from "@nova/contrato";
import { db, schema } from "../db";
import { RESOURCE_MOSTRADOR } from "../pedidos";

/**
 * Reportes de VENTAS (Fase 4 · docs/plan-modulos-arm.md).
 * Todos los números salen del único libro `ventas` + `venta_items`, descontando los `reembolsos` completados (D9).
 * La zona horaria se lee de la configuración del negocio (`America/La_Paz` por defecto).
 */

export const ZONA_HORARIA_DEFECTO = "America/La_Paz";

const num = (v: unknown) => Number(v ?? 0) || 0;

function zonaValida(z: unknown): string {
  if (typeof z !== "string" || !z.trim() || z.length > 60) return ZONA_HORARIA_DEFECTO;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: z.trim() });
    return z.trim();
  } catch {
    return ZONA_HORARIA_DEFECTO;
  }
}

/** Lee la zona horaria configurada para el negocio (cae a `America/La_Paz` si no se configuró). */
export async function zonaHorariaDeNegocio(tenantId: string): Promise<string> {
  const [neg] = await db.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  const cfg = (neg?.config ?? {}) as Record<string, any>;
  return zonaValida(cfg.negocio?.zona_horaria ?? cfg.agenda?.zona_horaria ?? cfg.zona_horaria);
}

/** Fecha local (YYYY-MM-DD) en la zona horaria indicada, desplazada `dias` días. */
export function fechaLocalEnZona(dias = 0, zona = ZONA_HORARIA_DEFECTO, ahora = new Date()): string {
  const hoy = ahora.toLocaleDateString("en-CA", { timeZone: zonaValida(zona) });
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export type ReporteVentas = {
  desde: string;
  dias: number;
  zonaHoraria: string;
  vendido: number;
  reembolsado: number;
  neto: number;
  ventas: number;
  ticketPromedio: number;
  hoy: { vendido: number; reembolsado: number; neto: number; ventas: number };
  porOrigen: Record<string, { total: number; ventas: number }>;
  porMetodoPago: Record<string, { total: number; ventas: number }>;
  porDia: Array<{ dia: string; total: number; pedidos: number }>;
  topProductos: Array<{ productoId: string; nombre: string; unidades: number; total: number }>;
  clientes: { total: number; recurrentes: number };
  enviosCobrados: { total: number; cantidad: number };
};

/** Reporte completo de ventas de los últimos `dias` días sobre el libro `ventas` (restando reembolsos completados). */
export async function reporteVentas(tenantId: string, dias = 30): Promise<ReporteVentas> {
  dias = Math.min(Math.max(Math.floor(dias) || 30, 1), 365);
  const zona = await zonaHorariaDeNegocio(tenantId);
  const ahora = new Date();
  const fechaInicioLocal = fechaLocalEnZona(-(dias - 1), zona, ahora);

  const completadaEnPeriodo = and(
    eq(schema.ventas.tenantId, tenantId),
    eq(schema.ventas.estado, "completada"),
    sql`(${schema.ventas.fecha} at time zone ${zona})::date >= ${fechaInicioLocal}::date`,
  );
  const reembolsoEnPeriodo = and(
    eq(schema.reembolsos.tenantId, tenantId),
    eq(schema.reembolsos.estado, "completado"),
    sql`(${schema.reembolsos.creado} at time zone ${zona})::date >= ${fechaInicioLocal}::date`,
  );

  const [[v], [rPer], [h], [rHoy], porOrigenFilas, porMetodoFilas, porDiaFilas, top, compras, enviosRes] = await Promise.all([
    db.select({ total: sql<string>`coalesce(sum(${schema.ventas.totalBs}),0)`, n: sql<number>`count(*)::int` }).from(schema.ventas).where(completadaEnPeriodo),
    db.select({ total: sql<string>`coalesce(sum(${schema.reembolsos.montoBs}),0)` }).from(schema.reembolsos).where(reembolsoEnPeriodo),
    db
      .select({ total: sql<string>`coalesce(sum(${schema.ventas.totalBs}),0)`, n: sql<number>`count(*)::int` })
      .from(schema.ventas)
      .where(
        and(
          eq(schema.ventas.tenantId, tenantId),
          eq(schema.ventas.estado, "completada"),
          sql`(${schema.ventas.fecha} at time zone ${zona})::date = (now() at time zone ${zona})::date`,
        ),
      ),
    db
      .select({ total: sql<string>`coalesce(sum(${schema.reembolsos.montoBs}),0)` })
      .from(schema.reembolsos)
      .where(
        and(
          eq(schema.reembolsos.tenantId, tenantId),
          eq(schema.reembolsos.estado, "completado"),
          sql`(${schema.reembolsos.creado} at time zone ${zona})::date = (now() at time zone ${zona})::date`,
        ),
      ),
    db
      .select({ origen: schema.ventas.origen, total: sql<string>`coalesce(sum(${schema.ventas.totalBs}),0)`, n: sql<number>`count(*)::int` })
      .from(schema.ventas)
      .where(completadaEnPeriodo)
      .groupBy(schema.ventas.origen),
    db
      .select({ metodo: schema.ventas.metodoPago, total: sql<string>`coalesce(sum(${schema.ventas.totalBs}),0)`, n: sql<number>`count(*)::int` })
      .from(schema.ventas)
      .where(completadaEnPeriodo)
      .groupBy(schema.ventas.metodoPago),
    db
      .select({
        dia: sql<string>`to_char(${schema.ventas.fecha} at time zone ${zona}, 'YYYY-MM-DD')`,
        total: sql<string>`sum(${schema.ventas.totalBs})`,
        n: sql<number>`count(*)::int`,
      })
      .from(schema.ventas)
      .where(completadaEnPeriodo)
      .groupBy(sql`1`),
    db
      .select({
        productoId: schema.ventaItems.productoId,
        nombre: sql<string>`max(${schema.ventaItems.nombre})`,
        unidades: sql<number>`sum(${schema.ventaItems.cantidad})::int`,
        total: sql<string>`sum(${schema.ventaItems.subtotalBs})`,
      })
      .from(schema.ventaItems)
      .innerJoin(schema.ventas, and(eq(schema.ventas.tenantId, schema.ventaItems.tenantId), eq(schema.ventas.codigo, schema.ventaItems.ventaCodigo)))
      .where(completadaEnPeriodo)
      .groupBy(schema.ventaItems.productoId)
      .orderBy(sql`sum(${schema.ventaItems.subtotalBs}) desc`)
      .limit(5),
    db
      .select({ r: schema.ventas.resourceId, n: sql<number>`count(*)::int` })
      .from(schema.ventas)
      .where(and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.estado, "completada")))
      .groupBy(schema.ventas.resourceId),
    db.execute(sql`
      select
        coalesce(sum(cots.costo_cliente_bs), 0) as total,
        count(*)::int as cantidad
      from (
        select distinct comp.pedido_codigo
        from comprobantes comp
        where comp.tenant_id = ${tenantId}
          and comp.estado = 'aprobado'
          and comp.concepto = 'envio'
          and comp.revisado_en is not null
          and (comp.revisado_en at time zone ${zona})::date >= ${fechaInicioLocal}::date
      ) aprob
      join lateral (
        select ce.costo_cliente_bs
        from cotizaciones_envio ce
        where ce.tenant_id = ${tenantId}
          and ce.pedido_codigo = aprob.pedido_codigo
          and ce.costo_cliente_bs is not null
        order by ce.id desc
        limit 1
      ) cots on true
    `),
  ]);

  const filaEnvios = (enviosRes.rows[0] ?? {}) as { total?: string | number; cantidad?: number };
  const enviosCobrados = {
    total: redondear(num(filaEnvios.total)),
    cantidad: Number(filaEnvios.cantidad ?? 0) || 0,
  };

  const porDiaMapa = new Map(porDiaFilas.map((f) => [f.dia, f]));
  const porDia: ReporteVentas["porDia"] = [];
  for (let i = dias - 1; i >= 0; i--) {
    const clave = fechaLocalEnZona(-i, zona, ahora);
    const f = porDiaMapa.get(clave);
    porDia.push({ dia: clave, total: redondear(num(f?.total)), pedidos: f?.n ?? 0 });
  }

  const vendido = redondear(num(v.total));
  const reembolsado = redondear(num(rPer.total));
  const neto = redondear(vendido - reembolsado);

  const hoyVendido = redondear(num(h.total));
  const hoyReembolsado = redondear(num(rHoy.total));
  const hoyNeto = redondear(hoyVendido - hoyReembolsado);

  const clientesReales = compras.filter((x) => x.r && x.r !== RESOURCE_MOSTRADOR);

  return {
    desde: fechaInicioLocal,
    dias,
    zonaHoraria: zona,
    vendido,
    reembolsado,
    neto,
    ventas: v.n,
    ticketPromedio: v.n ? redondear(neto / v.n) : 0,
    hoy: { vendido: hoyVendido, reembolsado: hoyReembolsado, neto: hoyNeto, ventas: h.n },
    porOrigen: Object.fromEntries(porOrigenFilas.map((x) => [x.origen, { total: redondear(num(x.total)), ventas: x.n }])),
    porMetodoPago: Object.fromEntries(porMetodoFilas.map((x) => [x.metodo, { total: redondear(num(x.total)), ventas: x.n }])),
    porDia,
    topProductos: top.map((t) => ({ productoId: t.productoId, nombre: t.nombre, unidades: t.unidades, total: redondear(num(t.total)) })),
    clientes: { total: clientesReales.length, recurrentes: clientesReales.filter((x) => x.n > 1).length },
    enviosCobrados,
  };
}

export type VentasRangoLibro = {
  desde: string;
  hasta: string;
  vendido: number;
  reembolsado: number;
  neto: number;
  pagados: number;
  ticketPromedio: number;
  pedidosCreados: number;
  top: Array<{ nombre: string; unidades: number; total: number }>;
};

/** Ventas del libro `ventas` entre dos fechas locales (ambas incluidas), restando reembolsos completados. */
export async function ventasEnRango(tenantId: string, desde: string, hasta: string): Promise<VentasRangoLibro> {
  const zona = await zonaHorariaDeNegocio(tenantId);
  const fecha = (col: unknown) => sql`(${col} at time zone ${zona})::date`;
  const rango = (col: unknown) => sql`${fecha(col)} between ${desde}::date and ${hasta}::date`;

  const completadas = and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.estado, "completada"), rango(schema.ventas.fecha));
  const reembolsosRango = and(eq(schema.reembolsos.tenantId, tenantId), eq(schema.reembolsos.estado, "completado"), rango(schema.reembolsos.creado));

  const [[v], [r], [c], top] = await Promise.all([
    db.select({ total: sql<string>`coalesce(sum(${schema.ventas.totalBs}),0)`, n: sql<number>`count(*)::int` }).from(schema.ventas).where(completadas),
    db.select({ total: sql<string>`coalesce(sum(${schema.reembolsos.montoBs}),0)` }).from(schema.reembolsos).where(reembolsosRango),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), rango(schema.pedidos.creado))),
    db
      .select({
        nombre: sql<string>`max(${schema.ventaItems.nombre})`,
        unidades: sql<number>`sum(${schema.ventaItems.cantidad})::int`,
        total: sql<string>`sum(${schema.ventaItems.subtotalBs})`,
      })
      .from(schema.ventaItems)
      .innerJoin(schema.ventas, and(eq(schema.ventas.tenantId, schema.ventaItems.tenantId), eq(schema.ventas.codigo, schema.ventaItems.ventaCodigo)))
      .where(completadas)
      .groupBy(schema.ventaItems.productoId)
      .orderBy(sql`sum(${schema.ventaItems.subtotalBs}) desc`)
      .limit(5),
  ]);

  const vendido = redondear(num(v.total));
  const reembolsado = redondear(num(r.total));
  const neto = redondear(vendido - reembolsado);
  return {
    desde,
    hasta,
    vendido,
    reembolsado,
    neto,
    pagados: v.n,
    ticketPromedio: v.n ? redondear(neto / v.n) : 0,
    pedidosCreados: c.n,
    top: top.map((t) => ({ nombre: t.nombre, unidades: t.unidades, total: redondear(num(t.total)) })),
  };
}
