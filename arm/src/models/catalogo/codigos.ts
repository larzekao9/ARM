import { and, eq, like, sql } from "drizzle-orm";
import { db, schema } from "../db";

type Ejecutor = Pick<typeof db, "select"> & Partial<Pick<typeof db, "execute">>;

const PALABRAS_VACIAS = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "un",
  "una",
  "unos",
  "unas",
  "en",
  "con",
  "sin",
  "para",
  "por",
  "al",
  "y",
  "o",
  "a",
  "su",
  "sus",
]);

const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Devuelve un prefijo de 3 letras mayúsculas a partir de la primera palabra con significado.
 * Si no alcanza a 3 letras, devuelve "PRD".
 */
export function prefijoDeNombre(nombre: string): string {
  const palabras = sinTildes(nombre)
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

  for (const palabra of palabras) {
    if (PALABRAS_VACIAS.has(palabra)) continue;
    if (palabra.length >= 3) return palabra.slice(0, 3).toUpperCase();
  }

  const juntas = palabras.filter((p) => !PALABRAS_VACIAS.has(p)).join("");
  if (juntas.length >= 3) return juntas.slice(0, 3).toUpperCase();

  const todas = palabras.join("");
  if (todas.length >= 3) return todas.slice(0, 3).toUpperCase();

  return "PRD";
}

/** Normaliza un código escrito a mano cambiando espacios internos por guiones. */
export function normalizarCodigoManual(codigo: string): string {
  return codigo.trim().replace(/\s+/g, "-").toUpperCase();
}

/**
 * Calcula el siguiente código secuencial del negocio (`LIC-001`, `LIC-002`...).
 * Considera todos los productos del negocio, incluidos los descontinuados.
 */
export async function siguienteCodigo(ejecutor: Ejecutor, tenantId: string, nombre: string): Promise<string> {
  const prefijo = prefijoDeNombre(nombre);

  // Si estamos dentro de una transacción Postgres, serializar por negocio+prefijo evita colisiones en altas simultáneas.
  if (typeof ejecutor.execute === "function") {
    await ejecutor.execute(sql`select pg_advisory_xact_lock(hashtext(${`${tenantId}:cod:${prefijo}`}))`);
  }

  const filas = await ejecutor
    .select({ id: schema.productos.id })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), like(schema.productos.id, `${prefijo}-%`)));

  const re = new RegExp(`^${prefijo}-(\\d+)$`, "i");
  let max = 0;
  for (const f of filas) {
    const m = re.exec(f.id);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
  }

  const siguiente = max + 1;
  const sufijo = String(siguiente).padStart(3, "0");
  return `${prefijo}-${sufijo}`;
}
