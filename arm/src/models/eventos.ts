import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import type { Tx } from "./datos";

/**
 * Cola de salida de eventos del ARM hacia Nova (F2 §7 y §11).
 * Cuando una persona aprueba un pago, cotiza un delivery, avanza un envío o confirma una cita,
 * el ARM deja el evento aquí dentro de la misma transacción. En F4 Kapso/Nova lo consume para avisar al cliente.
 */
export type TipoEventoArm =
  | "envio_cotizado"
  | "pago_aprobado"
  | "pago_rechazado"
  | "pedido_en_camino"
  | "pedido_listo_para_recoger"
  | "pedido_entregado"
  | "cita_confirmada"
  | "devolucion_aprobada";

export async function emitirEventoArm(
  tx: Tx,
  tenantId: string,
  p: {
    tipo: TipoEventoArm;
    resourceId?: string | null;
    pedidoCodigo?: string | null;
    payload?: Record<string, unknown>;
  },
) {
  await tx.insert(schema.eventosArm).values({
    tenantId,
    tipo: p.tipo,
    resourceId: p.resourceId ?? null,
    pedidoCodigo: p.pedidoCodigo ?? null,
    payload: p.payload ?? {},
  });
}

export async function leerEventosArm(tenantId: string, filtros: { tipo?: TipoEventoArm; pedidoCodigo?: string } = {}) {
  const conds = [eq(schema.eventosArm.tenantId, tenantId)];
  if (filtros.tipo) conds.push(eq(schema.eventosArm.tipo, filtros.tipo));
  if (filtros.pedidoCodigo) conds.push(eq(schema.eventosArm.pedidoCodigo, filtros.pedidoCodigo));
  return db
    .select()
    .from(schema.eventosArm)
    .where(and(...conds))
    .orderBy(asc(schema.eventosArm.id));
}
