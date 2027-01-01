import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { secretoDe } from "./eventos-salida";

/**
 * Escritor único y lecturas de `conversaciones_canal` (bandeja de atención humana, D5/D9).
 * Solo guarda resúmenes enmascarados; los mensajes completos se consultan al agente por HTTP firmado.
 */

export type EstadoConversacionCanal = "agente" | "pide_persona" | "tomada";
export type AutorConversacionCanal = "cliente" | "agente" | "persona" | "sistema";

export type EntradaAvisoConversacion = {
  conversacionId: string;
  resourceId: string;
  nombre?: string | null;
  estado: EstadoConversacionCanal;
  tomadaPor?: string | null;
  ultimoAutor: AutorConversacionCanal;
  vistaPrevia: string;
  ultimoEn: string;
  pidePersona?: boolean;
  motivo?: string | null;
};

export async function avisarConversacion(
  tenantId: string,
  entrada: EntradaAvisoConversacion,
): Promise<{ ok: true }> {
  const conversacionId = entrada.conversacionId.trim().slice(0, 120);
  const resourceId = entrada.resourceId.trim().slice(0, 200);
  const nombre = entrada.nombre?.trim().slice(0, 120) || null;
  const tomadaPor = entrada.tomadaPor?.trim().slice(0, 120) || null;
  const vistaPrevia = (entrada.vistaPrevia || "").trim().slice(0, 120);
  const ultimoEn = new Date(entrada.ultimoEn);
  const fechaValida = Number.isNaN(ultimoEn.getTime()) ? new Date() : ultimoEn;
  const pidePersona = entrada.pidePersona ?? entrada.estado === "pide_persona";
  const motivo = entrada.motivo?.trim().slice(0, 200) || null;
  const sumaNoLeido = entrada.ultimoAutor === "cliente" ? 1 : 0;

  await db
    .insert(schema.conversacionesCanal)
    .values({
      tenantId,
      conversacionId,
      resourceId,
      nombre,
      estado: entrada.estado,
      tomadaPor,
      ultimoAutor: entrada.ultimoAutor,
      vistaPrevia,
      ultimoEn: fechaValida,
      pidePersona,
      motivo,
      noLeidos: sumaNoLeido,
      actualizado: new Date(),
    })
    .onConflictDoUpdate({
      target: [schema.conversacionesCanal.tenantId, schema.conversacionesCanal.conversacionId],
      set: {
        resourceId,
        nombre: nombre !== null ? nombre : sql`coalesce(${schema.conversacionesCanal.nombre}, ${nombre})`,
        estado: entrada.estado,
        tomadaPor: entrada.estado === "tomada" ? tomadaPor : null,
        ultimoAutor: entrada.ultimoAutor,
        vistaPrevia,
        ultimoEn: fechaValida,
        pidePersona,
        motivo: motivo ?? sql`${schema.conversacionesCanal.motivo}`,
        noLeidos:
          sumaNoLeido > 0
            ? sql`${schema.conversacionesCanal.noLeidos} + 1`
            : entrada.ultimoAutor === "persona"
              ? 0
              : sql`${schema.conversacionesCanal.noLeidos}`,
        actualizado: new Date(),
      },
    });

  return { ok: true };
}

export async function marcarLeida(tenantId: string, conversacionId: string): Promise<void> {
  await db
    .update(schema.conversacionesCanal)
    .set({ noLeidos: 0, actualizado: new Date() })
    .where(
      and(
        eq(schema.conversacionesCanal.tenantId, tenantId),
        eq(schema.conversacionesCanal.conversacionId, conversacionId),
      ),
    );
}

export async function actualizarEstadoConversacion(
  tenantId: string,
  conversacionId: string,
  p: { estado: EstadoConversacionCanal; tomadaPor?: string | null; pidePersona?: boolean },
): Promise<void> {
  await db
    .update(schema.conversacionesCanal)
    .set({
      estado: p.estado,
      tomadaPor: p.estado === "tomada" ? (p.tomadaPor ?? null) : null,
      pidePersona: p.pidePersona ?? p.estado === "pide_persona",
      noLeidos: p.estado === "tomada" ? 0 : undefined,
      actualizado: new Date(),
    })
    .where(
      and(
        eq(schema.conversacionesCanal.tenantId, tenantId),
        eq(schema.conversacionesCanal.conversacionId, conversacionId),
      ),
    );
}

export async function listarConversaciones(
  tenantId: string,
  filtros: { estado?: string; tomadaPor?: string; q?: string; limite?: number } = {},
) {
  const limite = Math.min(Math.max(filtros.limite ?? 50, 1), 200);
  const filas = await db
    .select()
    .from(schema.conversacionesCanal)
    .where(eq(schema.conversacionesCanal.tenantId, tenantId))
    .orderBy(desc(schema.conversacionesCanal.pidePersona), desc(schema.conversacionesCanal.ultimoEn))
    .limit(limite);

  const q = (filtros.q ?? "").trim().toLowerCase();
  return filas.filter((f) => {
    if (filtros.estado && f.estado !== filtros.estado) return false;
    if (filtros.tomadaPor && f.tomadaPor !== filtros.tomadaPor) return false;
    if (q) {
      const blob = `${f.nombre ?? ""} ${f.resourceId} ${f.vistaPrevia} ${f.motivo ?? ""}`.toLowerCase();
      if (!blob.includes(q)) return false;
    }
    return true;
  });
}

export async function obtenerConversacion(tenantId: string, conversacionId: string) {
  const [fila] = await db
    .select()
    .from(schema.conversacionesCanal)
    .where(
      and(
        eq(schema.conversacionesCanal.tenantId, tenantId),
        eq(schema.conversacionesCanal.conversacionId, conversacionId),
      ),
    );
  return fila ?? null;
}

export async function contarPidenPersona(tenantId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.conversacionesCanal)
    .where(
      and(
        eq(schema.conversacionesCanal.tenantId, tenantId),
        eq(schema.conversacionesCanal.pidePersona, true),
      ),
    );
  return Number(row?.n ?? 0);
}

export async function leerDestinoAgente(
  tenantId: string,
): Promise<{ urlApi: string; secreto: string } | null> {
  const [dest] = await db
    .select({
      url: schema.destinosEventosArm.url,
      urlApi: schema.destinosEventosArm.urlApi,
      secreto: schema.destinosEventosArm.secreto,
      activo: schema.destinosEventosArm.activo,
    })
    .from(schema.destinosEventosArm)
    .where(eq(schema.destinosEventosArm.tenantId, tenantId));
  if (!dest || !dest.activo) return null;
  let base = dest.urlApi?.trim() || "";
  if (!base) {
    try {
      base = new URL(dest.url).origin;
    } catch {
      return null;
    }
  }
  return { urlApi: base.replace(/\/+$/, ""), secreto: secretoDe(dest) };
}
