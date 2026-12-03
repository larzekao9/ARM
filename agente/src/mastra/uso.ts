import { and, eq, gte, sql } from "drizzle-orm";
import { dbNova as db, schemaNova as schema } from "./db";

/** Registro de uso del modelo por mensaje (RF-09). Nunca guarda texto del cliente. Si falla el registro, la conversación sigue. */

export type RegistroUso = {
  tenantId: string;
  origen: "agente" | "atajo" | "codigo" | "vision" | "audio";
  modelo?: string | null;
  nivel?: "rapido" | "completo" | null;
  ms?: number;
  tokensEntrada?: number;
  tokensSalida?: number;
  herramientas?: string[];
  reintentosGuardia?: number;
  cortada?: boolean;
  ok?: boolean;
};

/** Tokens de la respuesta del agente, sin importar cómo los nombre la versión (inputTokens/promptTokens). */
export function tokensDe(r: unknown): { entrada: number; salida: number } {
  const u = (r as { usage?: Record<string, unknown> } | null)?.usage ?? {};
  const n = (...claves: string[]) => claves.map((k) => Number(u[k])).find((x) => Number.isFinite(x) && x > 0) ?? 0;
  return { entrada: n("inputTokens", "promptTokens"), salida: n("outputTokens", "completionTokens") };
}

/** Herramientas usadas en el turno (solo nombres). */
export function herramientasDe(r: unknown): string[] {
  const pasos = (r as { steps?: Array<{ toolResults?: Array<{ payload?: { toolName?: string } }> }> } | null)?.steps ?? [];
  return [...new Set(pasos.flatMap((p) => (p.toolResults ?? []).map((t) => t.payload?.toolName).filter((x): x is string => !!x)))];
}

export async function registrarUso(u: RegistroUso): Promise<void> {
  try {
    await db.insert(schema.usoModelo).values({
      tenantId: u.tenantId,
      origen: u.origen,
      modelo: u.modelo ?? null,
      nivel: u.nivel ?? null,
      ms: Math.round(u.ms ?? 0),
      tokensEntrada: u.tokensEntrada ?? 0,
      tokensSalida: u.tokensSalida ?? 0,
      herramientas: u.herramientas ?? [],
      reintentosGuardia: u.reintentosGuardia ?? 0,
      cortada: u.cortada ? 1 : 0,
      ok: u.ok === false ? 0 : 1,
    });
  } catch (e) {
    console.warn(`[uso] no se pudo registrar: ${(e as Error).message}`);
  }
}

export type ResumenUso = { mensajes: number; atajos: number; conModelo: number; tokensEntrada: number; tokensSalida: number; msPromedio: number; cortadas: number; fallidos: number };

/** Resumen de los últimos `dias` días de un negocio. */
export async function resumenDeUso(tenantId: string, dias = 30): Promise<ResumenUso> {
  const desde = new Date(Date.now() - dias * 86_400_000);
  const [r] = await db
    .select({
      mensajes: sql<number>`count(*)::int`,
      atajos: sql<number>`count(*) filter (where ${schema.usoModelo.origen} in ('atajo','codigo'))::int`,
      conModelo: sql<number>`count(*) filter (where ${schema.usoModelo.origen} = 'agente')::int`,
      tokensEntrada: sql<number>`coalesce(sum(${schema.usoModelo.tokensEntrada}),0)::int`,
      tokensSalida: sql<number>`coalesce(sum(${schema.usoModelo.tokensSalida}),0)::int`,
      msPromedio: sql<number>`coalesce(avg(${schema.usoModelo.ms}) filter (where ${schema.usoModelo.origen} = 'agente'),0)::int`,
      cortadas: sql<number>`coalesce(sum(${schema.usoModelo.cortada}),0)::int`,
      fallidos: sql<number>`count(*) filter (where ${schema.usoModelo.ok} = 0)::int`,
    })
    .from(schema.usoModelo)
    .where(and(eq(schema.usoModelo.tenantId, tenantId), gte(schema.usoModelo.creado, desde)));
  return r;
}
