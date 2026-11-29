import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";

/**
 * Capa de datos de Nova (Postgres). Toda función recibe el tenantId y filtra por él.
 * Las herramientas solo hablan con este archivo: aquí vive el acceso a la base.
 */

export type Producto = {
  id: string;
  nombre: string;
  categoria: string;
  marca: string;
  descripcion: string;
  precio_bs: number;
  stock: number;
  precio_mayoreo_desde_unidades: number;
  /** Atributos del rubro (medida, talla...). Vacío si el negocio no los usa. */
  atributos: Record<string, string>;
};

export type Zona = { id: string; nombre: string; costo_bs: number; descripcion: string };
export type Tarifas = {
  moneda: string;
  zonas: Zona[];
  recojo: { direccion: string; horario: string };
};

export type ItemPedido = {
  productoId: string;
  nombre: string;
  cantidad: number;
  precio_unitario_bs: number;
  subtotal_bs: number;
};

export type Pedido = {
  codigo: string;
  tenantId: string;
  estado: string;
  tipoEntrega: "recojo" | "delivery";
  zona: string | null;
  items: ItemPedido[];
  subtotal_bs: number;
  envio_bs: number;
  total_bs: number;
  creado: string;
  /** Dirección de delivery que dio el cliente (si la dio). */
  direccion?: string | null;
  entregaEstado?: string;
};

/** Stock que se guarda cuando el negocio NO lleva control de stock: Nova no dirá cuántas unidades hay. */
export const SIN_CONTROL_STOCK = 100_000;
export const hayControlDeStock = (stock: number) => stock < SIN_CONTROL_STOCK;

/** Dinero con 2 decimales, siempre calculado en código. */
export const redondear = (n: number) => Math.round(n * 100) / 100;

export async function leerCatalogo(tenantId: string): Promise<Producto[]> {
  const filas = await db
    .select()
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true)))
    .orderBy(asc(schema.productos.id));
  return filas.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    categoria: p.categoria,
    marca: p.marca,
    descripcion: p.descripcion,
    precio_bs: p.precioBs,
    stock: p.stock,
    precio_mayoreo_desde_unidades: p.mayoreoDesdeUnidades,
    atributos: (p.atributos ?? {}) as Record<string, string>,
  }));
}

export async function leerTarifas(tenantId: string): Promise<Tarifas> {
  const [negocio] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!negocio) throw new Error(`No existe el negocio "${tenantId}". ¿Corriste npm run db:seed?`);
  const zonas = await db
    .select()
    .from(schema.zonasEnvio)
    .where(eq(schema.zonasEnvio.tenantId, tenantId))
    .orderBy(asc(schema.zonasEnvio.id));
  return {
    moneda: negocio.moneda,
    zonas: zonas.map((z) => ({ id: z.id, nombre: z.nombre, costo_bs: z.costoBs, descripcion: z.descripcion })),
    recojo: { direccion: negocio.recojoDireccion, horario: negocio.recojoHorario },
  };
}

export async function leerPedidos(tenantId: string): Promise<Pedido[]> {
  const cabeceras = await db
    .select()
    .from(schema.pedidos)
    .where(eq(schema.pedidos.tenantId, tenantId))
    .orderBy(asc(schema.pedidos.numero));
  if (cabeceras.length === 0) return [];
  const items = await db
    .select()
    .from(schema.pedidoItems)
    .where(
      and(
        eq(schema.pedidoItems.tenantId, tenantId),
        inArray(schema.pedidoItems.pedidoCodigo, cabeceras.map((c) => c.codigo)),
      ),
    );
  return cabeceras.map((c) => ({
    codigo: c.codigo,
    tenantId: c.tenantId,
    estado: c.estado,
    tipoEntrega: c.tipoEntrega as "recojo" | "delivery",
    zona: c.zona,
    subtotal_bs: c.subtotalBs,
    envio_bs: c.envioBs,
    total_bs: c.totalBs,
    creado: c.creado.toISOString(),
    direccion: c.direccion,
    entregaEstado: c.entregaEstado,
    items: items
      .filter((i) => i.pedidoCodigo === c.codigo)
      .map((i) => ({
        productoId: i.productoId,
        nombre: i.nombre,
        cantidad: i.cantidad,
        precio_unitario_bs: i.precioUnitarioBs,
        subtotal_bs: i.subtotalBs,
      })),
  }));
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Anula un pedido `pendiente_pago` (sin comprobantes) y devuelve su stock, dejando el movimiento. No toca pedidos ya pagados ni por validar. */
export async function anularPedidoPendiente(tx: Tx, tenantId: string, codigo: string, motivo = "pedido reemplazado"): Promise<boolean> {
  const [p] = await tx
    .update(schema.pedidos)
    .set({ estado: "cancelado" })
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo), eq(schema.pedidos.estado, "pendiente_pago")))
    .returning({ codigo: schema.pedidos.codigo });
  if (!p) return false;
  const items = await tx.select().from(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));
  for (const i of [...items].sort((a, b) => a.productoId.localeCompare(b.productoId))) {
    const [r] = await tx
      .update(schema.productos)
      .set({ stock: sql`case when ${schema.productos.stock} >= ${SIN_CONTROL_STOCK} then ${schema.productos.stock} else ${schema.productos.stock} + ${i.cantidad} end` })
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, i.productoId)))
      .returning({ stock: schema.productos.stock });
    if (r && hayControlDeStock(r.stock)) {
      await tx.insert(schema.movimientosStock).values({ tenantId, productoId: i.productoId, tipo: "liberacion", cantidad: i.cantidad, stockDespues: r.stock, referencia: codigo, motivo });
    }
  }
  return true;
}

/** Pedidos de este cliente que siguen sin pagar y sin comprobante (se pueden reemplazar o repetir). */
export async function pedidosSinPagarDe(tenantId: string, resourceId: string): Promise<Pedido[]> {
  const cabeceras = await db
    .select()
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.resourceId, resourceId), eq(schema.pedidos.estado, "pendiente_pago")))
    .orderBy(asc(schema.pedidos.numero));
  if (cabeceras.length === 0) return [];
  const items = await db
    .select()
    .from(schema.pedidoItems)
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), inArray(schema.pedidoItems.pedidoCodigo, cabeceras.map((c) => c.codigo))));
  return cabeceras.map((c) => ({
    codigo: c.codigo,
    tenantId: c.tenantId,
    estado: c.estado,
    tipoEntrega: c.tipoEntrega as "recojo" | "delivery",
    zona: c.zona,
    subtotal_bs: c.subtotalBs,
    envio_bs: c.envioBs,
    total_bs: c.totalBs,
    creado: c.creado.toISOString(),
    direccion: c.direccion,
    items: items
      .filter((i) => i.pedidoCodigo === c.codigo)
      .map((i) => ({ productoId: i.productoId, nombre: i.nombre, cantidad: i.cantidad, precio_unitario_bs: i.precioUnitarioBs, subtotal_bs: i.subtotalBs })),
  }));
}

/** Otro cliente se llevó el stock entre la consulta y la creación del pedido. */
export class StockInsuficiente extends Error {
  constructor(public productoId: string) {
    super(`Sin stock suficiente de ${productoId}`);
  }
}

/**
 * Crea el pedido de forma ATÓMICA: en una sola transacción descuenta el stock (nunca baja de 0),
 * toma el siguiente código P-0001 del negocio y guarda el pedido y sus líneas.
 * Si algo falla, no se descuenta nada.
 */
export async function guardarPedido(
  tenantId: string,
  datos: Omit<Pedido, "codigo" | "creado" | "estado" | "tenantId"> & { resourceId?: string | null; reemplazar?: string[] },
): Promise<Pedido> {
  return db.transaction(async (tx) => {
    // El pedido nuevo REEMPLAZA a los que el mismo cliente dejó sin pagar: se anulan y su stock vuelve (en la misma transacción).
    for (const codigo of datos.reemplazar ?? []) await anularPedidoPendiente(tx, tenantId, codigo);

    // Orden fijo por id: dos pedidos a la vez no se bloquean entre sí (sin deadlocks).
    const lineas = [...datos.items].sort((a, b) => a.productoId.localeCompare(b.productoId));
    const movimientos: { productoId: string; cantidad: number; stockDespues: number; sinControl: boolean }[] = [];
    for (const l of lineas) {
      const r = await tx
        .update(schema.productos)
        .set({ stock: sql`case when ${schema.productos.stock} >= ${SIN_CONTROL_STOCK} then ${schema.productos.stock} else ${schema.productos.stock} - ${l.cantidad} end` })
        .where(
          and(
            eq(schema.productos.tenantId, tenantId),
            eq(schema.productos.id, l.productoId),
            eq(schema.productos.activo, true), // un producto descontinuado en el último segundo ya no se vende
            sql`${schema.productos.stock} >= ${l.cantidad}`,
          ),
        )
        .returning({ id: schema.productos.id, stock: schema.productos.stock });
      if (r.length === 0) throw new StockInsuficiente(l.productoId);
      movimientos.push({ productoId: l.productoId, cantidad: -l.cantidad, stockDespues: r[0].stock, sinControl: !hayControlDeStock(r[0].stock) });
    }

    const [{ ultimo }] = await tx
      .insert(schema.contadoresPedido)
      .values({ tenantId, ultimo: 1 })
      .onConflictDoUpdate({
        target: schema.contadoresPedido.tenantId,
        set: { ultimo: sql`${schema.contadoresPedido.ultimo} + 1` },
      })
      .returning({ ultimo: schema.contadoresPedido.ultimo });
    const codigo = `P-${String(ultimo).padStart(4, "0")}`;

    // Si el cliente ya dio su dirección antes, el pedido de delivery nace con ella.
    let direccion: string | null = null;
    if (datos.tipoEntrega === "delivery" && datos.resourceId) {
      const [f] = await tx.select({ d: schema.clientes.direccion }).from(schema.clientes).where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, datos.resourceId)));
      direccion = f?.d ?? null;
    }
    const [cab] = await tx
      .insert(schema.pedidos)
      .values({
        direccion,
        tenantId,
        codigo,
        resourceId: datos.resourceId ?? null,
        numero: ultimo,
        estado: "pendiente_pago",
        tipoEntrega: datos.tipoEntrega,
        zona: datos.zona,
        subtotalBs: datos.subtotal_bs,
        envioBs: datos.envio_bs,
        totalBs: datos.total_bs,
      })
      .returning();

    const conControl = movimientos.filter((m) => !m.sinControl);
    if (conControl.length) {
      await tx.insert(schema.movimientosStock).values(
        conControl.map((m) => ({ tenantId, productoId: m.productoId, tipo: "reserva", cantidad: m.cantidad, stockDespues: m.stockDespues, referencia: codigo, motivo: "pedido creado" })),
      );
    }

    await tx.insert(schema.pedidoItems).values(
      datos.items.map((i) => ({
        tenantId,
        pedidoCodigo: codigo,
        productoId: i.productoId,
        nombre: i.nombre,
        cantidad: i.cantidad,
        precioUnitarioBs: i.precio_unitario_bs,
        subtotalBs: i.subtotal_bs,
      })),
    );

    return {
      codigo,
      tenantId,
      estado: cab.estado,
      tipoEntrega: datos.tipoEntrega,
      zona: datos.zona,
      items: datos.items,
      subtotal_bs: cab.subtotalBs,
      envio_bs: cab.envioBs,
      total_bs: cab.totalBs,
      creado: cab.creado.toISOString(),
      direccion: cab.direccion,
      entregaEstado: cab.entregaEstado,
    };
  });
}

// ---------- Pase a humano ----------

export type MotivoEscalamiento = "mayoreo" | "descuento" | "reclamo" | "pide_persona" | "otro";
export type Escalamiento = {
  id: number;
  tenantId: string;
  resourceId: string;
  threadId: string | null;
  motivo: string;
  resumen: string;
  estado: string;
  creado: string;
};

const aEscalamiento = (e: typeof schema.escalamientos.$inferSelect): Escalamiento => ({
  id: e.id,
  tenantId: e.tenantId,
  resourceId: e.resourceId,
  threadId: e.threadId,
  motivo: e.motivo,
  resumen: e.resumen,
  estado: e.estado,
  creado: e.creado.toISOString(),
});

/** Abre el escalamiento del cliente. Si ya tenía uno abierto, no crea otro (devuelve el existente). */
export async function abrirEscalamiento(
  tenantId: string,
  datos: { resourceId: string; threadId?: string | null; motivo: MotivoEscalamiento; resumen: string },
): Promise<{ escalamiento: Escalamiento; yaAbierto: boolean }> {
  const existente = await escalamientoAbierto(tenantId, datos.resourceId);
  if (existente) return { escalamiento: existente, yaAbierto: true };
  const [fila] = await db
    .insert(schema.escalamientos)
    .values({
      tenantId,
      resourceId: datos.resourceId,
      threadId: datos.threadId ?? null,
      motivo: datos.motivo,
      resumen: datos.resumen.slice(0, 1000),
    })
    .onConflictDoNothing()
    .returning();
  // Si otro proceso lo abrió justo a la vez, devolvemos ese.
  if (!fila) return { escalamiento: (await escalamientoAbierto(tenantId, datos.resourceId))!, yaAbierto: true };
  return { escalamiento: aEscalamiento(fila), yaAbierto: false };
}

export async function escalamientoAbierto(tenantId: string, resourceId: string): Promise<Escalamiento | null> {
  const [fila] = await db
    .select()
    .from(schema.escalamientos)
    .where(
      and(
        eq(schema.escalamientos.tenantId, tenantId),
        eq(schema.escalamientos.resourceId, resourceId),
        eq(schema.escalamientos.estado, "abierto"),
      ),
    );
  return fila ? aEscalamiento(fila) : null;
}

export async function leerEscalamientos(tenantId: string): Promise<Escalamiento[]> {
  const filas = await db
    .select()
    .from(schema.escalamientos)
    .where(eq(schema.escalamientos.tenantId, tenantId))
    .orderBy(asc(schema.escalamientos.id));
  return filas.map(aEscalamiento);
}

/** La persona terminó de atender: Nova vuelve a contestarle a ese cliente. (Lo usará el panel, Paso 4/5.) */
export async function cerrarEscalamiento(tenantId: string, id: number): Promise<void> {
  await db
    .update(schema.escalamientos)
    .set({ estado: "atendido", atendidoEn: new Date() })
    .where(and(eq(schema.escalamientos.tenantId, tenantId), eq(schema.escalamientos.id, id)));
}

/**
 * ¿Nova debe contestar a este cliente? No, si una persona ya tiene su caso abierto.
 * Todo canal (chat web, webhook de Kapso) debe llamar a esto ANTES de invocar al agente.
 */
export async function novaDebeResponder(tenantId: string, resourceId: string): Promise<boolean> {
  return (await escalamientoAbierto(tenantId, resourceId)) === null;
}
