import { sql } from "drizzle-orm";
import { db } from "@/models/db";

/** Comprueba que Postgres responda en menos de 2 s sin exponer versión ni errores internos. */
export async function comprobarSaludBase(): Promise<boolean> {
  try {
    await Promise.race([
      db.execute(sql`SELECT 1`),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 2_000)),
    ]);
    return true;
  } catch {
    return false;
  }
}
