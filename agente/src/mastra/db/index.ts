import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * Base de datos PROPIA de Nova (uso del modelo y memoria de conversación). Cadena en NOVA_DATABASE_URL.
 * Es distinta de la del ARM (DATABASE_URL): Nova nunca necesita las credenciales de la base del negocio.
 * Sin variable, en desarrollo usa la base `nova_agente` del Postgres local. En producción la variable es obligatoria.
 */
const POR_DEFECTO_LOCAL = "postgresql://localhost:5432/nova_agente";

export function cadenaNova(): string {
  const url = process.env.NOVA_DATABASE_URL?.trim();
  if (url) return url;
  // En producción es obligatoria, pero la compilación (`next build`) no abre conexiones: ahí se tolera su ausencia.
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") throw new Error("Falta NOVA_DATABASE_URL");
  return POR_DEFECTO_LOCAL;
}

// Un solo pool por proceso (el modo dev recarga módulos). `allowExitOnIdle`: los scripts terminan sin cerrar el pool a mano.
const g = globalThis as unknown as { __novaPoolAgente?: Pool };
export const poolNova = (g.__novaPoolAgente ??= new Pool({ connectionString: cadenaNova(), max: 5, allowExitOnIdle: true }));

export const dbNova = drizzle(poolNova, { schema });
export { schema as schemaNova };
