import { and, eq } from "drizzle-orm";
import type { PagoEstado, PedidoEstado } from "@nova/contrato";
import type { EntregaEstado } from "./entregas";
import { schema } from "../db";
import { emitirEvento, tipoDeTransicion } from "../eventos-salida";
import { registrarHistorial, type TxPedido } from "./historial";

/**
 * Máquina de estados única para los tres carriles de un pedido (Fase 3 · docs/plan-modulos-arm.md).
 * Toda transición pasa por `transicionarPedido`, que valida la transición, actualiza `pedidos`,
 * guarda el historial en `historial_pedido` y registra la auditoría dentro de la misma transacción.
 */

const TRANSICIONES_PEDIDO: Record<PedidoEstado, ReadonlySet<PedidoEstado>> = {
  creado: new Set(["confirmado", "cancelado"]),
  confirmado: new Set(["completado", "cancelado"]),
  completado: new Set(),
  cancelado: new Set(),
};

const TRANSICIONES_PAGO: Record<PagoEstado, ReadonlySet<PagoEstado>> = {
  pendiente: new Set(["por_validar", "pagado"]),
  por_validar: new Set(["pagado", "rechazado"]),
  rechazado: new Set(["por_validar", "pagado"]),
  pagado: new Set(["reembolsado"]),
  reembolsado: new Set(),
};

const TRANSICIONES_ENTREGA: Record<EntregaEstado, ReadonlySet<EntregaEstado>> = {
  por_cotizar: new Set(["cotizado", "por_preparar", "en_camino"]),
  cotizado: new Set(["por_preparar", "preparando", "en_camino"]),
  por_preparar: new Set(["preparando", "en_camino"]),
  preparando: new Set(["listo_para_recoger", "en_camino"]),
  listo_para_recoger: new Set(["entregado"]),
  en_camino: new Set(["entregado"]),
  entregado: new Set(),
};

export function transicionPedidoValida(desde: string, hacia: PedidoEstado): boolean {
  return TRANSICIONES_PEDIDO[desde as PedidoEstado]?.has(hacia) ?? false;
}

export function transicionPagoValida(desde: string, hacia: PagoEstado): boolean {
  return TRANSICIONES_PAGO[desde as PagoEstado]?.has(hacia) ?? false;
}

export function transicionEntregaValida(desde: string, hacia: EntregaEstado): boolean {
  return TRANSICIONES_ENTREGA[desde as EntregaEstado]?.has(hacia) ?? false;
}

/**
 * Estado resumido derivado únicamente de `pedidoEstado` + `pagoEstado` (sin columna `estado` legada).
 * Útil para etiquetas en el panel y compatibilidad del DTO `Pedido`.
 */
export function estadoResumenPedido(p: { pedidoEstado: string; pagoEstado: string }): string {
  if (p.pedidoEstado === "cancelado") return "cancelado";
  return p.pagoEstado;
}

export type CambioEstadoPedido = {
  pedidoEstado?: PedidoEstado;
  pagoEstado?: PagoEstado;
  entregaEstado?: EntregaEstado;
  pagadoEn?: Date | null;
  entregadoEn?: Date | null;
  usuario: string;
  nota?: string | null;
  notaPedido?: string | null;
  notaPago?: string | null;
  notaEnvio?: string | null;
  accionAuditoria?: string;
  detalleAuditoria?: Record<string, unknown>;
  /** Por defecto `true`. Solo omitir si el llamador ya registra la auditoría en la misma transacción. */
  auditar?: boolean;
};

export type ResultadoTransicion =
  | {
      ok: true;
      cambiado: boolean;
      antes: { pedidoEstado: string; pagoEstado: string; entregaEstado: string };
      despues: { pedidoEstado: string; pagoEstado: string; entregaEstado: string };
    }
  | { ok: false; motivo: "no_existe" | "transicion_invalida"; mensaje: string };

/**
 * Función única para cambiar estados de un pedido en sus tres carriles (`pedido`, `pago`, `envio`).
 * Valida cada transición, actualiza la fila en `pedidos`, escribe `historial_pedido` y registra `auditoria`
 * en la misma transacción.
 */
export async function transicionarPedido(
  tx: TxPedido,
  tenantId: string,
  codigo: string,
  cambio: CambioEstadoPedido,
): Promise<ResultadoTransicion> {
  const usuario = cambio.usuario.trim() || "sistema";
  const [ped] = await tx
    .select()
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
    .for("update");

  if (!ped) {
    return { ok: false, motivo: "no_existe", mensaje: "No existe ese pedido." };
  }

  const antes = {
    pedidoEstado: ped.pedidoEstado,
    pagoEstado: ped.pagoEstado,
    entregaEstado: ped.entregaEstado,
  };

  const cambiosCol: Partial<typeof schema.pedidos.$inferInsert> = {};
  const historialPendiente: Array<{ carril: "pedido" | "pago" | "envio"; estadoAnterior: string; estadoNuevo: string; nota: string | null }> = [];

  if (cambio.pedidoEstado && cambio.pedidoEstado !== ped.pedidoEstado) {
    if (!transicionPedidoValida(ped.pedidoEstado, cambio.pedidoEstado)) {
      return {
        ok: false,
        motivo: "transicion_invalida",
        mensaje: `No se puede pasar el pedido de "${ped.pedidoEstado}" a "${cambio.pedidoEstado}".`,
      };
    }
    cambiosCol.pedidoEstado = cambio.pedidoEstado;
    historialPendiente.push({
      carril: "pedido",
      estadoAnterior: ped.pedidoEstado,
      estadoNuevo: cambio.pedidoEstado,
      nota: cambio.notaPedido ?? cambio.nota ?? null,
    });
  }

  if (cambio.pagoEstado && cambio.pagoEstado !== ped.pagoEstado) {
    if (!transicionPagoValida(ped.pagoEstado, cambio.pagoEstado)) {
      return {
        ok: false,
        motivo: "transicion_invalida",
        mensaje: `No se puede pasar el pago de "${ped.pagoEstado}" a "${cambio.pagoEstado}".`,
      };
    }
    cambiosCol.pagoEstado = cambio.pagoEstado;
    historialPendiente.push({
      carril: "pago",
      estadoAnterior: ped.pagoEstado,
      estadoNuevo: cambio.pagoEstado,
      nota: cambio.notaPago ?? cambio.nota ?? null,
    });
  }

  if (cambio.entregaEstado && cambio.entregaEstado !== ped.entregaEstado) {
    if (!transicionEntregaValida(ped.entregaEstado, cambio.entregaEstado)) {
      return {
        ok: false,
        motivo: "transicion_invalida",
        mensaje: `No se puede pasar la entrega de "${ped.entregaEstado}" a "${cambio.entregaEstado}".`,
      };
    }
    cambiosCol.entregaEstado = cambio.entregaEstado;
    historialPendiente.push({
      carril: "envio",
      estadoAnterior: ped.entregaEstado,
      estadoNuevo: cambio.entregaEstado,
      nota: cambio.notaEnvio ?? cambio.nota ?? null,
    });
  }

  if (cambio.pagadoEn !== undefined) cambiosCol.pagadoEn = cambio.pagadoEn;
  if (cambio.entregadoEn !== undefined) cambiosCol.entregadoEn = cambio.entregadoEn;

  if (Object.keys(cambiosCol).length === 0) {
    return { ok: true, cambiado: false, antes, despues: antes };
  }

  await tx
    .update(schema.pedidos)
    .set(cambiosCol)
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)));

  for (const h of historialPendiente) {
    await registrarHistorial(tx, tenantId, {
      pedidoCodigo: codigo,
      carril: h.carril,
      estadoAnterior: h.estadoAnterior,
      estadoNuevo: h.estadoNuevo,
      usuario,
      nota: h.nota,
    });
    const tipoEvento = tipoDeTransicion(h.carril, h.estadoNuevo);
    if (tipoEvento) {
      await emitirEvento(tx, tenantId, {
        tipo: tipoEvento,
        pedidoCodigo: codigo,
        resourceId: ped.resourceId,
        datos: {
          totalBs: ped.totalBs,
          tipoEntrega: ped.tipoEntrega,
          ...(tipoEvento === "pago_rechazado" && h.nota ? { motivo: h.nota.slice(0, 200) } : {}),
        },
      });
    }
  }

  const despues = {
    pedidoEstado: cambiosCol.pedidoEstado ?? ped.pedidoEstado,
    pagoEstado: cambiosCol.pagoEstado ?? ped.pagoEstado,
    entregaEstado: cambiosCol.entregaEstado ?? ped.entregaEstado,
  };

  if (cambio.auditar !== false) {
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: cambio.accionAuditoria ?? "pedido_estado_actualizado",
      entidad: "pedido",
      entidadId: codigo,
      detalle: {
        antes,
        despues,
        ...(cambio.nota ? { nota: cambio.nota } : {}),
        ...(cambio.detalleAuditoria ?? {}),
      },
    });
  }

  return { ok: true, cambiado: true, antes, despues };
}
