import { AsyncLocalStorage } from "node:async_hooks";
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

const raizDb = drizzle(pool, { schema });
export type Db = typeof raizDb;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type ContextoTx = { tx: Tx; activo: boolean };
const contextoTx = new AsyncLocalStorage<ContextoTx>();

/**
 * Ejecuta una lectura sobre una tabla nueva y devuelve `sinTabla` solo si Postgres responde `42P01`
 * (tabla inexistente en una base aún sin migrar). Cualquier otro error se propaga.
 * No usar dentro de una transacción abierta.
 */
export async function siExisteTabla<T>(consulta: () => Promise<T>, sinTabla: T): Promise<T> {
  try {
    return await consulta();
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    if (e?.code === "42P01" || e?.cause?.code === "42P01") return sinTabla;
    throw err;
  }
}

/**
 * Las llamadas de modelos dentro de una escritura API usan la misma conexión.
 * Sus db.transaction existentes son savepoints de Drizzle, no commits independientes.
 * Fuera de este ámbito (panel, workers, lecturas) db conserva su comportamiento.
 * No usar pool directamente ni lanzar trabajo desacoplado dentro de este ámbito.
 */
export const db: Db = new Proxy(raizDb, {
  get(target, prop) {
    const contexto = contextoTx.getStore();
    if (contexto && !contexto.activo) throw new Error("Transacción API finalizada");
    if (contexto && prop === "$client") throw new Error("Acceso directo a conexión dentro de transacción API");
    const actual = contexto?.tx ?? target;
    const valor = Reflect.get(actual, prop, actual);
    return typeof valor === "function" ? valor.bind(actual) : valor;
  },
});

/** Raíz transaccional o savepoint explícito; el ámbito asíncrono no cruza solicitudes. */
export async function transaccionApi<T>(ejecutar: (tx: Tx) => Promise<T>): Promise<T> {
  const padre = contextoTx.getStore();
  if (padre && !padre.activo) throw new Error("Transacción API finalizada");
  const dentro = async (tx: Tx) => {
    const contexto = { tx, activo: true };
    try { return await contextoTx.run(contexto, () => ejecutar(tx)); }
    finally { contexto.activo = false; }
  };
  return padre ? padre.tx.transaction(dentro) : raizDb.transaction(dentro);
}
export { schema };

