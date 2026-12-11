import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "../db";

export type TxPedido = Pick<typeof db, "select" | "insert" | "update" | "delete">;

/**
 * Historial de cambios de estado de un pedido en sus tres carriles (F2 §10):
 *   - `pedido`: creado → confirmado → completado · cancelado
 *   - `pago`:   pendiente → por_validar → pagado · rechazado → reembolsado
 *   - `envio`:  por_cotizar → cotizado → por_preparar → preparando → listo_para_recoger | en_camino → entregado
 */
export type CarrilPedido = "pedido" | "pago" | "envio";

export async function registrarHistorial(
  tx: TxPedido,
  tenantId: string,
  p: {
    pedidoCodigo: string;
    carril: CarrilPedido;
    estadoAnterior?: string | null;
    estadoNuevo: string;
    usuario?: string;
    nota?: string | null;
  },
) {
  await tx.insert(schema.historialPedido).values({
    tenantId,
    pedidoCodigo: p.pedidoCodigo,
    carril: p.carril,
    estadoAnterior: p.estadoAnterior ?? null,
    estadoNuevo: p.estadoNuevo,
    usuario: p.usuario ?? "sistema",
    nota: p.nota ?? null,
  });
}

export async function leerHistorialPedido(tenantId: string, pedidoCodigo: string) {
  return db
    .select()
    .from(schema.historialPedido)
    .where(and(eq(schema.historialPedido.tenantId, tenantId), eq(schema.historialPedido.pedidoCodigo, pedidoCodigo)))
    .orderBy(asc(schema.historialPedido.id));
}
