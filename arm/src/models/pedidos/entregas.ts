import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "../db";
import { deliveryYaPedido } from "./cotizaciones";
import { transicionarPedido } from "./estados";

/**
 * ESTADOS DE ENTREGA (carril Envío, F2 §10). Solo una PERSONA los mueve desde el panel, y solo con el pedido ya `pagado`:
 *   por_cotizar → cotizado → por_preparar → preparando → (recojo) listo_para_recoger | (delivery) en_camino → entregado
 */
export type EntregaEstado = "por_cotizar" | "cotizado" | "por_preparar" | "preparando" | "listo_para_recoger" | "en_camino" | "entregado";

export const ETIQUETA_ENTREGA: Record<EntregaEstado, string> = {
  por_cotizar: "Por cotizar",
  cotizado: "Envío cotizado",
  por_preparar: "Por preparar",
  preparando: "Preparando",
  listo_para_recoger: "Listo para recoger",
  en_camino: "En camino",
  entregado: "Entregado",
};

export function siguienteEntrega(tipoEntrega: string, actual: string): EntregaEstado | null {
  switch (actual) {
    case "cotizado":
    case "por_preparar":
      return "preparando";
    case "preparando":
      return tipoEntrega === "delivery" ? "en_camino" : "listo_para_recoger";
    case "listo_para_recoger":
    case "en_camino":
      return "entregado";
    default:
      return null;
  }
}

export type ResultadoEntrega =
  | { ok: true; estado: EntregaEstado }
  | { ok: false; motivo: "no_existe" | "no_pagado" | "ya_entregado" | "falta_direccion" | "transicion_invalida"; mensaje: string };

/** Avanza UN paso la entrega de un pedido usando `transicionarPedido`. `esperado` evita doble clic. */
export async function avanzarEntrega(tenantId: string, codigo: string, usuario: string, esperado?: string): Promise<ResultadoEntrega> {
  if (!usuario.trim()) throw new Error("Cambiar una entrega requiere una persona identificada");
  return db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
      .for("update");
    if (!p) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe ese pedido." };
    if (p.pagoEstado !== "pagado" || p.pedidoEstado === "cancelado") {
      return { ok: false as const, motivo: "no_pagado" as const, mensaje: "Solo se entrega un pedido con el pago aprobado." };
    }
    if (p.entregaEstado === "entregado") return { ok: false as const, motivo: "ya_entregado" as const, mensaje: "Ese pedido ya fue entregado." };
    if (esperado && esperado !== p.entregaEstado) {
      return { ok: false as const, motivo: "transicion_invalida" as const, mensaje: "Otra persona ya cambió este pedido. Se actualizó la lista." };
    }
    const sig = siguienteEntrega(p.tipoEntrega, p.entregaEstado);
    if (!sig) return { ok: false as const, motivo: "transicion_invalida" as const, mensaje: "Ese estado no se puede avanzar." };
    if (sig === "en_camino" && !(await deliveryYaPedido(tenantId, codigo))) {
      return {
        ok: false as const,
        motivo: "transicion_invalida" as const,
        mensaje: "Antes de enviar: el delivery debe estar cotizado, aceptado por el cliente (y pagado el envío si lo paga la tienda) y pedido a la empresa. Hágalo desde «Deliveries».",
      };
    }
    if (sig === "en_camino" && !p.direccion) {
      return { ok: false as const, motivo: "falta_direccion" as const, mensaje: "Falta la dirección del cliente: pídasela antes de enviar el delivery." };
    }

    const tr = await transicionarPedido(tx, tenantId, codigo, {
      entregaEstado: sig,
      entregadoEn: sig === "entregado" ? new Date() : null,
      ...(sig === "entregado" ? { pedidoEstado: "completado" as const } : {}),
      usuario,
      accionAuditoria: `entrega_${sig}`,
      detalleAuditoria: { antes: p.entregaEstado },
    });
    if (!tr.ok) {
      return { ok: false as const, motivo: "transicion_invalida" as const, mensaje: tr.mensaje };
    }
    return { ok: true as const, estado: sig };
  });
}

/** Pedidos pagados que aún no se entregaron, los más viejos primero, con el nombre y la dirección del cliente. */
export async function entregasPendientes(tenantId: string) {
  const filas = await db
    .select({
      codigo: schema.pedidos.codigo,
      resourceId: schema.pedidos.resourceId,
      tipoEntrega: schema.pedidos.tipoEntrega,
      zona: schema.pedidos.zona,
      direccion: schema.pedidos.direccion,
      entregaEstado: schema.pedidos.entregaEstado,
      totalBs: schema.pedidos.totalBs,
      nombre: schema.clientes.nombre,
    })
    .from(schema.pedidos)
    .leftJoin(schema.clientes, and(eq(schema.clientes.tenantId, schema.pedidos.tenantId), eq(schema.clientes.resourceId, schema.pedidos.resourceId)))
    .where(
      and(
        eq(schema.pedidos.tenantId, tenantId),
        eq(schema.pedidos.pagoEstado, "pagado"),
        ne(schema.pedidos.pedidoEstado, "cancelado"),
        ne(schema.pedidos.entregaEstado, "entregado"),
      ),
    )
    .orderBy(asc(schema.pedidos.numero));
  if (filas.length === 0) return [];
  const codigos = filas.map((f) => f.codigo);
  const items = await db
    .select()
    .from(schema.pedidoItems)
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), inArray(schema.pedidoItems.pedidoCodigo, codigos)));
  const cots = await db
    .select({ pedidoCodigo: schema.cotizacionesEnvio.pedidoCodigo, estado: schema.cotizacionesEnvio.estado })
    .from(schema.cotizacionesEnvio)
    .where(
      and(
        eq(schema.cotizacionesEnvio.tenantId, tenantId),
        inArray(schema.cotizacionesEnvio.pedidoCodigo, codigos),
        ne(schema.cotizacionesEnvio.estado, "cancelada"),
      ),
    )
    .orderBy(asc(schema.cotizacionesEnvio.id));
  const etapa = new Map(cots.map((c) => [c.pedidoCodigo, c.estado]));
  return filas.map((f) => ({
    ...f,
    deliveryEtapa: etapa.get(f.codigo) ?? null,
    items: items.filter((i) => i.pedidoCodigo === f.codigo).map((i) => `${i.cantidad} × ${i.nombre}`),
  }));
}
