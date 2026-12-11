import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db";
import { limpiarTexto } from "../configuracion";
import { leerNumero, type ItemBorrador } from "../../services/ia/importador";
import { validarCategoriaProducto, validarNombreProducto } from "./validaciones";

/**
 * Documentos y borrador de catálogo (Fase 1 · plan-modulos-arm.md).
 * La publicación del borrador hacia productos + carga inicial de stock vive en `casos-de-uso/alta-producto.ts`.
 */

type Ejecutor = Pick<typeof db, "select" | "update">;

export async function guardarDocumento(tenantId: string, d: { nombre: string; tipo: string; ref: string; estado: string; resumen?: string }) {
  const [fila] = await db
    .insert(schema.documentos)
    .values({ tenantId, nombre: limpiarTexto(d.nombre, 120), tipo: d.tipo, ref: d.ref, estado: d.estado, resumen: d.resumen ?? null })
    .returning({ id: schema.documentos.id });
  return fila.id;
}

export async function agregarABorrador(tenantId: string, documentoId: number | null, items: ItemBorrador[]) {
  if (items.length === 0) return 0;
  await db.insert(schema.catalogoBorrador).values(
    items.map((i) => ({
      tenantId,
      documentoId,
      nombre: i.nombre,
      categoria: i.categoria,
      marca: i.marca,
      descripcion: i.descripcion,
      precioBs: i.precioBs,
      stock: i.stock,
      mayoreoDesdeUnidades: i.mayoreoDesdeUnidades,
      avisos: i.avisos,
    })),
  );
  return items.length;
}

export async function listarBorrador(tenantId: string, limite = 150) {
  return db
    .select()
    .from(schema.catalogoBorrador)
    .where(and(eq(schema.catalogoBorrador.tenantId, tenantId), eq(schema.catalogoBorrador.estado, "pendiente")))
    .orderBy(asc(schema.catalogoBorrador.id))
    .limit(limite);
}

export async function contarBorrador(tenantId: string) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(schema.catalogoBorrador)
    .where(and(eq(schema.catalogoBorrador.tenantId, tenantId), eq(schema.catalogoBorrador.estado, "pendiente")));
  return n;
}

export type CambioBorrador = { id: number; nombre: string; categoria: string; precio: string; stock: string; descartar: boolean };

/** El dueño corrigió filas en pantalla. Se valida cada campo con las reglas del catálogo y SOLO se tocan filas de su negocio. */
export async function actualizarBorrador(tenantId: string, cambios: CambioBorrador[]) {
  let corregidas = 0;
  await db.transaction(async (tx) => {
    for (const c of cambios) {
      if (!Number.isInteger(c.id)) continue;
      const donde = and(eq(schema.catalogoBorrador.tenantId, tenantId), eq(schema.catalogoBorrador.id, c.id), eq(schema.catalogoBorrador.estado, "pendiente"));
      if (c.descartar) {
        await tx.update(schema.catalogoBorrador).set({ estado: "descartado" }).where(donde);
        corregidas++;
        continue;
      }
      const vNom = validarNombreProducto(c.nombre);
      if (!vNom.ok) continue;
      const vCat = validarCategoriaProducto(c.categoria, { permitirPorDefecto: true });
      const precio = c.precio.trim() === "" ? null : leerNumero(c.precio);
      const stockN = c.stock.trim() === "" ? null : leerNumero(c.stock);
      const avisos: string[] = [];
      if (precio === null) avisos.push("sin_precio");
      await tx
        .update(schema.catalogoBorrador)
        .set({
          nombre: vNom.valor,
          categoria: vCat.ok ? vCat.valor : "general",
          precioBs: precio,
          stock: stockN !== null && Number.isInteger(stockN) ? stockN : null,
          avisos,
        })
        .where(donde);
      corregidas++;
    }
  });
  return corregidas;
}

export async function descartarTodoElBorrador(tenantId: string) {
  await db
    .update(schema.catalogoBorrador)
    .set({ estado: "descartado" })
    .where(and(eq(schema.catalogoBorrador.tenantId, tenantId), eq(schema.catalogoBorrador.estado, "pendiente")));
}

/** Uso por casos de uso de publicación: lee todas las filas pendientes del borrador dentro de la transacción. */
export async function leerPendientesBorrador(tx: Ejecutor, tenantId: string) {
  return tx
    .select()
    .from(schema.catalogoBorrador)
    .where(and(eq(schema.catalogoBorrador.tenantId, tenantId), eq(schema.catalogoBorrador.estado, "pendiente")))
    .orderBy(asc(schema.catalogoBorrador.id));
}

/** Uso por casos de uso de publicación: marca como publicadas las filas procesadas. */
export async function marcarBorradorPublicado(tx: Ejecutor, ids: number[]) {
  if (ids.length === 0) return;
  await tx.update(schema.catalogoBorrador).set({ estado: "publicado" }).where(inArray(schema.catalogoBorrador.id, ids));
}
