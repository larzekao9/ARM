import { asc, eq, sql } from "drizzle-orm";
import { db, schema, siExisteTabla } from "../db";
import { registrarAuditoriaPlataforma } from "./auditoria";
import { marcarCambio } from "./suscripciones";

export type PlanDb = {
  id: string;
  nombre: string;
  precioBs: number;
  maxProductos: number;
  maxConversaciones: number;
  orden: number;
  activo: boolean;
};

const PLANES_DEFECTO: PlanDb[] = [
  { id: "prueba", nombre: "Prueba", precioBs: 0, maxProductos: 100, maxConversaciones: 50, orden: 1, activo: true },
  { id: "basico", nombre: "Básico", precioBs: 199, maxProductos: 500, maxConversaciones: 300, orden: 2, activo: true },
  { id: "pro", nombre: "Pro", precioBs: 499, maxProductos: 5000, maxConversaciones: 1000, orden: 3, activo: true },
];

export async function listarPlanes(soloActivos = false): Promise<PlanDb[]> {
  return siExisteTabla(async () => {
    const q = db.select().from(schema.planes);
    const filas = soloActivos
      ? await q.where(eq(schema.planes.activo, true)).orderBy(asc(schema.planes.orden))
      : await q.orderBy(asc(schema.planes.orden));
    return filas.map((f) => ({
      id: f.id,
      nombre: f.nombre,
      precioBs: Number(f.precioBs),
      maxProductos: f.maxProductos,
      maxConversaciones: f.maxConversaciones,
      orden: f.orden,
      activo: f.activo,
    }));
  }, PLANES_DEFECTO);
}

export async function leerPlan(planId: string): Promise<PlanDb | null> {
  return siExisteTabla(async () => {
    const [f] = await db.select().from(schema.planes).where(eq(schema.planes.id, planId));
    if (!f) return null;
    return {
      id: f.id,
      nombre: f.nombre,
      precioBs: Number(f.precioBs),
      maxProductos: f.maxProductos,
      maxConversaciones: f.maxConversaciones,
      orden: f.orden,
      activo: f.activo,
    };
  }, PLANES_DEFECTO.find((p) => p.id === planId) ?? null);
}

export async function contarNegociosEnPlan(planId: string): Promise<number> {
  return siExisteTabla(async () => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.planId, planId));
    return Number(row?.n ?? 0);
  }, 0);
}

export async function actualizarPlan(
  planId: string,
  datos: { nombre: string; precioBs: number; maxProductos: number; maxConversaciones: number; activo: boolean },
  quien: string,
): Promise<{ negociosAfectados: number }> {
  if (!datos.nombre.trim() || datos.nombre.trim().length > 60) {
    throw new Error("El nombre del plan debe tener entre 1 y 60 caracteres.");
  }
  if (!Number.isFinite(datos.precioBs) || datos.precioBs < 0) {
    throw new Error("El precio debe ser 0 o mayor.");
  }
  if (!Number.isInteger(datos.maxProductos) || datos.maxProductos < 1 || datos.maxProductos > 5000) {
    throw new Error("El máximo de productos debe estar entre 1 y 5.000.");
  }
  if (!Number.isInteger(datos.maxConversaciones) || datos.maxConversaciones < 1) {
    throw new Error("El máximo de conversaciones debe ser mayor a 0.");
  }

  return db.transaction(async (tx) => {
    const [actual] = await tx.select().from(schema.planes).where(eq(schema.planes.id, planId));
    if (!actual) throw new Error(`No existe el plan "${planId}".`);
    await tx
      .update(schema.planes)
      .set({
        nombre: datos.nombre.trim(),
        precioBs: datos.precioBs,
        maxProductos: datos.maxProductos,
        maxConversaciones: datos.maxConversaciones,
        activo: datos.activo,
        actualizado: sql`now()`,
      })
      .where(eq(schema.planes.id, planId));

    const negocios = await tx
      .select({ tenantId: schema.suscripciones.tenantId })
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.planId, planId));
    for (const n of negocios) {
      await marcarCambio(tx, n.tenantId);
    }
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: "editar_plan",
      detalle: { planId, ...datos, negociosAfectados: negocios.length },
    });
    return { negociosAfectados: negocios.length };
  });
}
