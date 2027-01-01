import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";

/** Nombre limpio: sin caracteres de control, espacios colapsados, máx. 60. Vacío → "general". */
export const limpiarCategoria = (t: string | null | undefined) =>
  (t ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "general";

/** Clave para comparar: «Herramientas», «herramientas » y «HERRAMIENTAS» son la misma categoría. */
export const slugCategoria = (t: string) =>
  limpiarCategoria(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function raizCategoria(slug: string): string {
  if (slug.length > 4 && slug.endsWith("es")) return slug.slice(0, -2);
  if (slug.length > 3 && slug.endsWith("s")) return slug.slice(0, -1);
  return slug;
}

function distanciaEdicionHastaUno(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let cambios = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    cambios++;
    if (cambios > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  if (i < a.length || j < b.length) cambios++;
  return cambios <= 1;
}

/**
 * Busca una categoría existente muy parecida (plural/singular o 1 letra de diferencia desde 6 letras).
 * Devuelve null si ya coincide exactamente o si no hay ninguna parecida. Nunca cambia el valor solo.
 */
export function categoriaParecida(nombre: string, existentes: string[]): string | null {
  const crudo = (nombre ?? "").trim();
  if (!crudo) return null;
  const slug = slugCategoria(crudo);
  const raiz = raizCategoria(slug);

  for (const ex of existentes) {
    if (slugCategoria(ex) === slug) return null;
  }

  for (const ex of existentes) {
    const slugEx = slugCategoria(ex);
    const raizEx = raizCategoria(slugEx);
    if (raiz === raizEx) return ex;
  }

  if (slug.length >= 6 || raiz.length >= 6) {
    for (const ex of existentes) {
      const slugEx = slugCategoria(ex);
      const raizEx = raizCategoria(slugEx);
      if (Math.min(slug.length, slugEx.length) >= 6 && distanciaEdicionHastaUno(slug, slugEx)) {
        return ex;
      }
      if (Math.min(raiz.length, raizEx.length) >= 6 && distanciaEdicionHastaUno(raiz, raizEx)) {
        return ex;
      }
    }
  }

  return null;
}

type Ejecutor = Pick<typeof db, "select" | "insert">;

/** Devuelve el id de la categoría del negocio, creándola si no existe. */
export async function asegurarCategoria(ex: Ejecutor, tenantId: string, nombre: string | null | undefined): Promise<number> {
  const limpio = limpiarCategoria(nombre);
  const slug = slugCategoria(limpio);
  await ex.insert(schema.categorias).values({ tenantId, nombre: limpio, slug }).onConflictDoNothing();
  const [fila] = await ex
    .select({ id: schema.categorias.id })
    .from(schema.categorias)
    .where(and(eq(schema.categorias.tenantId, tenantId), eq(schema.categorias.slug, slug)));
  return fila.id;
}

/** Categorías del negocio con cuántos productos tiene cada una. */
export async function listarCategorias(tenantId: string) {
  return db
    .select({ id: schema.categorias.id, nombre: schema.categorias.nombre, productos: sql<number>`count(${schema.productos.id})::int` })
    .from(schema.categorias)
    .leftJoin(schema.productos, eq(schema.productos.categoriaId, schema.categorias.id))
    .where(eq(schema.categorias.tenantId, tenantId))
    .groupBy(schema.categorias.id)
    .orderBy(asc(schema.categorias.nombre));
}
