import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";

/** Nombre limpio: sin caracteres de control, espacios colapsados, máx. 60. Vacío → "general". */
export const limpiarCategoria = (t: string | null | undefined) =>
  (t ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "general";

/** Clave para comparar: «Herramientas», «herramientas » y «HERRAMIENTAS» son la misma categoría. */
export const slugCategoria = (t: string) =>
  limpiarCategoria(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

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
