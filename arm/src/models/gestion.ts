import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { hayControlDeStock } from "./datos";
import { estadoResumenPedido } from "./pedidos";
import {
  ZONA_HORARIA_DEFECTO,
  fechaLocalEnZona,
  reporteVentas,
  ventasEnRango,
  type VentasRangoLibro,
} from "./ventas";

/**
 * GESTIÓN (el "ARM" del dueño): números de ventas (desde el libro único `ventas`), pedidos y clientes.
 * Solo LEE datos del propio negocio; todo recibe el `tenantId` de la sesión del dueño (nunca de un campo del formulario).
 * Los montos de ventas salen exclusivamente de `models/ventas/`, descontando reembolsos (D9).
 */

export const ZONA_HORARIA = ZONA_HORARIA_DEFECTO;

export type Resumen = {
  desde: string;
  dias: number;
  zonaHoraria: string;
  ventas: { total: number; vendido: number; reembolsado: number; neto: number; pedidos: number; ticketPromedio: number };
  hoy: { total: number; vendido: number; reembolsado: number; neto: number; pedidos: number };
  porOrigen: Record<string, { total: number; ventas: number }>;
  porMetodoPago: Record<string, { total: number; ventas: number }>;
  porCobrar: { total: number; pedidos: number };
  porDia: Array<{ dia: string; total: number; pedidos: number }>;
  topProductos: Array<{ productoId: string; nombre: string; unidades: number; total: number }>;
  pedidosPorEstado: Record<string, number>;
  clientes: { total: number; recurrentes: number };
  catalogo: { activos: number; agotados: number; stockBajo: number; valorInventarioBs: number };
  entregasPendientes: number;
  enviosCobrados: { total: number; cantidad: number };
};

const num = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Ventas (desde `models/ventas/`) y estado operativo del negocio de los últimos `dias` días (por defecto 30). */
export async function resumenDeGestion(tenantId: string, dias = 30): Promise<Resumen> {
  const esPagado = and(eq(schema.pedidos.pagoEstado, "pagado"), ne(schema.pedidos.pedidoEstado, "cancelado"));

  const [rep, [c], estados, prods, [ent]] = await Promise.all([
    reporteVentas(tenantId, dias),
    db
      .select({ total: sql<string>`coalesce(sum(${schema.pedidos.totalBs}),0)`, n: sql<number>`count(*)::int` })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), ne(schema.pedidos.pedidoEstado, "cancelado"), inArray(schema.pedidos.pagoEstado, ["pendiente", "por_validar", "rechazado"]))),
    db
      .select({
        estado: sql<string>`case when ${schema.pedidos.pedidoEstado} = 'cancelado' then 'cancelado' else ${schema.pedidos.pagoEstado} end`,
        n: sql<number>`count(*)::int`,
      })
      .from(schema.pedidos)
      .where(eq(schema.pedidos.tenantId, tenantId))
      .groupBy(sql`1`),
    db.select({ stock: schema.productos.stock, precio: schema.productos.precioBs }).from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), esPagado, sql`${schema.pedidos.entregaEstado} <> 'entregado'`)),
  ]);

  const controlados = prods.filter((p) => hayControlDeStock(p.stock));
  return {
    desde: rep.desde,
    dias: rep.dias,
    zonaHoraria: rep.zonaHoraria,
    ventas: {
      total: rep.neto,
      vendido: rep.vendido,
      reembolsado: rep.reembolsado,
      neto: rep.neto,
      pedidos: rep.ventas,
      ticketPromedio: rep.ticketPromedio,
    },
    hoy: {
      total: rep.hoy.neto,
      vendido: rep.hoy.vendido,
      reembolsado: rep.hoy.reembolsado,
      neto: rep.hoy.neto,
      pedidos: rep.hoy.ventas,
    },
    porOrigen: rep.porOrigen,
    porMetodoPago: rep.porMetodoPago,
    porCobrar: { total: r2(num(c.total)), pedidos: c.n },
    porDia: rep.porDia,
    topProductos: rep.topProductos,
    pedidosPorEstado: Object.fromEntries(estados.map((e) => [e.estado, e.n])),
    clientes: rep.clientes,
    catalogo: {
      activos: prods.length,
      agotados: controlados.filter((p) => p.stock === 0).length,
      stockBajo: controlados.filter((p) => p.stock > 0 && p.stock <= 3).length,
      valorInventarioBs: r2(controlados.reduce((s, p) => s + p.stock * p.precio, 0)),
    },
    entregasPendientes: ent.n,
    enviosCobrados: rep.enviosCobrados,
  };
}

// ---------- pedidos ----------

export type FilaPedido = {
  codigo: string;
  estado: string;
  pedidoEstado: string;
  pagoEstado: string;
  entregaEstado: string;
  tipoEntrega: string;
  zona: string | null;
  totalBs: number;
  creado: Date;
  cliente: string;
  resourceId: string | null;
  unidades: number;
};

export async function listarPedidos(tenantId: string, opciones: { estado?: string; q?: string; limite?: number } = {}): Promise<FilaPedido[]> {
  const filtros = [eq(schema.pedidos.tenantId, tenantId)];
  if (opciones.estado) {
    if (opciones.estado === "cancelado") {
      filtros.push(eq(schema.pedidos.pedidoEstado, "cancelado"));
    } else if (opciones.estado === "pendiente_pago" || opciones.estado === "pendiente") {
      filtros.push(ne(schema.pedidos.pedidoEstado, "cancelado"), inArray(schema.pedidos.pagoEstado, ["pendiente", "rechazado"]));
    } else {
      filtros.push(ne(schema.pedidos.pedidoEstado, "cancelado"), eq(schema.pedidos.pagoEstado, opciones.estado));
    }
  }
  const q = (opciones.q ?? "").trim().slice(0, 60);
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    filtros.push(sql`(${schema.pedidos.codigo} ilike ${like} or coalesce(${schema.clientes.nombre}, '') ilike ${like} or coalesce(${schema.pedidos.resourceId}, '') ilike ${like})`);
  }
  const filas = await db
    .select({
      codigo: schema.pedidos.codigo,
      pedidoEstado: schema.pedidos.pedidoEstado,
      pagoEstado: schema.pedidos.pagoEstado,
      entregaEstado: schema.pedidos.entregaEstado,
      tipoEntrega: schema.pedidos.tipoEntrega,
      zona: schema.pedidos.zona,
      totalBs: schema.pedidos.totalBs,
      creado: schema.pedidos.creado,
      resourceId: schema.pedidos.resourceId,
      nombre: schema.clientes.nombre,
      unidades: sql<number>`coalesce((select sum(i.cantidad) from pedido_items i where i.tenant_id = ${schema.pedidos.tenantId} and i.pedido_codigo = ${schema.pedidos.codigo}),0)::int`,
    })
    .from(schema.pedidos)
    .leftJoin(schema.clientes, and(eq(schema.clientes.tenantId, schema.pedidos.tenantId), eq(schema.clientes.resourceId, schema.pedidos.resourceId)))
    .where(and(...filtros))
    .orderBy(desc(schema.pedidos.numero))
    .limit(Math.min(opciones.limite ?? 50, 200));
  return filas.map((f) => ({ ...f, estado: estadoResumenPedido(f), cliente: f.nombre ?? "sin nombre" }));
}

export async function detalleDePedido(tenantId: string, codigo: string) {
  const [p] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)));
  if (!p) return null;
  const [items, comprobantes, cliente] = await Promise.all([
    db.select().from(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo))),
    db.select().from(schema.comprobantes).where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, codigo))).orderBy(schema.comprobantes.id),
    p.resourceId ? db.select().from(schema.clientes).where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, p.resourceId))) : Promise.resolve([]),
  ]);
  return { pedido: p, items, comprobantes, cliente: cliente[0] ?? null };
}

// ---------- clientes ----------

export type FilaCliente = { resourceId: string; nombre: string | null; telefono?: string | null; direccion: string | null; pedidos: number; compras: number; totalComprado: number; ultimo: Date };

/** Quién es cliente y cuánto compró: combina compras completadas del libro `ventas`, pedidos y clientes registrados. */
export async function listarClientes(tenantId: string, opciones: { q?: string; limite?: number } = {}): Promise<FilaCliente[]> {
  const [porPedido, porVenta, registrados] = await Promise.all([
    db
      .select({
        resourceId: schema.pedidos.resourceId,
        pedidos: sql<number>`count(*)::int`,
        ultimo: sql<Date>`max(${schema.pedidos.creado})`,
      })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), sql`${schema.pedidos.resourceId} is not null`))
      .groupBy(schema.pedidos.resourceId),
    db
      .select({
        resourceId: schema.ventas.resourceId,
        compras: sql<number>`count(*)::int`,
        total: sql<string>`coalesce(sum(${schema.ventas.totalBs}),0)`,
        ultimo: sql<Date>`max(${schema.ventas.fecha})`,
      })
      .from(schema.ventas)
      .where(and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.estado, "completada"), sql`${schema.ventas.resourceId} is not null`))
      .groupBy(schema.ventas.resourceId),
    db.select().from(schema.clientes).where(eq(schema.clientes.tenantId, tenantId)),
  ]);

  const mapa = new Map<string, FilaCliente>();
  for (const c of registrados) {
    mapa.set(c.resourceId, {
      resourceId: c.resourceId,
      nombre: c.nombre,
      telefono: c.telefono,
      direccion: c.direccion,
      pedidos: 0,
      compras: 0,
      totalComprado: 0,
      ultimo: new Date(c.actualizado),
    });
  }
  for (const p of porPedido) {
    const rid = p.resourceId as string;
    const prev = mapa.get(rid);
    const ult = new Date(p.ultimo);
    if (prev) {
      prev.pedidos = p.pedidos;
      if (ult > prev.ultimo) prev.ultimo = ult;
    } else {
      mapa.set(rid, { resourceId: rid, nombre: null, telefono: null, direccion: null, pedidos: p.pedidos, compras: 0, totalComprado: 0, ultimo: ult });
    }
  }
  for (const v of porVenta) {
    const rid = v.resourceId as string;
    const prev = mapa.get(rid);
    const ult = new Date(v.ultimo);
    const total = r2(num(v.total));
    if (prev) {
      prev.compras = v.compras;
      prev.totalComprado = total;
      if (ult > prev.ultimo) prev.ultimo = ult;
    } else {
      mapa.set(rid, { resourceId: rid, nombre: null, telefono: null, direccion: null, pedidos: 0, compras: v.compras, totalComprado: total, ultimo: ult });
    }
  }

  const lista = [...mapa.values()].sort((a, b) => b.totalComprado - a.totalComprado || b.ultimo.getTime() - a.ultimo.getTime());
  const q = (opciones.q ?? "").trim().toLowerCase();
  return lista.filter((f) => !q || `${f.nombre ?? ""} ${f.resourceId} ${f.telefono ?? ""} ${f.direccion ?? ""}`.toLowerCase().includes(q)).slice(0, Math.min(opciones.limite ?? 100, 500));
}

// ---------- ventas en un rango de fechas (para las consultas del asistente) ----------

/** Fecha local (YYYY-MM-DD) desplazada `dias` días. */
export function fechaLocal(dias = 0, ahora = new Date()): string {
  return fechaLocalEnZona(dias, ZONA_HORARIA, ahora);
}

export type VentasRango = VentasRangoLibro;

/** Ventas del libro `ventas` entre dos fechas locales, ambas incluidas (restando reembolsos). */
export async function ventasEntre(tenantId: string, desde: string, hasta: string): Promise<VentasRango> {
  return ventasEnRango(tenantId, desde, hasta);
}
