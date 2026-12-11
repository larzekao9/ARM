import { schema } from "../db";
import type { TxPedido } from "./historial";

/**
 * Cliente genérico «mostrador» (D10 — docs/plan-modulos-arm.md).
 * Los pedidos sin cliente identificado (por ejemplo una llamada o mostrador) quedan asociados a este cliente.
 * Se crea automáticamente una sola vez por negocio.
 */
export const RESOURCE_MOSTRADOR = "mostrador";

export async function asegurarClienteMostrador(tx: TxPedido, tenantId: string): Promise<string> {
  await tx
    .insert(schema.clientes)
    .values({ tenantId, resourceId: RESOURCE_MOSTRADOR, nombre: "Mostrador" })
    .onConflictDoNothing({ target: [schema.clientes.tenantId, schema.clientes.resourceId] });
  return RESOURCE_MOSTRADOR;
}
