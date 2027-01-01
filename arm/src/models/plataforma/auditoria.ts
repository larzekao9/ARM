import { desc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "../db";

export type EntradaAuditoriaPlataforma = {
  quien: string;
  accion: string;
  tenantId?: string | null;
  detalle?: Record<string, unknown>;
};

export async function registrarAuditoriaPlataforma(
  tx: Tx | typeof db,
  e: EntradaAuditoriaPlataforma,
): Promise<void> {
  await tx.insert(schema.auditoriaPlataforma).values({
    quien: e.quien,
    accion: e.accion,
    tenantId: e.tenantId ?? null,
    detalle: e.detalle ?? {},
  });
}

export async function listarAuditoriaPlataforma(tenantId?: string, limite = 50) {
  const q = db.select().from(schema.auditoriaPlataforma);
  if (tenantId) {
    return q
      .where(eq(schema.auditoriaPlataforma.tenantId, tenantId))
      .orderBy(desc(schema.auditoriaPlataforma.creado))
      .limit(limite);
  }
  return q.orderBy(desc(schema.auditoriaPlataforma.creado)).limit(limite);
}
