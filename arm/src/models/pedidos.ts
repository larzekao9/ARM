import { and, eq, sql } from "drizzle-orm";
import { PedidoInvalido, SIN_CONTROL_STOCK, hayControlDeStock, redondear, type Cotizacion, type EntradaCotizarCarrito, type EntradaCrearPedido, type ItemPedido, type Pedido, type ResultadoCancelacion } from "@nova/contrato";
import { guardarPedido, leerCatalogo, leerTarifas } from "./datos";
import { db, schema } from "./db";
import { registrarHistorial } from "./historial";
import { cargarNegocio } from "./negocio";

/**
 * Pedidos del ARM: AQUÍ se calculan precios, subtotal, envío y total (regla 2). Quien llama (Nova) solo dice QUÉ productos y
 * cuántas unidades, cómo se entrega y a qué zona; nunca manda montos. Los precios salen del catálogo vigente y el costo de envío de las zonas.
 * El delivery es de una empresa externa: SIEMPRE se cotiza, y DESPUÉS de pagar el pedido (ver `cotizaciones.ts`). El pedido lleva solo productos:
 * envío 0 y total = subtotal. La zona y `deliveryExterno` que mande quien llama se ignoran.
 */

type Entrada = {
  items: Array<{ productoId: string; cantidad: number }>;
  entrega: "recojo" | "delivery";
  zona?: string | null;
  deliveryExterno?: boolean;
};

async function calcular(tenantId: string, entrada: Entrada) {
  const [catalogo, tarifas, negocio] = await Promise.all([leerCatalogo(tenantId), leerTarifas(tenantId), cargarNegocio(tenantId)]);
  const errores: string[] = [];
  const lineas: ItemPedido[] = [];
  for (const it of entrada.items) {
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
    lineas.push({ productoId: p.id, nombre: p.nombre, cantidad: it.cantidad, precio_unitario_bs: p.precio_bs, subtotal_bs: redondear(p.precio_bs * it.cantidad) });
  }
  const envio = 0;
  const zona = null as string | null;
  let envioPorCotizar = false;
  if (entrada.entrega === "delivery") {
    if (negocio.entrega?.delivery === false) errores.push("Este negocio no hace delivery: solo recojo en tienda.");
    else envioPorCotizar = true;
  }
  const subtotal = redondear(lineas.reduce((s, l) => s + l.subtotal_bs, 0));
  return { errores, lineas, subtotal, envio, zona, total: redondear(subtotal + envio), moneda: tarifas.moneda, envioPorCotizar };
}

export async function cotizarCarritoDe(tenantId: string, entrada: EntradaCotizarCarrito): Promise<Cotizacion> {
  const r = await calcular(tenantId, entrada);
  if (r.errores.length) return { ok: false, errores: r.errores };
  // Delivery: el envío se cotiza después del pago y no forma parte de este total.
  if (r.envioPorCotizar) {
    return { ok: true, subtotal_bs: r.subtotal, envio_bs: null, total_bs: r.subtotal, zona: null, moneda: r.moneda, envioPorCotizar: true };
  }
  return { ok: true, subtotal_bs: r.subtotal, envio_bs: r.envio, total_bs: r.total, zona: r.zona, moneda: r.moneda, envioPorCotizar: false };
}

/** Crea el pedido con los montos calculados AQUÍ. Lanza `PedidoInvalido` (datos) o `StockInsuficiente` (otro cliente se llevó el stock). */
export async function crearPedidoDe(tenantId: string, entrada: EntradaCrearPedido): Promise<Pedido> {
  const r = await calcular(tenantId, {
    items: entrada.items,
    entrega: entrada.tipoEntrega,
    zona: entrada.zona,
    deliveryExterno: entrada.deliveryExterno,
  });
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
    envio_bs: r.envio,
    total_bs: r.total,
  });
}

export type { ResultadoCancelacion };

const ENTREGAS_CANCELABLES = new Set(["por_cotizar", "cotizado", "por_preparar", "preparando"]);

/**
 * Cancela un pedido ANTES de ser despachado/entregado (F3 §8).
 * Si lo pide un cliente (`resourceId`): solo puede cancelar SUS pedidos y NUNCA uno ya pagado (`ya_pagado`: no se cancela,
 * una persona decide; ver «cancelar pedido» del cliente en Nova). El dueño (sin `resourceId`) conserva su comportamiento.
 * Un pedido pendiente de pago o por validar sí se cancela: devuelve el stock reservado (movimiento `liberacion`),
 * cancela cotizaciones/tareas abiertas y deja rastro en `historial_pedido` y `auditoria`.
 * Si había un comprobante por validar, queda sin efecto y se abre una tarea humana para revisar si hubo dinero que devolver.
 */
export async function cancelarPedido(
  tenantId: string,
  p: { codigo: string; resourceId?: string | null; motivo: string; usuario: string },
): Promise<ResultadoCancelacion> {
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
    if (ped.pedidoEstado === "cancelado" || ped.estado === "cancelado") {
      return { ok: false as const, motivo: "ya_cancelado" as const, mensaje: "Ese pedido ya estaba cancelado.", requierePersona: false };
    }
    if (!ENTREGAS_CANCELABLES.has(ped.entregaEstado)) {
      return { ok: false as const, motivo: "ya_despachado" as const, mensaje: "El pedido ya fue despachado o entregado y no puede cancelarse.", requierePersona: true };
    }
    if (p.resourceId && (ped.pagoEstado === "pagado" || ped.estado === "pagado")) {
      return { ok: false as const, motivo: "ya_pagado" as const, mensaje: "El pedido ya está pagado: no se cancela automáticamente, lo decide una persona del equipo.", requierePersona: true };
    }

    await tx
      .update(schema.pedidos)
      .set({ estado: "cancelado", pedidoEstado: "cancelado" })
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)));

    // Un comprobante que estaba por validar queda sin efecto (nadie debe aprobar el pago de un pedido cancelado).
    const compsPendientes = await tx
      .update(schema.comprobantes)
      .set({ estado: "rechazado", motivoRechazo: "Pedido cancelado" })
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, codigo), eq(schema.comprobantes.estado, "por_validar")))
      .returning({ id: schema.comprobantes.id });

    await tx
      .update(schema.cotizacionesEnvio)
      .set({ estado: "cancelada" })
      .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, codigo), eq(schema.cotizacionesEnvio.estado, "pendiente")));
    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor: p.usuario })
      .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, codigo), eq(schema.tareasHumanas.estado, "abierto")));

    const items = await tx
      .select()
      .from(schema.pedidoItems)
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));
    let stockRestaurado = false;
    for (const i of [...items].sort((a, b) => a.productoId.localeCompare(b.productoId))) {
      const [r] = await tx
        .update(schema.productos)
        .set({
          stock: sql`case when ${schema.productos.stock} >= ${SIN_CONTROL_STOCK} then ${schema.productos.stock} else ${schema.productos.stock} + ${i.cantidad} end`,
        })
        .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, i.productoId)))
        .returning({ stock: schema.productos.stock });
      if (r && hayControlDeStock(r.stock)) {
        stockRestaurado = true;
        await tx.insert(schema.movimientosStock).values({
          tenantId,
          productoId: i.productoId,
          tipo: "liberacion",
          cantidad: i.cantidad,
          stockDespues: r.stock,
          referencia: codigo,
          motivo: `cancelado: ${motivo}`,
          usuario: p.usuario,
        });
      }
    }

    await registrarHistorial(tx, tenantId, {
      pedidoCodigo: codigo,
      carril: "pedido",
      estadoAnterior: ped.pedidoEstado,
      estadoNuevo: "cancelado",
      usuario: p.usuario,
      nota: motivo,
    });
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: p.usuario,
      accion: "pedido_cancelado",
      entidad: "pedido",
      entidadId: codigo,
      detalle: { motivo, antes: ped.pedidoEstado },
    });

    const pagoPendienteDeRevision = compsPendientes.length > 0;
    if (pagoPendienteDeRevision) {
      // Tarea operativa (no silencia a Nova): una persona revisa si el cliente llegó a pagar y hay que devolver dinero.
      await tx.insert(schema.tareasHumanas).values({
        tenantId,
        resourceId: ped.resourceId ?? "sin-cliente",
        motivo: "otro",
        pedidoCodigo: codigo,
        silenciaAgente: false,
        resumen: `Pedido ${codigo} cancelado por el cliente con un comprobante por validar: revisar si hubo un pago que reembolsar.`,
      });
    }

    return { ok: true as const, codigo, stockRestaurado, ...(pagoPendienteDeRevision ? { pagoPendienteDeRevision: true } : {}) };
  });
}
