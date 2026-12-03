import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * Postgres LOCAL. Cadena en DATABASE_URL (.env.local). Sin variable, en desarrollo usa la base `nova`
 * del Postgres de esta máquina con el usuario del sistema. En producción la variable es obligatoria.
 */
const POR_DEFECTO_LOCAL = "postgresql://localhost:5432/nova";

function cadena(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (url) return url;
  // En producción es obligatoria, pero la compilación (`next build`) no abre conexiones: ahí se tolera su ausencia.
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") throw new Error("Falta DATABASE_URL");
  return POR_DEFECTO_LOCAL;
}

// Un solo pool por proceso (el modo dev recarga módulos y abriría conexiones de más).
const g = globalThis as unknown as { __novaPool?: Pool };
export const pool = (g.__novaPool ??= new Pool({ connectionString: cadena(), max: 10 }));

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export { schema };

