import { and, asc, eq, isNull } from "drizzle-orm";
import { crearCredencialApi } from "./api-arm";
import { db, schema } from "./db";

/**
 * Apoyo del simulador de chat del agente (solo desarrollo; ver `controllers/dev-simulador.ts`).
 * Lista los negocios del ARM y emite una credencial de API de corta vida para el negocio elegido.
 */

export const NOMBRE_CREDENCIAL_SIMULADOR = "Simulador de chat";

export type NegocioDev = { tenantId: string; nombre: string; estado: string };

export async function listarNegociosDev(): Promise<NegocioDev[]> {
  return db
    .select({ tenantId: schema.negocios.tenantId, nombre: schema.negocios.nombre, estado: schema.negocios.estado })
    .from(schema.negocios)
    .orderBy(asc(schema.negocios.nombre), asc(schema.negocios.tenantId));
}

/**
 * Emite una credencial nueva para el negocio y revoca las anteriores del simulador (así no se acumulan).
 * Devuelve `null` si el negocio no existe.
 */
export async function emitirCredencialSimulador(
  tenantId: string,
): Promise<{ tenantId: string; nombre: string; clave: string; prefijo: string } | null> {
  const [negocio] = await db
    .select({ tenantId: schema.negocios.tenantId, nombre: schema.negocios.nombre })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, tenantId))
    .limit(1);
  if (!negocio) return null;

  await db
    .update(schema.credencialesApiArm)
    .set({ revocadaEn: new Date() })
    .where(
      and(
        eq(schema.credencialesApiArm.tenantId, tenantId),
        eq(schema.credencialesApiArm.nombre, NOMBRE_CREDENCIAL_SIMULADOR),
        isNull(schema.credencialesApiArm.revocadaEn),
      ),
    );

  const cred = await crearCredencialApi(tenantId, { nombre: NOMBRE_CREDENCIAL_SIMULADOR });
  return { tenantId: negocio.tenantId, nombre: negocio.nombre, clave: cred.clave, prefijo: cred.prefijo };
}
