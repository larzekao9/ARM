import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { plantillaDe } from "./rubros";

import type { Negocio, Ubicacion } from "../contrato";
export type { AgenteConfig, EstiloAgente, MetodoPago, Negocio, Ubicacion } from "../contrato";

/** Configuración del negocio (nombre del agente, tono, pagos, políticas) desde Postgres. */
export async function cargarNegocio(tenantId: string): Promise<Negocio> {
  const [fila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!fila) throw new Error(`No existe el negocio "${tenantId}". ¿Corriste npm run db:seed?`);
  const config = fila.config as Negocio;
  // Los sinónimos del rubro se suman a los del negocio; si chocan, mandan los del negocio.
  const sinonimos = { ...plantillaDe(config.negocio?.rubro, config.plantilla).sinonimos, ...(config.sinonimos ?? {}) };
  return { ...config, sinonimos, ubicacion: (fila.ubicacion as Ubicacion | null) ?? null, estado: fila.estado };
}
