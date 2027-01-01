import { and, eq, sql } from "drizzle-orm";
import type { Producto } from "@nova/contrato";
import { db, schema } from "../db";

/**
 * Búsqueda rápida en catálogo directamente en SQL (7.4), sin traer toda la tabla a memoria.
 * Mismo criterio de puntuación que `filtrarProductos`: aciertos descendente e `id` ascendente, máx 8 tokens.
 */
export async function buscarEnCatalogo(
  tenantId: string,
  tokensCrudos: string[],
  limite = 50,
): Promise<Producto[]> {
  const tokens = tokensCrudos
    .map((t) =>
      t
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9ñ]/g, ""),
    )
    .filter((t) => t.length >= 2)
    .slice(0, 8);

  if (tokens.length === 0) return [];

  const textoSql = sql`translate(lower(${schema.productos.id} || ' ' || ${schema.productos.nombre} || ' ' || COALESCE(${schema.categorias.nombre}, '') || ' ' || ${schema.productos.marca} || ' ' || ${schema.productos.descripcion}), 'áàäâéèëêíìïîóòöôúùüûñç', 'aaaaeeeeiiiioooouuuunc')`;
  const sumas = tokens.map((tok) => sql`CASE WHEN ${textoSql} LIKE ${`%${tok}%`} THEN 1 ELSE 0 END`);
  const aciertosSql = sql.join(sumas, sql` + `);

  const filas = await db
    .select({
      id: schema.productos.id,
      nombre: schema.productos.nombre,
      categoria: sql<string>`COALESCE(${schema.categorias.nombre}, 'general')`,
      marca: schema.productos.marca,
      precioBs: schema.productos.precioBs,
      stock: schema.productos.stock,
      descripcion: schema.productos.descripcion,
      mayoreo: schema.productos.mayoreoDesdeUnidades,
      atributos: schema.productos.atributos,
      aciertos: sql<number>`(${aciertosSql})::int`,
    })
    .from(schema.productos)
    .leftJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(
      and(
        eq(schema.productos.tenantId, tenantId),
        eq(schema.productos.activo, true),
        eq(schema.productos.visibleClientes, true),
        sql`(${aciertosSql}) > 0`,
      ),
    )
    .orderBy(sql`(${aciertosSql}) DESC`, schema.productos.id)
    .limit(limite);

  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    categoria: f.categoria,
    marca: f.marca,
    precio_bs: Number(f.precioBs),
    stock: f.stock,
    descripcion: f.descripcion,
    precio_mayoreo_desde_unidades: f.mayoreo,
    atributos: (f.atributos ?? {}) as Record<string, string>,
  }));
}
