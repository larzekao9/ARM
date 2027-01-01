import { and, asc, eq, inArray, lt, ne, notInArray, sql } from "drizzle-orm";
import { emitirEvento } from "../eventos-salida";
import {
  PedidoInvalido,
  hayControlDeStock,
  redondear,
  type Cotizacion,
  type EntradaCotizarCarrito,
  type EntradaCrearPedido,
  type ItemPedido,
  type PagoEstado,
  type Pedido,
  type PedidoEstado,
  type ResultadoCancelacion,
} from "@nova/contrato";
import { db, schema } from "../db";
import { leerCatalogo, leerTarifas } from "../datos";
import { horasDeReserva, liberar, reservar } from "../inventario";
import { cargarNegocio } from "../negocio";
import { aplicarOfertas, ofertasParaProductos } from "../ofertas";
import { estadoResumenPedido, transicionarPedido } from "./estados";
import { registrarHistorial, type TxPedido } from "./historial";
import { asegurarClienteMostrador, RESOURCE_MOSTRADOR } from "./mostrador";

export type { ResultadoCancelacion };

/** Inicializa el contador de pedidos `P-0001` para un negocio nuevo (usado al crear cuenta). */
export async function inicializarContadorPedidos(tx: TxPedido, tenantId: string) {
  await tx.insert(schema.contadoresPedido).values({ tenantId, ultimo: 0 }).onConflictDoNothing();
}

type EntradaCalculo = {
  items: Array<{ productoId: string; cantidad: number }>;
  entrega: "recojo" | "delivery";
  zona?: string | null;
  deliveryExterno?: boolean;
};

/** Precios, stock y condiciones vigentes del carrito según el catálogo (el ARM manda; nunca el cliente). */
export async function calcularCarrito(tenantId: string, entrada: EntradaCalculo, opciones: { soloVisibles?: boolean } = {}) {
  return calcular(tenantId, entrada, opciones);
}

async function calcular(tenantId: string, entrada: EntradaCalculo, opciones: { soloVisibles?: boolean } = {}) {
  // Dentro de transaccionApi, las tres lecturas comparten un único cliente pg.
  // Esperar cada consulta evita solapar trabajo en esa conexión y su rollback.
  const catalogo = await leerCatalogo(tenantId, opciones);
  const tarifas = await leerTarifas(tenantId);
  const negocio = await cargarNegocio(tenantId);
  const errores: string[] = [];
  const lineas: ItemPedido[] = [];
  if (!entrada.items.length) {
    errores.push("El pedido debe incluir al menos un producto.");
  }
  for (const it of entrada.items) {
    if (!Number.isInteger(it.cantidad) || it.cantidad <= 0) {
      errores.push(`Cantidad inválida para "${it.productoId}".`);
      continue;
    }
    const p = catalogo.find((x) => x.id.toLowerCase() === it.productoId.trim().toLowerCase());
    if (!p) {
      errores.push(`El id "${it.productoId}" no existe en el catálogo.`);
      continue;
    }
    if (p.stock <= 0) {
      errores.push(`"${p.nombre}" no tiene stock.`);
      continue;
    }
    if (it.cantidad > p.stock && hayControlDeStock(p.stock)) {
      errores.push(`De "${p.nombre}" solo hay ${p.stock} unidades y se pidieron ${it.cantidad}.`);
      continue;
    }
    lineas.push({
      productoId: p.id,
      nombre: p.nombre,
      cantidad: it.cantidad,
      precio_unitario_bs: p.precio_bs,
      subtotal_bs: redondear(p.precio_bs * it.cantidad),
    });
  }
  let descuento = 0;
  let lineasFinales = lineas;
  if (lineas.length > 0 && errores.length === 0) {
    const ahora = new Date();
    const { zonaHoraria, ofertas, categoriasPorProducto } = await ofertasParaProductos(
      tenantId,
      lineas.map((l) => l.productoId),
      ahora,
    );
    const conOferta = aplicarOfertas(
      lineas.map((l) => ({
        productoId: l.productoId,
        categoriaId: categoriasPorProducto.get(l.productoId.toLowerCase()) ?? -1,
        precio_bs: l.precio_unitario_bs,
        cantidad: l.cantidad,
      })),
      ofertas,
      ahora,
      zonaHoraria,
    );
    lineasFinales = lineas.map((l, idx) => {
      const o = conOferta[idx];
      return {
        productoId: l.productoId,
        nombre: l.nombre,
        cantidad: l.cantidad,
        precio_lista_bs: o.precio_lista_bs,
        descuento_bs: o.descuento_bs,
        precio_unitario_bs: o.precio_unitario_bs,
        subtotal_bs: o.subtotal_bs,
        oferta: o.oferta,
      };
    });
    descuento = redondear(lineasFinales.reduce((s, l) => s + (l.descuento_bs ?? 0), 0));
  }
  const envio = 0;
  const zona = null as string | null;
  let envioPorCotizar = false;
  if (entrada.entrega === "delivery") {
    if (negocio.entrega?.delivery === false) errores.push("Este negocio no hace delivery: solo recojo en tienda.");
    else envioPorCotizar = true;
  }
  const subtotal = redondear(lineasFinales.reduce((s, l) => s + l.subtotal_bs, 0));
  return {
    errores,
    lineas: lineasFinales,
    descuento,
    subtotal,
    envio,
    zona,
    total: redondear(subtotal + envio),
    moneda: tarifas.moneda,
    envioPorCotizar,
  };
}

export async function cotizarCarritoDe(tenantId: string, entrada: EntradaCotizarCarrito): Promise<Cotizacion> {
  const r = await calcular(tenantId, entrada, { soloVisibles: true });
  if (r.errores.length) return { ok: false, errores: r.errores };
  if (r.envioPorCotizar) {
    return {
      ok: true,
      subtotal_bs: r.subtotal,
      descuento_bs: r.descuento,
      lineas: r.lineas,
      envio_bs: null,
      total_bs: r.subtotal,
      zona: null,
      moneda: r.moneda,
      envioPorCotizar: true,
    };
  }
  return {
    ok: true,
    subtotal_bs: r.subtotal,
    descuento_bs: r.descuento,
    lineas: r.lineas,
    envio_bs: r.envio,
    total_bs: r.total,
    zona: r.zona,
    moneda: r.moneda,
    envioPorCotizar: false,
  };
}

/** Anula un pedido pendiente de pago (sin comprobantes en revisión) y devuelve su stock. No toca pedidos pagados ni por validar. */
export async function anularPedidoPendiente(tx: TxPedido, tenantId: string, codigo: string, motivo = "pedido reemplazado"): Promise<boolean> {
  const [ped] = await tx
    .select()
    .from(schema.pedidos)
    .where(
      and(
        eq(schema.pedidos.tenantId, tenantId),
        eq(schema.pedidos.codigo, codigo),
        ne(schema.pedidos.pedidoEstado, "cancelado"),
        inArray(schema.pedidos.pagoEstado, ["pendiente", "rechazado"]),
      ),
    )
    .for("update");
  if (!ped) return false;

  const tr = await transicionarPedido(tx, tenantId, codigo, {
    pedidoEstado: "cancelado",
    usuario: "sistema",
    nota: motivo,
    accionAuditoria: "pedido_anulado_pendiente",
  });
  if (!tr.ok) return false;

  await tx
    .update(schema.cotizacionesEnvio)
    .set({ estado: "cancelada" })
    .where(
      and(
        eq(schema.cotizacionesEnvio.tenantId, tenantId),
        eq(schema.cotizacionesEnvio.pedidoCodigo, codigo),
        notInArray(schema.cotizacionesEnvio.estado, ["pedida", "rechazada", "cancelada"]),
      ),
    );
  await tx
    .update(schema.tareasHumanas)
    .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor: "sistema" })
    .where(
      and(
        eq(schema.tareasHumanas.tenantId, tenantId),
        eq(schema.tareasHumanas.pedidoCodigo, codigo),
        eq(schema.tareasHumanas.estado, "abierto"),
        sql`${schema.tareasHumanas.detalle} is distinct from 'pago_repetido'`,
      ),
    );

  const items = await tx
    .select()
    .from(schema.pedidoItems)
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));
  await liberar(tx, tenantId, items, { referencia: codigo, motivo, usuario: "sistema" });
  return true;
}

/**
 * Crea el pedido de forma ATÓMICA: en una sola transacción reserva el stock con `models/inventario` (nunca baja de 0),
 * toma el siguiente código P-0001 del negocio y guarda el pedido, sus líneas y el historial inicial.
 * Si no viene `resourceId`, asigna el cliente genérico «mostrador» (D10).
 */
export async function guardarPedido(
  tenantId: string,
  datos: Omit<Pedido, "codigo" | "creado" | "estado" | "tenantId"> & {
    resourceId?: string | null;
    reemplazar?: string[];
    usuario?: string;
    /** ARM #5: cotización aceptada de la que nace el pedido. */
    cotizacion?: { id: string; version: number };
    /**
     * ARM #5: corre después de reservar, con los productos ya bloqueados por esta transacción.
     * Si lanza, este savepoint revierte contador, liberaciones y reservas.
     */
    validarTrasReservar?: (tx: TxPedido) => Promise<void>;
  },
): Promise<Pedido> {
  return db.transaction(async (tx) => {
    const resourceIdSolicitado = datos.resourceId?.trim();
    // Un código repetido representa el mismo pedido, no dos cancelaciones.
    const reemplazos = [...new Set(datos.reemplazar ?? [])].sort();
    const reemplazoInvalido = () => new PedidoInvalido(["No se pudo reemplazar el pedido indicado."]);

    if (reemplazos.length > 0) {
      // Mostrador es una identidad compartida, no un cliente identificado.
      if (!resourceIdSolicitado || resourceIdSolicitado === RESOURCE_MOSTRADOR) {
        throw reemplazoInvalido();
      }

      // Validar TODA la lista bajo bloqueo de fila antes de cancelar o liberar stock.
      // El orden estable evita invertir el orden de los bloqueos entre reemplazos.
      // No revelar si un código existe, es ajeno o ya dejó de ser elegible.
      const propios = await tx
        .select({ codigo: schema.pedidos.codigo })
        .from(schema.pedidos)
        .where(and(
          eq(schema.pedidos.tenantId, tenantId),
          eq(schema.pedidos.resourceId, resourceIdSolicitado),
          inArray(schema.pedidos.codigo, reemplazos),
          inArray(schema.pedidos.pedidoEstado, ["creado", "confirmado"]),
          inArray(schema.pedidos.pagoEstado, ["pendiente", "rechazado"]),
        ))
        .orderBy(asc(schema.pedidos.codigo))
        .for("update");
      if (propios.length !== reemplazos.length) throw reemplazoInvalido();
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

    // Mantener el orden contador -> inventario también en los reemplazos.
    // Los pedidos autorizados siguen bloqueados hasta el commit o rollback.
    for (const codigoAnterior of reemplazos) {
      if (!(await anularPedidoPendiente(tx, tenantId, codigoAnterior))) throw reemplazoInvalido();
    }

    const usuario = datos.usuario?.trim() || "sistema";
    await reservar(tx, tenantId, datos.items, { referencia: codigo, motivo: "pedido creado", usuario });

    // `reservar` bloqueó cada producto (UPDATE en orden de productoId): desde aquí precio,
    // disponibilidad y stock no cambian hasta el commit.
    if (datos.validarTrasReservar) await datos.validarTrasReservar(tx);

    const resourceId = resourceIdSolicitado || await asegurarClienteMostrador(tx, tenantId);

    let direccion: string | null = datos.direccion?.trim() || null;
    if (!direccion && datos.tipoEntrega === "delivery" && resourceId) {
      const [f] = await tx
        .select({ d: schema.clientes.direccion })
        .from(schema.clientes)
        .where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, resourceId)));
      direccion = f?.d ?? null;
    }

    const entregaInicial = datos.entregaEstado === "por_cotizar" ? "por_cotizar" : "por_preparar";
    const descuentoTotal = redondear(
      datos.descuento_bs ?? datos.items.reduce((s, i) => s + (i.descuento_bs ?? 0), 0),
    );
    const [cab] = await tx
      .insert(schema.pedidos)
      .values({
        direccion,
        tenantId,
        codigo,
        resourceId,
        numero: ultimo,
        pedidoEstado: "creado",
        pagoEstado: "pendiente",
        entregaEstado: entregaInicial,
        tipoEntrega: datos.tipoEntrega,
        zona: datos.zona,
        subtotalBs: datos.subtotal_bs,
        descuentoBs: descuentoTotal,
        envioBs: datos.envio_bs,
        totalBs: datos.total_bs,
        cotizacionId: datos.cotizacion?.id ?? null,
        cotizacionVersion: datos.cotizacion?.version ?? null,
      })
      .returning();

    await tx.insert(schema.pedidoItems).values(
      datos.items.map((i) => ({
        tenantId,
        pedidoCodigo: codigo,
        productoId: i.productoId,
        nombre: i.nombre,
        cantidad: i.cantidad,
        precioListaBs: i.precio_lista_bs ?? i.precio_unitario_bs,
        descuentoBs: i.descuento_bs ?? 0,
        ofertaId: i.oferta?.id ?? null,
        ofertaNombre: i.oferta?.nombre ?? null,
        precioUnitarioBs: i.precio_unitario_bs,
        subtotalBs: i.subtotal_bs,
      })),
    );

    await registrarHistorial(tx, tenantId, { pedidoCodigo: codigo, carril: "pedido", estadoNuevo: "creado", usuario });
    await registrarHistorial(tx, tenantId, { pedidoCodigo: codigo, carril: "pago", estadoNuevo: "pendiente", usuario });
    await registrarHistorial(tx, tenantId, { pedidoCodigo: codigo, carril: "envio", estadoNuevo: entregaInicial, usuario });

    if (entregaInicial === "por_cotizar") {
      await tx.insert(schema.cotizacionesEnvio).values({
        tenantId,
        pedidoCodigo: codigo,
        direccion,
        estado: "pendiente",
      });
      await tx.insert(schema.tareasHumanas).values({
        tenantId,
        resourceId,
        motivo: "cotizar_delivery",
        pedidoCodigo: codigo,
        resumen: `Cotizar delivery externo para pedido ${codigo}${direccion ? ` (${direccion})` : " (falta dirección)"}`,
      });
    }

    if (usuario !== "sistema") {
      await tx.insert(schema.auditoria).values({
        tenantId,
        quien: usuario,
        accion: "pedido_creado_manual",
        entidad: "pedido",
        entidadId: codigo,
        detalle: { resourceId, tipoEntrega: datos.tipoEntrega, totalBs: cab.totalBs, items: datos.items.length },
      });
    }

    return {
      codigo,
      tenantId,
      estado: estadoResumenPedido(cab),
      pedidoEstado: cab.pedidoEstado as PedidoEstado,
      pagoEstado: cab.pagoEstado as PagoEstado,
      tipoEntrega: datos.tipoEntrega,
      zona: datos.zona,
      items: datos.items,
      subtotal_bs: cab.subtotalBs,
      descuento_bs: cab.descuentoBs,
      envio_bs: cab.envioBs,
      total_bs: cab.totalBs,
      creado: cab.creado.toISOString(),
      direccion: cab.direccion,
      entregaEstado: cab.entregaEstado,
      ...(entregaInicial === "por_cotizar" ? { envioPorCotizar: true } : {}),
    };
  });
}

/** Crea el pedido con los montos calculados AQUÍ. Lanza `PedidoInvalido` (datos) o `StockInsuficiente`. */
export async function crearPedidoDe(tenantId: string, entrada: EntradaCrearPedido): Promise<Pedido> {
  const r = await calcular(tenantId, {
    items: entrada.items,
    entrega: entrada.tipoEntrega,
    zona: entrada.zona,
    deliveryExterno: entrada.deliveryExterno,
  }, { soloVisibles: true });
  if (r.errores.length) throw new PedidoInvalido(r.errores);
  return guardarPedido(tenantId, {
    resourceId: entrada.resourceId,
    reemplazar: entrada.reemplazar,
    tipoEntrega: entrada.tipoEntrega,
    zona: r.zona,
    direccion: entrada.direccion ?? null,
    entregaEstado: "por_preparar",
    items: r.lineas,
    subtotal_bs: r.subtotal,
    descuento_bs: r.descuento,
    envio_bs: r.envio,
    total_bs: r.total,
  });
}

export type EntradaPedidoManual = {
  /** Opcional: si se omite, el pedido queda asignado al cliente genérico «mostrador» (D10). */
  resourceId?: string | null;
  items: Array<{ productoId: string; cantidad: number }>;
  tipoEntrega: "recojo" | "delivery";
  direccion?: string | null;
  /** Solo válido si el cliente es de WhatsApp (`wa:`): permite crear el delivery sin dirección para pedírsela luego. */
  direccionPendiente?: boolean;
  usuario: string;
};

export type ResultadoPedidoManual =
  | { ok: true; pedido: Pedido }
  | { ok: false; motivo: "datos_invalidos" | "stock_insuficiente"; mensaje: string };

/**
 * SOLO PANEL. Crea un pedido manualmente desde el panel (llamada, mostrador, WhatsApp externo).
 * Los montos los calcula el código desde el catálogo vigente; reserva stock en inventario.
 */
export async function crearPedidoManual(tenantId: string, entrada: EntradaPedidoManual): Promise<ResultadoPedidoManual> {
  if (!entrada.usuario.trim()) throw new Error("Crear un pedido manual requiere una persona identificada");

  if (entrada.tipoEntrega === "delivery") {
    let tieneDireccion = Boolean(entrada.direccion?.trim());
    if (!tieneDireccion && entrada.resourceId?.trim()) {
      const [cli] = await db
        .select({ direccion: schema.clientes.direccion })
        .from(schema.clientes)
        .where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, entrada.resourceId.trim())));
      tieneDireccion = Boolean(cli?.direccion?.trim());
    }
    const puedePendiente = Boolean(entrada.direccionPendiente && entrada.resourceId?.trim().startsWith("wa:"));
    if (!tieneDireccion && !puedePendiente) {
      return { ok: false, motivo: "datos_invalidos", mensaje: "Escriba la dirección de entrega." };
    }
  }

  const r = await calcular(tenantId, {
    items: entrada.items,
    entrega: entrada.tipoEntrega,
  });
  if (r.errores.length) {
    return { ok: false, motivo: "datos_invalidos", mensaje: r.errores.join(" ") };
  }
  try {
    const pedido = await guardarPedido(tenantId, {
      resourceId: entrada.resourceId ?? null,
      tipoEntrega: entrada.tipoEntrega,
      zona: r.zona,
      direccion: entrada.direccion ?? null,
      entregaEstado: "por_preparar",
      items: r.lineas,
      subtotal_bs: r.subtotal,
      envio_bs: r.envio,
      total_bs: r.total,
      usuario: entrada.usuario,
    });
    return { ok: true, pedido };
  } catch (e: any) {
    if (e?.name === "StockInsuficiente") {
      return { ok: false, motivo: "stock_insuficiente", mensaje: `Stock insuficiente para ${e.productoId ?? "el producto"}.` };
    }
    throw e;
  }
}

const ENTREGAS_CANCELABLES = new Set(["por_cotizar", "cotizado", "por_preparar", "preparando"]);

export type ResultadoCancelacionExtendido =
  | (Extract<ResultadoCancelacion, { ok: true }> & { deliveryYaPedido?: boolean })
  | Extract<ResultadoCancelacion, { ok: false }>;

/**
 * Cancela un pedido ANTES de ser despachado/entregado (F3 §8).
 * Usa `transicionarPedido` y libera el stock mediante `models/inventario`.
 */
export async function cancelarPedido(
  tenantId: string,
  p: { codigo: string; resourceId?: string | null; motivo: string; usuario: string },
): Promise<ResultadoCancelacionExtendido> {
  const motivo = p.motivo.trim().slice(0, 300) || "Cancelado";
  const codigo = p.codigo.trim().toUpperCase();
  return db.transaction(async (tx) => {
    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
      .for("update");
    if (!ped || (p.resourceId && ped.resourceId !== p.resourceId)) {
      return { ok: false as const, motivo: "no_existe" as const, mensaje: "No se encontró ese pedido.", requierePersona: false };
    }
    if (ped.pedidoEstado === "cancelado") {
      return { ok: false as const, motivo: "ya_cancelado" as const, mensaje: "Ese pedido ya estaba cancelado.", requierePersona: false };
    }
    if (!ENTREGAS_CANCELABLES.has(ped.entregaEstado)) {
      return { ok: false as const, motivo: "ya_despachado" as const, mensaje: "El pedido ya fue despachado o entregado y no puede cancelarse.", requierePersona: true };
    }
    if (p.resourceId && ped.pagoEstado === "pagado") {
      return { ok: false as const, motivo: "ya_pagado" as const, mensaje: "El pedido ya está pagado: no se cancela automáticamente, lo decide una persona del equipo.", requierePersona: true };
    }

    const tr = await transicionarPedido(tx, tenantId, codigo, {
      pedidoEstado: "cancelado",
      usuario: p.usuario,
      nota: motivo,
      accionAuditoria: "pedido_cancelado",
      detalleAuditoria: { motivo, antes: ped.pedidoEstado },
    });
    if (!tr.ok) {
      return { ok: false as const, motivo: "ya_cancelado" as const, mensaje: tr.mensaje, requierePersona: false };
    }

    const ahora = new Date();
    const compsPendientes = await tx
      .update(schema.comprobantes)
      .set({ estado: "rechazado", motivoRechazo: "Pedido cancelado" })
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, codigo), eq(schema.comprobantes.estado, "por_validar")))
      .returning({ id: schema.comprobantes.id });

    // Pasar a rechazada las devoluciones solicitadas o aprobadas (sin emitir devolucion_rechazada).
    await tx
      .update(schema.devoluciones)
      .set({ estado: "rechazada", motivoRechazo: "Pedido cancelado", revisadoPor: p.usuario, revisadoEn: ahora })
      .where(
        and(
          eq(schema.devoluciones.tenantId, tenantId),
          eq(schema.devoluciones.pedidoCodigo, codigo),
          inArray(schema.devoluciones.estado, ["solicitada", "aprobada"]),
        ),
      );

    const cotsPedidas = await tx
      .select({ id: schema.cotizacionesEnvio.id })
      .from(schema.cotizacionesEnvio)
      .where(
        and(
          eq(schema.cotizacionesEnvio.tenantId, tenantId),
          eq(schema.cotizacionesEnvio.pedidoCodigo, codigo),
          eq(schema.cotizacionesEnvio.estado, "pedida"),
        ),
      );
    const deliveryYaPedido = cotsPedidas.length > 0;

    await tx
      .update(schema.cotizacionesEnvio)
      .set({ estado: "cancelada" })
      .where(
        and(
          eq(schema.cotizacionesEnvio.tenantId, tenantId),
          eq(schema.cotizacionesEnvio.pedidoCodigo, codigo),
          notInArray(schema.cotizacionesEnvio.estado, ["pedida", "rechazada", "cancelada"]),
        ),
      );
    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: p.usuario })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.pedidoCodigo, codigo),
          eq(schema.tareasHumanas.estado, "abierto"),
          sql`${schema.tareasHumanas.detalle} is distinct from 'pago_repetido'`,
        ),
      );

    // Restar las unidades ya recibidas en devoluciones (con o sin reintegro de stock).
    const devsRecibidas = await tx
      .select({ id: schema.devoluciones.id })
      .from(schema.devoluciones)
      .where(
        and(
          eq(schema.devoluciones.tenantId, tenantId),
          eq(schema.devoluciones.pedidoCodigo, codigo),
          eq(schema.devoluciones.estado, "recibida"),
        ),
      );
    const recibidoPorProd = new Map<string, number>();
    if (devsRecibidas.length > 0) {
      const lineasRec = await tx
        .select({ productoId: schema.devolucionLineas.productoId, cantidad: schema.devolucionLineas.cantidad })
        .from(schema.devolucionLineas)
        .where(inArray(schema.devolucionLineas.devolucionId, devsRecibidas.map((d) => d.id)));
      for (const l of lineasRec) {
        recibidoPorProd.set(l.productoId, (recibidoPorProd.get(l.productoId) ?? 0) + l.cantidad);
      }
    }

    const items = await tx
      .select()
      .from(schema.pedidoItems)
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));
    const aLiberar = items
      .map((i) => ({
        productoId: i.productoId,
        cantidad: Math.max(0, i.cantidad - (recibidoPorProd.get(i.productoId) ?? 0)),
      }))
      .filter((i) => i.cantidad > 0);
    const { stockRestaurado } =
      aLiberar.length > 0
        ? await liberar(tx, tenantId, aLiberar, {
            referencia: codigo,
            motivo: `cancelado: ${motivo}`,
            usuario: p.usuario,
          })
        : { stockRestaurado: false };

    const pagoPendienteDeRevision = compsPendientes.length > 0;
    if (pagoPendienteDeRevision) {
      await tx.insert(schema.tareasHumanas).values({
        tenantId,
        resourceId: ped.resourceId ?? "sin-cliente",
        motivo: "devolucion",
        pedidoCodigo: codigo,
        resumen: `Pedido ${codigo} cancelado ${p.resourceId ? "por el cliente" : "por el negocio"} con un comprobante por validar: revisar si hubo un pago que reembolsar.`,
      });
    }

    // Solo si lo canceló el negocio: el cliente que cancela ya recibe la respuesta en el chat.
    if (!p.resourceId) {
      await emitirEvento(tx, tenantId, {
        tipo: "pedido_cancelado",
        pedidoCodigo: codigo,
        resourceId: ped.resourceId,
        datos: { motivo: motivo.slice(0, 200), hayPago: pagoPendienteDeRevision || ped.pagoEstado === "pagado" },
      });
    }

    return {
      ok: true as const,
      codigo,
      stockRestaurado,
      ...(pagoPendienteDeRevision ? { pagoPendienteDeRevision: true } : {}),
      ...(deliveryYaPedido ? { deliveryYaPedido: true } : {}),
    };
  });
}

/** Actualiza la dirección de delivery en los pedidos vivos (sin entregar ni cancelar) del cliente. */
export async function actualizarDireccionPedidosActivos(tenantId: string, resourceId: string, direccion: string) {
  await db
    .update(schema.pedidos)
    .set({ direccion })
    .where(
      and(
        eq(schema.pedidos.tenantId, tenantId),
        eq(schema.pedidos.resourceId, resourceId),
        eq(schema.pedidos.tipoEntrega, "delivery"),
        ne(schema.pedidos.pedidoEstado, "cancelado"),
        ne(schema.pedidos.entregaEstado, "entregado"),
      ),
    );
}

/** Todos los pedidos del negocio con sus líneas. */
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
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), inArray(schema.pedidoItems.pedidoCodigo, cabeceras.map((c) => c.codigo))));
  return cabeceras.map((c) => ({
    codigo: c.codigo,
    tenantId: c.tenantId,
    estado: estadoResumenPedido(c),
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

/** Pedidos de este cliente que siguen sin pagar y sin comprobante por validar (se pueden reemplazar o repetir). */
export async function pedidosSinPagarDe(tenantId: string, resourceId: string): Promise<Pedido[]> {
  const cabeceras = await db
    .select()
    .from(schema.pedidos)
    .where(
      and(
        eq(schema.pedidos.tenantId, tenantId),
        eq(schema.pedidos.resourceId, resourceId),
        ne(schema.pedidos.pedidoEstado, "cancelado"),
        inArray(schema.pedidos.pagoEstado, ["pendiente", "rechazado"]),
      ),
    )
    .orderBy(asc(schema.pedidos.numero));
  if (cabeceras.length === 0) return [];
  const items = await db
    .select()
    .from(schema.pedidoItems)
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), inArray(schema.pedidoItems.pedidoCodigo, cabeceras.map((c) => c.codigo))));
  return cabeceras.map((c) => ({
    codigo: c.codigo,
    tenantId: c.tenantId,
    estado: estadoResumenPedido(c),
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

/**
 * Cancela los pedidos pendientes de pago que llevan más de `horas` sin pagarse y devuelve su stock.
 * - Para `pendiente`: cuenta desde `pedidos.creado`.
 * - Para `rechazado`: cuenta desde el último rechazo (`max(comprobantes.revisado_en)`, o `pedidos.creado` si falta).
 * - Un pedido con comprobante `por_validar` NUNCA se vence mientras una persona lo revisa.
 */
export async function liberarReservasVencidas(tenantId: string, horas = horasDeReserva()): Promise<string[]> {
  const limite = new Date(Date.now() - horas * 3600_000);
  const vencidos = await db
    .select({ codigo: schema.pedidos.codigo })
    .from(schema.pedidos)
    .where(
      and(
        eq(schema.pedidos.tenantId, tenantId),
        ne(schema.pedidos.pedidoEstado, "cancelado"),
        inArray(schema.pedidos.pagoEstado, ["pendiente", "rechazado"]),
        sql`(
          (${schema.pedidos.pagoEstado} = 'pendiente' and ${schema.pedidos.creado} < ${limite})
          or (
            ${schema.pedidos.pagoEstado} = 'rechazado'
            and coalesce(
              (select max(c.revisado_en) from comprobantes c where c.tenant_id = ${schema.pedidos.tenantId} and c.pedido_codigo = ${schema.pedidos.codigo}),
              ${schema.pedidos.creado}
            ) < ${limite}
          )
        )`,
      ),
    )
    .orderBy(asc(schema.pedidos.numero));
  if (vencidos.length === 0) return [];
  const liberados: string[] = [];
  for (const v of vencidos) {
    const ok = await db.transaction(async (tx) => {
      // Volver a comprobar el plazo dentro de la transacción, con el pedido bloqueado.
      const [ped] = await tx
        .select({
          codigo: schema.pedidos.codigo,
          pedidoEstado: schema.pedidos.pedidoEstado,
          pagoEstado: schema.pedidos.pagoEstado,
          creado: schema.pedidos.creado,
        })
        .from(schema.pedidos)
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, v.codigo)))
        .for("update");
      if (!ped || ped.pedidoEstado === "cancelado") return false;
      if (ped.pagoEstado !== "pendiente" && ped.pagoEstado !== "rechazado") return false;

      let referencia = ped.creado;
      if (ped.pagoEstado === "rechazado") {
        const [ult] = await tx
          .select({ maxRev: sql<Date | null>`max(${schema.comprobantes.revisadoEn})` })
          .from(schema.comprobantes)
          .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, v.codigo)));
        if (ult?.maxRev) referencia = new Date(ult.maxRev);
      }
      if (referencia.getTime() >= Date.now() - horas * 3600_000) return false;

      return anularPedidoPendiente(tx, tenantId, v.codigo, `reserva vencida (${horas} h sin pagar)`);
    });
    if (ok) liberados.push(v.codigo);
  }
  if (liberados.length) {
    await db.insert(schema.auditoria).values({
      tenantId,
      quien: "sistema",
      accion: "reservas_vencidas",
      entidad: "pedidos",
      entidadId: tenantId,
      detalle: { codigos: liberados, horas },
    });
  }
  return liberados;
}

/** Recorre todos los negocios con pedidos vencidos y libera sus reservas. Un error en uno no detiene a los demás. */
export async function liberarReservasDeTodos(horas = horasDeReserva()): Promise<number> {
  const limite = new Date(Date.now() - horas * 3600_000);
  const filas = await db
    .selectDistinct({ tenantId: schema.pedidos.tenantId })
    .from(schema.pedidos)
    .where(
      and(
        ne(schema.pedidos.pedidoEstado, "cancelado"),
        inArray(schema.pedidos.pagoEstado, ["pendiente", "rechazado"]),
        lt(schema.pedidos.creado, limite),
      ),
    );
  let total = 0;
  for (const { tenantId } of filas) {
    try {
      const liberados = await liberarReservasVencidas(tenantId, horas);
      total += liberados.length;
    } catch (e) {
      console.error(`[pedidos] error al liberar reservas de ${tenantId}:`, e instanceof Error ? e.message : e);
    }
  }
  return total;
}
