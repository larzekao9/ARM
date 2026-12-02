import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { hayControlDeStock } from "./datos";
import { asegurarCategoria } from "./categorias";

/**
 * GESTIÓN (el "ARM" del dueño): números de ventas, pedidos, clientes y edición del catálogo.
 * Solo LEE y corrige datos del propio negocio; todo recibe el `tenantId` de la sesión del dueño (nunca de un campo del formulario).
 * Los montos salen siempre de los pedidos guardados (regla 2): aquí no hay IA.
 * Una "venta" es un pedido con el pago APROBADO por una persona (estado `pagado`); lo demás es "por cobrar".
 */

export const ZONA_HORARIA = "America/La_Paz";

export type Resumen = {
  desde: string;
  dias: number;
  ventas: { total: number; pedidos: number; ticketPromedio: number };
  hoy: { total: number; pedidos: number };
  porCobrar: { total: number; pedidos: number };
  porDia: Array<{ dia: string; total: number; pedidos: number }>;
  topProductos: Array<{ productoId: string; nombre: string; unidades: number; total: number }>;
  pedidosPorEstado: Record<string, number>;
  clientes: { total: number; recurrentes: number };
  catalogo: { activos: number; agotados: number; stockBajo: number; valorInventarioBs: number };
  entregasPendientes: number;
};

const num = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Ventas y estado del negocio de los últimos `dias` días (por defecto 30). */
export async function resumenDeGestion(tenantId: string, dias = 30): Promise<Resumen> {
  dias = Math.min(Math.max(Math.floor(dias) || 30, 1), 365);
  const desde = new Date(Date.now() - dias * 86_400_000);
  const pagadoEnPeriodo = and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.estado, "pagado"), gte(schema.pedidos.pagadoEn, desde));

  const [[v], [h], [c], porDiaFilas, top, estados, prods, [ent]] = await Promise.all([
    db.select({ total: sql<string>`coalesce(sum(${schema.pedidos.totalBs}),0)`, n: sql<number>`count(*)::int` }).from(schema.pedidos).where(pagadoEnPeriodo),
    db
      .select({ total: sql<string>`coalesce(sum(${schema.pedidos.totalBs}),0)`, n: sql<number>`count(*)::int` })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.estado, "pagado"), sql`(${schema.pedidos.pagadoEn} at time zone ${ZONA_HORARIA})::date = (now() at time zone ${ZONA_HORARIA})::date`)),
    db
      .select({ total: sql<string>`coalesce(sum(${schema.pedidos.totalBs}),0)`, n: sql<number>`count(*)::int` })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), inArray(schema.pedidos.estado, ["pendiente_pago", "por_validar"]))),
    db
      .select({ dia: sql<string>`to_char(${schema.pedidos.pagadoEn} at time zone ${ZONA_HORARIA}, 'YYYY-MM-DD')`, total: sql<string>`sum(${schema.pedidos.totalBs})`, n: sql<number>`count(*)::int` })
      .from(schema.pedidos)
      .where(pagadoEnPeriodo)
      .groupBy(sql`1`),
    db
      .select({ productoId: schema.pedidoItems.productoId, nombre: sql<string>`max(${schema.pedidoItems.nombre})`, unidades: sql<number>`sum(${schema.pedidoItems.cantidad})::int`, total: sql<string>`sum(${schema.pedidoItems.subtotalBs})` })
      .from(schema.pedidoItems)
      .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.pedidoItems.tenantId), eq(schema.pedidos.codigo, schema.pedidoItems.pedidoCodigo)))
      .where(pagadoEnPeriodo)
      .groupBy(schema.pedidoItems.productoId)
      .orderBy(sql`sum(${schema.pedidoItems.subtotalBs}) desc`)
      .limit(5),
    db.select({ estado: schema.pedidos.estado, n: sql<number>`count(*)::int` }).from(schema.pedidos).where(eq(schema.pedidos.tenantId, tenantId)).groupBy(schema.pedidos.estado),
    db.select({ stock: schema.productos.stock, precio: schema.productos.precioBs }).from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.estado, "pagado"), sql`${schema.pedidos.entregaEstado} <> 'entregado'`)),
  ]);

  // Clientes con al menos una compra pagada (se cuenta en código).
  const compras = await db
    .select({ r: schema.pedidos.resourceId, n: sql<number>`count(*)::int` })
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.estado, "pagado")))
    .groupBy(schema.pedidos.resourceId);

  const porDiaMapa = new Map(porDiaFilas.map((f) => [f.dia, f]));
  const porDia: Resumen["porDia"] = [];
  const hoyLocal = new Date(new Date().toLocaleString("en-US", { timeZone: ZONA_HORARIA }));
  for (let i = Math.min(dias, 14) - 1; i >= 0; i--) {
    const d = new Date(hoyLocal.getTime() - i * 86_400_000);
    const clave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const f = porDiaMapa.get(clave);
    porDia.push({ dia: clave, total: r2(num(f?.total)), pedidos: f?.n ?? 0 });
  }

  const controlados = prods.filter((p) => hayControlDeStock(p.stock));
  const totalVentas = r2(num(v.total));
  return {
    desde: desde.toISOString(),
    dias,
    ventas: { total: totalVentas, pedidos: v.n, ticketPromedio: v.n ? r2(totalVentas / v.n) : 0 },
    hoy: { total: r2(num(h.total)), pedidos: h.n },
    porCobrar: { total: r2(num(c.total)), pedidos: c.n },
    porDia,
    topProductos: top.map((t) => ({ productoId: t.productoId, nombre: t.nombre, unidades: t.unidades, total: r2(num(t.total)) })),
    pedidosPorEstado: Object.fromEntries(estados.map((e) => [e.estado, e.n])),
    clientes: { total: compras.filter((x) => x.r).length, recurrentes: compras.filter((x) => x.r && x.n > 1).length },
    catalogo: {
      activos: prods.length,
      agotados: controlados.filter((p) => p.stock === 0).length,
      stockBajo: controlados.filter((p) => p.stock > 0 && p.stock <= 3).length,
      valorInventarioBs: r2(controlados.reduce((s, p) => s + p.stock * p.precio, 0)),
    },
    entregasPendientes: ent.n,
  };
}

// ---------- pedidos ----------

export type FilaPedido = { codigo: string; estado: string; entregaEstado: string; tipoEntrega: string; zona: string | null; totalBs: number; creado: Date; cliente: string; resourceId: string | null; unidades: number };

export async function listarPedidos(tenantId: string, opciones: { estado?: string; q?: string; limite?: number } = {}): Promise<FilaPedido[]> {
  const filtros = [eq(schema.pedidos.tenantId, tenantId)];
  if (opciones.estado) filtros.push(eq(schema.pedidos.estado, opciones.estado));
  const q = (opciones.q ?? "").trim().slice(0, 60);
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    filtros.push(sql`(${schema.pedidos.codigo} ilike ${like} or coalesce(${schema.clientes.nombre}, '') ilike ${like} or coalesce(${schema.pedidos.resourceId}, '') ilike ${like})`);
  }
  const filas = await db
    .select({
      codigo: schema.pedidos.codigo,
      estado: schema.pedidos.estado,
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
  return filas.map((f) => ({ ...f, cliente: f.nombre ?? "sin nombre" }));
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

export type FilaCliente = { resourceId: string; nombre: string | null; direccion: string | null; pedidos: number; compras: number; totalComprado: number; ultimo: Date };

/** Quién compra y cuánto: sale de los pedidos guardados. `compras`/`totalComprado` cuentan solo pedidos pagados. */
export async function listarClientes(tenantId: string, opciones: { q?: string; limite?: number } = {}): Promise<FilaCliente[]> {
  const filas = await db
    .select({
      resourceId: schema.pedidos.resourceId,
      nombre: sql<string | null>`max(${schema.clientes.nombre})`,
      direccion: sql<string | null>`max(${schema.clientes.direccion})`,
      pedidos: sql<number>`count(*)::int`,
      compras: sql<number>`count(*) filter (where ${schema.pedidos.estado} = 'pagado')::int`,
      total: sql<string>`coalesce(sum(${schema.pedidos.totalBs}) filter (where ${schema.pedidos.estado} = 'pagado'),0)`,
      ultimo: sql<Date>`max(${schema.pedidos.creado})`,
    })
    .from(schema.pedidos)
    .leftJoin(schema.clientes, and(eq(schema.clientes.tenantId, schema.pedidos.tenantId), eq(schema.clientes.resourceId, schema.pedidos.resourceId)))
    .where(and(eq(schema.pedidos.tenantId, tenantId), sql`${schema.pedidos.resourceId} is not null`))
    .groupBy(schema.pedidos.resourceId)
    .orderBy(sql`coalesce(sum(${schema.pedidos.totalBs}) filter (where ${schema.pedidos.estado} = 'pagado'),0) desc, max(${schema.pedidos.creado}) desc`)
    .limit(Math.min(opciones.limite ?? 100, 500));
  const q = (opciones.q ?? "").trim().toLowerCase();
  return filas
    .map((f) => ({ resourceId: f.resourceId as string, nombre: f.nombre, direccion: f.direccion, pedidos: f.pedidos, compras: f.compras, totalComprado: r2(num(f.total)), ultimo: new Date(f.ultimo) }))
    .filter((f) => !q || `${f.nombre ?? ""} ${f.resourceId} ${f.direccion ?? ""}`.toLowerCase().includes(q));
}

// ---------- editar catálogo ----------

export type CambiosProducto = { nombre?: string; categoria?: string; marca?: string; descripcion?: string; precioBs?: number; mayoreoDesdeUnidades?: number };
export type ResultadoEdicion = { ok: true; cambios: string[] } | { ok: false; error: string };

const limpiarTexto = (t: string, max: number) => t.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Corrige un producto del propio negocio. El precio nuevo solo vale para pedidos NUEVOS: los pedidos ya hechos conservan el precio con el que se vendieron.
 * (El stock NO se cambia aquí: eso es el inventario, con su historial.)
 */
export async function editarProducto(tenantId: string, productoId: string, cambios: CambiosProducto, usuario: string): Promise<ResultadoEdicion> {
  if (!usuario.trim()) throw new Error("Editar el catálogo requiere una persona identificada");
  const nuevo: Partial<typeof schema.productos.$inferInsert> = {};
  if (cambios.nombre !== undefined) {
    const n = limpiarTexto(cambios.nombre, 120);
    if (n.length < 2) return { ok: false, error: "El nombre es muy corto." };
    nuevo.nombre = n;
  }
  if (cambios.marca !== undefined) nuevo.marca = limpiarTexto(cambios.marca, 60);
  if (cambios.descripcion !== undefined) nuevo.descripcion = limpiarTexto(cambios.descripcion, 600);
  if (cambios.precioBs !== undefined) {
    const p = cambios.precioBs;
    if (!Number.isFinite(p) || p <= 0 || p > 10_000_000) return { ok: false, error: "El precio debe ser un número mayor que 0." };
    nuevo.precioBs = Math.round(p * 100) / 100;
  }
  if (cambios.mayoreoDesdeUnidades !== undefined) {
    const m = cambios.mayoreoDesdeUnidades;
    if (!Number.isInteger(m) || m < 1 || m > 100_000) return { ok: false, error: "El mayoreo debe ser un número entero desde 1." };
    nuevo.mayoreoDesdeUnidades = m;
  }
  if (Object.keys(nuevo).length === 0) return { ok: false, error: "No hay nada que cambiar." };

  return db.transaction(async (tx) => {
    const [antes] = await tx.select().from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, productoId))).for("update");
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

// ---------- ventas en un rango de fechas (para las consultas del asistente) ----------

/** Fecha de hoy en Bolivia (YYYY-MM-DD) desplazada `dias` días. */
export function fechaLocal(dias = 0, ahora = new Date()): string {
  const hoy = ahora.toLocaleDateString("en-CA", { timeZone: ZONA_HORARIA });
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export type VentasRango = {
  desde: string;
  hasta: string;
  vendido: number;
  pagados: number;
  ticketPromedio: number;
  pedidosCreados: number;
  top: Array<{ nombre: string; unidades: number; total: number }>;
};

/** Ventas (pedidos con pago aprobado) entre dos fechas locales, ambas incluidas. */
export async function ventasEntre(tenantId: string, desde: string, hasta: string): Promise<VentasRango> {
  const fecha = (col: unknown) => sql`(${col} at time zone ${ZONA_HORARIA})::date`;
  const rango = (col: unknown) => sql`${fecha(col)} between ${desde}::date and ${hasta}::date`;
  const pagados = and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.estado, "pagado"), rango(schema.pedidos.pagadoEn));
  const [[v], [c], top] = await Promise.all([
    db.select({ total: sql<string>`coalesce(sum(${schema.pedidos.totalBs}),0)`, n: sql<number>`count(*)::int` }).from(schema.pedidos).where(pagados),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), rango(schema.pedidos.creado))),
    db
      .select({ nombre: sql<string>`max(${schema.pedidoItems.nombre})`, unidades: sql<number>`sum(${schema.pedidoItems.cantidad})::int`, total: sql<string>`sum(${schema.pedidoItems.subtotalBs})` })
      .from(schema.pedidoItems)
      .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.pedidoItems.tenantId), eq(schema.pedidos.codigo, schema.pedidoItems.pedidoCodigo)))
      .where(pagados)
      .groupBy(schema.pedidoItems.productoId)
      .orderBy(sql`sum(${schema.pedidoItems.subtotalBs}) desc`)
      .limit(5),
  ]);
  const vendido = r2(num(v.total));
  return { desde, hasta, vendido, pagados: v.n, ticketPromedio: v.n ? r2(vendido / v.n) : 0, pedidosCreados: c.n, top: top.map((t) => ({ nombre: t.nombre, unidades: t.unidades, total: r2(num(t.total)) })) };
}
