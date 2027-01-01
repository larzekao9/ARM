import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema, siExisteTabla } from "../db";
import { registrarAuditoriaPlataforma } from "./auditoria";

const DURACION_SOPORTE_MS = 30 * 60 * 1000;

export async function crearAccesoSoporte(
  adminId: number,
  adminEmail: string,
  tenantId: string,
  motivo: string,
): Promise<{ id: string; expiraEn: Date }> {
  const limpio = motivo.trim();
  if (limpio.length < 10 || limpio.length > 200) {
    throw new Error("El motivo debe tener entre 10 y 200 letras.");
  }
  const id = randomUUID();
  const expiraEn = new Date(Date.now() + DURACION_SOPORTE_MS);
  await db.transaction(async (tx) => {
    await tx.insert(schema.accesosSoporte).values({
      id,
      adminId,
      tenantId,
      motivo: limpio,
      expiraEn,
    });
    await registrarAuditoriaPlataforma(tx, {
      quien: adminEmail,
      accion: "soporte_entrar",
      tenantId,
      detalle: { accesoId: id, motivo: limpio },
    });
  });
  return { id, expiraEn };
}

export async function verificarAccesoSoporte(
  accesoId: string,
  tenantId: string,
): Promise<{ valido: true; expiraEn: Date; adminNombre: string } | { valido: false }> {
  return siExisteTabla(async () => {
    const [row] = await db
      .select({
        id: schema.accesosSoporte.id,
        expiraEn: schema.accesosSoporte.expiraEn,
        adminNombre: schema.cuentasAdmin.nombre,
      })
      .from(schema.accesosSoporte)
      .innerJoin(schema.cuentasAdmin, eq(schema.cuentasAdmin.id, schema.accesosSoporte.adminId))
      .where(
        and(
          eq(schema.accesosSoporte.id, accesoId),
          eq(schema.accesosSoporte.tenantId, tenantId),
          isNull(schema.accesosSoporte.cerradoEn),
          gt(schema.accesosSoporte.expiraEn, sql`now()`),
          eq(schema.cuentasAdmin.activa, true),
        ),
      );
    if (!row) return { valido: false as const };
    return { valido: true as const, expiraEn: row.expiraEn, adminNombre: row.adminNombre };
  }, { valido: false as const });
}

export async function cerrarAccesoSoporte(accesoId: string): Promise<void> {
  await db
    .update(schema.accesosSoporte)
    .set({ cerradoEn: sql`now()` })
    .where(and(eq(schema.accesosSoporte.id, accesoId), isNull(schema.accesosSoporte.cerradoEn)));
}

export async function listarAccesosSoporteNegocio(tenantId: string, limite = 30) {
  return siExisteTabla(async () => {
    return db
      .select({
        id: schema.accesosSoporte.id,
        adminNombre: schema.cuentasAdmin.nombre,
        motivo: schema.accesosSoporte.motivo,
        creado: schema.accesosSoporte.creado,
        expiraEn: schema.accesosSoporte.expiraEn,
        cerradoEn: schema.accesosSoporte.cerradoEn,
      })
      .from(schema.accesosSoporte)
      .innerJoin(schema.cuentasAdmin, eq(schema.cuentasAdmin.id, schema.accesosSoporte.adminId))
      .where(eq(schema.accesosSoporte.tenantId, tenantId))
      .orderBy(desc(schema.accesosSoporte.creado))
      .limit(limite);
  }, []);
}
