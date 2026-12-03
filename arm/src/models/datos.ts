import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { registrarHistorial } from "./historial";

/**
 * Capa de datos de Nova (Postgres). Toda función recibe el tenantId y filtra por él.
 * Las herramientas solo hablan con este archivo: aquí vive el acceso a la base.
 */

// Los tipos y ayudas puras viven en el contrato (packages/contrato); se re-exportan para el código del ARM.
import {
  SIN_CONTROL_STOCK,
  StockInsuficiente,
  hayControlDeStock,
  redondear,
  type ItemPedido,
  type MotivoTarea,
  type PagoEstado,
  type Pedido,
  type PedidoEstado,
  type Producto,
  type Tarifas,
} from "@nova/contrato";
export { SIN_CONTROL_STOCK, StockInsuficiente, hayControlDeStock, redondear };
export type { ItemPedido, Pedido, Producto, Tarifas, Zona } from "@nova/contrato";

export async function leerCatalogo(tenantId: string): Promise<Producto[]> {
  const filas = await db
    .select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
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
    pedidoEstado: c.pedidoEstado as PedidoEstado,
    pagoEstado: c.pagoEstado as PagoEstado,
    tipoEntrega: c.tipoEntrega as "recojo" | "delivery",
    zona: c.zona,
    subtotal_bs: c.subtotalBs,
    envio_bs: c.envioBs,
    total_bs: c.totalBs,
    creado: c.creado.toISOString(),
    direccion: c.direccion,
    entregaEstado: c.entregaEstado,
    ...(c.entregaEstado === "por_cotizar" ? { envioPorCotizar: true } : {}),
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
    .set({ estado: "cancelado", pedidoEstado: "cancelado" })
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo), eq(schema.pedidos.estado, "pendiente_pago")))
    .returning({ codigo: schema.pedidos.codigo, pedidoEstado: schema.pedidos.pedidoEstado });
  if (!p) return false;
  // Si tenía cotización de envío pendiente o tarea de cotizar_delivery, se cancelan/cierran.
  await tx
    .update(schema.cotizacionesEnvio)
    .set({ estado: "cancelada" })
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, codigo), eq(schema.cotizacionesEnvio.estado, "pendiente")));
  await tx
    .update(schema.tareasHumanas)
    .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor: "sistema" })
    .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, codigo), eq(schema.tareasHumanas.estado, "abierto")));
  await registrarHistorial(tx, tenantId, {
    pedidoCodigo: codigo,
    carril: "pedido",
    estadoAnterior: "creado",
    estadoNuevo: "cancelado",
    usuario: "sistema",
    nota: motivo,
  });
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
    pedidoEstado: c.pedidoEstado as PedidoEstado,
    pagoEstado: c.pagoEstado as PagoEstado,
    tipoEntrega: c.tipoEntrega as "recojo" | "delivery",
    zona: c.zona,
    subtotal_bs: c.subtotalBs,
    envio_bs: c.envioBs,
    total_bs: c.totalBs,
    creado: c.creado.toISOString(),
    direccion: c.direccion,
    entregaEstado: c.entregaEstado,
    ...(c.entregaEstado === "por_cotizar" ? { envioPorCotizar: true } : {}),
    items: items
      .filter((i) => i.pedidoCodigo === c.codigo)
      .map((i) => ({ productoId: i.productoId, nombre: i.nombre, cantidad: i.cantidad, precio_unitario_bs: i.precioUnitarioBs, subtotal_bs: i.subtotalBs })),
  }));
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

    // Si el cliente dio su dirección explícitamente o ya está en su ficha, el pedido de delivery nace con ella.
    let direccion: string | null = datos.direccion?.trim() || null;
    if (!direccion && datos.tipoEntrega === "delivery" && datos.resourceId) {
      const [f] = await tx.select({ d: schema.clientes.direccion }).from(schema.clientes).where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, datos.resourceId)));
      direccion = f?.d ?? null;
    }
    const entregaInicial = datos.entregaEstado === "por_cotizar" ? "por_cotizar" : "por_preparar";
    const [cab] = await tx
      .insert(schema.pedidos)
      .values({
        direccion,
        tenantId,
        codigo,
        resourceId: datos.resourceId ?? null,
        numero: ultimo,
        estado: "pendiente_pago",
        pedidoEstado: "creado",
        pagoEstado: "pendiente",
        entregaEstado: entregaInicial,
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

    // Historial inicial de los tres carriles (F2 §10).
    await registrarHistorial(tx, tenantId, { pedidoCodigo: codigo, carril: "pedido", estadoNuevo: "creado" });
    await registrarHistorial(tx, tenantId, { pedidoCodigo: codigo, carril: "pago", estadoNuevo: "pendiente" });
    await registrarHistorial(tx, tenantId, { pedidoCodigo: codigo, carril: "envio", estadoNuevo: entregaInicial });

    // Delivery externo (F2 §11): crea cotización pendiente + tarea humana `cotizar_delivery` (no silencia a Nova).
    if (entregaInicial === "por_cotizar") {
      await tx.insert(schema.cotizacionesEnvio).values({
        tenantId,
        pedidoCodigo: codigo,
        direccion,
        estado: "pendiente",
      });
      await tx.insert(schema.tareasHumanas).values({
        tenantId,
        resourceId: datos.resourceId ?? "sin-cliente",
        motivo: "cotizar_delivery",
        pedidoCodigo: codigo,
        silenciaAgente: false,
        resumen: `Cotizar delivery externo para pedido ${codigo}${direccion ? ` (${direccion})` : " (falta dirección)"}`,
      });
    }

    return {
      codigo,
      tenantId,
      estado: cab.estado,
      pedidoEstado: cab.pedidoEstado as PedidoEstado,
      pagoEstado: cab.pagoEstado as PagoEstado,
      tipoEntrega: datos.tipoEntrega,
      zona: datos.zona,
      items: datos.items,
      subtotal_bs: cab.subtotalBs,
      envio_bs: cab.envioBs,
      total_bs: cab.totalBs,
      creado: cab.creado.toISOString(),
      direccion: cab.direccion,
      entregaEstado: cab.entregaEstado,
      ...(entregaInicial === "por_cotizar" ? { envioPorCotizar: true } : {}),
    };
  });
}

// ---------- Cola de tareas humanas (F2 §11, evolución de escalamientos) ----------

export type MotivoEscalamiento = MotivoTarea;
export type Escalamiento = {
  id: number;
  tenantId: string;
  resourceId: string;
  threadId: string | null;
  motivo: string;
  pedidoCodigo?: string | null;
  silenciaAgente?: boolean;
  resumen: string;
  estado: string;
  creado: string;
};

/** Motivos que silencian a Nova para ese cliente hasta que una persona cierre el caso. */
const MOTIVOS_SILENCIO = new Set<string>(["mayoreo", "descuento", "reclamo", "pide_persona", "otro"]);

const aEscalamiento = (e: typeof schema.tareasHumanas.$inferSelect): Escalamiento => ({
  id: e.id,
  tenantId: e.tenantId,
  resourceId: e.resourceId,
  threadId: e.threadId,
  motivo: e.motivo,
  pedidoCodigo: e.pedidoCodigo,
  silenciaAgente: e.silenciaAgente,
  resumen: e.resumen,
  estado: e.estado,
  creado: e.creado.toISOString(),
});

/** Abre una tarea humana (o devuelve la conversacional ya abierta si el motivo silencia a Nova). */
export async function abrirEscalamiento(
  tenantId: string,
  datos: { resourceId: string; threadId?: string | null; motivo: MotivoEscalamiento; resumen: string; pedidoCodigo?: string | null },
): Promise<{ escalamiento: Escalamiento; yaAbierto: boolean }> {
  const silencia = MOTIVOS_SILENCIO.has(datos.motivo);
  if (silencia) {
    const existente = await escalamientoAbierto(tenantId, datos.resourceId);
    if (existente) return { escalamiento: existente, yaAbierto: true };
  }
  const [fila] = await db
    .insert(schema.tareasHumanas)
    .values({
      tenantId,
      resourceId: datos.resourceId,
      threadId: datos.threadId ?? null,
      motivo: datos.motivo,
      pedidoCodigo: datos.pedidoCodigo ?? null,
      silenciaAgente: silencia,
      resumen: datos.resumen.slice(0, 1000),
    })
    .onConflictDoNothing()
    .returning();
  // Si otro proceso abrió el caso conversacional justo a la vez, devolvemos ese.
  if (!fila) return { escalamiento: (await escalamientoAbierto(tenantId, datos.resourceId))!, yaAbierto: true };
  return { escalamiento: aEscalamiento(fila), yaAbierto: false };
}

/** Caso conversacional abierto que silencia a Nova para este cliente. Las tareas operativas no silencian a Nova. */
export async function escalamientoAbierto(tenantId: string, resourceId: string): Promise<Escalamiento | null> {
  const [fila] = await db
    .select()
    .from(schema.tareasHumanas)
    .where(
      and(
        eq(schema.tareasHumanas.tenantId, tenantId),
        eq(schema.tareasHumanas.resourceId, resourceId),
        eq(schema.tareasHumanas.estado, "abierto"),
        eq(schema.tareasHumanas.silenciaAgente, true),
      ),
    );
  return fila ? aEscalamiento(fila) : null;
}

/** Casos conversacionales (los que silencian a Nova) de un negocio. */
export async function leerEscalamientos(tenantId: string): Promise<Escalamiento[]> {
  const filas = await db
    .select()
    .from(schema.tareasHumanas)
    .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.silenciaAgente, true)))
    .orderBy(asc(schema.tareasHumanas.id));
  return filas.map(aEscalamiento);
}

/** Cola completa de tareas humanas del negocio (conversacionales + operativas: validar_pago, cotizar_delivery, confirmar_cita...). */
export async function leerTareasHumanas(tenantId: string, soloAbiertas = false): Promise<Escalamiento[]> {
  const conds = [eq(schema.tareasHumanas.tenantId, tenantId)];
  if (soloAbiertas) conds.push(eq(schema.tareasHumanas.estado, "abierto"));
  const filas = await db
    .select()
    .from(schema.tareasHumanas)
    .where(and(...conds))
    .orderBy(asc(schema.tareasHumanas.id));
  return filas.map(aEscalamiento);
}

/** La persona terminó de atender la tarea: si era conversacional, Nova vuelve a contestarle a ese cliente. */
export async function cerrarEscalamiento(tenantId: string, id: number, usuario?: string): Promise<void> {
  await db
    .update(schema.tareasHumanas)
    .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor: usuario ?? null })
    .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.id, id)));
}

/**
 * ¿Nova debe contestar a este cliente? No, si una persona ya tiene su caso conversacional abierto.
 * Todo canal (chat web, webhook de Kapso) debe llamar a esto ANTES de invocar al agente.
 */
export async function novaDebeResponder(tenantId: string, resourceId: string): Promise<boolean> {
  return (await escalamientoAbierto(tenantId, resourceId)) === null;
}
