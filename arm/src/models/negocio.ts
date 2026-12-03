import { asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { plantillaDe } from "@nova/comun/rubros";

import type { Negocio, NegocioDisponible, Ubicacion } from "@nova/contrato";
export type { AgenteConfig, EstiloAgente, MetodoPago, Negocio, Ubicacion } from "@nova/contrato";

/** Configuración del negocio (nombre del agente, tono, pagos, políticas) desde Postgres. */
export async function cargarNegocio(tenantId: string): Promise<Negocio> {
  const [fila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!fila) throw new Error(`No existe el negocio "${tenantId}". ¿Corriste npm run db:seed?`);
  const config = fila.config as Negocio;
  // Los sinónimos del rubro se suman a los del negocio; si chocan, mandan los del negocio.
  const sinonimos = { ...plantillaDe(config.negocio?.rubro, config.plantilla).sinonimos, ...(config.sinonimos ?? {}) };
  return { ...config, sinonimos, ubicacion: (fila.ubicacion as Ubicacion | null) ?? null, estado: fila.estado };
}

/** Negocios con el agente ya publicado (los que un cliente puede elegir en el chat). */
export async function listarNegociosDisponibles(): Promise<NegocioDisponible[]> {
  const filas = await db.select({ tenantId: schema.negocios.tenantId, nombre: schema.negocios.nombre, config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.estado, "publicado")).orderBy(asc(schema.negocios.nombre));
  return filas.map((f) => ({ tenantId: f.tenantId, nombre: f.nombre, rubro: (f.config as { negocio?: { rubro?: string } } | null)?.negocio?.rubro ?? null }));
}
