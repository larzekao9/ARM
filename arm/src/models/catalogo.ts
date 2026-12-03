import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db, schema } from "./db";
import { SIN_CONTROL_STOCK } from "./datos";
import { asegurarCategoria } from "./categorias";
import { limpiarTexto } from "./configuracion";
import { leerNumero, type ItemBorrador } from "../services/ia/importador";

/**
 * Catálogo en dos tiempos: lo que se lee de un archivo entra como BORRADOR; recién cuando el dueño lo revisa y
 * pulsa "Publicar" pasa a `productos` (lo único que ve Nova). Todas las funciones filtran por tenant.
 */

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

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
      tenantId, documentoId, nombre: i.nombre, categoria: i.categoria, marca: i.marca, descripcion: i.descripcion,
      precioBs: i.precioBs, stock: i.stock, mayoreoDesdeUnidades: i.mayoreoDesdeUnidades, avisos: i.avisos,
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

/** El dueño corrigió filas en pantalla. Se valida cada campo y SOLO se tocan filas de su negocio. */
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
      const nombre = limpiarTexto(c.nombre, 120);
      if (nombre.length < 2) continue;
      const precio = c.precio.trim() === "" ? null : leerNumero(c.precio);
      const stockN = c.stock.trim() === "" ? null : leerNumero(c.stock);
      const avisos: string[] = [];
      if (precio === null) avisos.push("sin_precio");
      await tx
        .update(schema.catalogoBorrador)
        .set({ nombre, categoria: limpiarTexto(c.categoria, 60) || "general", precioBs: precio, stock: stockN !== null && Number.isInteger(stockN) ? stockN : null, avisos })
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

export type ResultadoPublicacion = { ok: true; nuevos: number; actualizados: number; omitidos: number } | { ok: false; error: string };

/** Pasa el borrador a `productos`. Omite filas sin nombre o sin precio; respeta el límite del plan. */
export async function publicarBorrador(tenantId: string, maxProductos: number): Promise<ResultadoPublicacion> {
  return db.transaction(async (tx) => {
    const [negocio] = await tx.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).for("update");
    const config = (negocio?.config ?? {}) as Record<string, any>;
    const controlaStock = config.inventario?.controla_stock !== false;
    const umbralMayoreo = Number(config.politicas?.mayoreo_desde_unidades_default) || 5;

    const filas = await tx
      .select()
      .from(schema.catalogoBorrador)
      .where(and(eq(schema.catalogoBorrador.tenantId, tenantId), eq(schema.catalogoBorrador.estado, "pendiente")))
      .orderBy(asc(schema.catalogoBorrador.id));
    const listas = filas.filter((f) => f.precioBs !== null && f.precioBs > 0 && f.nombre.trim().length >= 2);
    const omitidos = filas.length - listas.length;
    if (listas.length === 0) return { ok: false as const, error: "Ningún producto tiene precio todavía. Complete los precios y vuelva a publicar." };

    const existentes = await tx.select({ id: schema.productos.id, nombre: schema.productos.nombre, stock: schema.productos.stock }).from(schema.productos).where(eq(schema.productos.tenantId, tenantId));
    const porNombre = new Map(existentes.map((e) => [norm(e.nombre), e.id]));
    let siguiente = existentes.reduce((m, e) => Math.max(m, Number(/^P-(\d+)$/.exec(e.id)?.[1] ?? 0)), 0) + 1;

    // Productos que quedarían en total (los existentes que se actualizan no suman).
    const nombresNuevos = new Set(listas.map((l) => norm(l.nombre)).filter((n) => !porNombre.has(n)));
    if (existentes.length + nombresNuevos.size > maxProductos) {
      return { ok: false as const, error: `Su plan permite hasta ${maxProductos} productos y esto sumaría ${existentes.length + nombresNuevos.size}. Quite productos o cambie de plan.` };
    }

    let nuevos = 0;
    let actualizados = 0;
    const publicadas: number[] = [];
    const vistosEnEstaTanda = new Set<string>();
    for (const f of listas) {
      const clave = norm(f.nombre);
      // Si el mismo producto aparece dos veces en la tanda, gana el último (queda el precio más reciente).
      const valores = {
        nombre: f.nombre,
        categoriaId: await asegurarCategoria(tx, tenantId, f.categoria),
        marca: f.marca ?? "",
        descripcion: f.descripcion ?? "",
        precioBs: f.precioBs as number,
        stock: controlaStock ? Math.max(0, f.stock ?? 0) : SIN_CONTROL_STOCK,
        mayoreoDesdeUnidades: f.mayoreoDesdeUnidades ?? umbralMayoreo,
      };
      const idExistente = porNombre.get(clave);
      if (idExistente) {
        // Se conserva el nombre que ya tenía (bien escrito); se actualiza lo demás.
        const { nombre: _conservar, ...resto } = valores;
        // Al volver a publicar, un producto descontinuado vuelve a estar activo (el dueño lo está cargando de nuevo).
        await tx.update(schema.productos).set({ ...resto, activo: true }).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, idExistente)));
        const antes = existentes.find((e) => e.id === idExistente);
        if (controlaStock && antes && antes.stock < SIN_CONTROL_STOCK && antes.stock !== resto.stock) {
          await tx.insert(schema.movimientosStock).values({ tenantId, productoId: idExistente, tipo: "carga", cantidad: resto.stock - antes.stock, stockDespues: resto.stock, motivo: "catálogo publicado", usuario: "dueno" });
        }
        if (!vistosEnEstaTanda.has(clave)) actualizados++;
      } else {
        const id = `P-${String(siguiente++).padStart(4, "0")}`;
        await tx.insert(schema.productos).values({ tenantId, id, ...valores });
        if (controlaStock && valores.stock > 0) {
          await tx.insert(schema.movimientosStock).values({ tenantId, productoId: id, tipo: "carga", cantidad: valores.stock, stockDespues: valores.stock, motivo: "producto nuevo", usuario: "dueno" });
        }
        porNombre.set(clave, id);
        nuevos++;
      }
      vistosEnEstaTanda.add(clave);
      publicadas.push(f.id);
    }
    if (publicadas.length) await tx.update(schema.catalogoBorrador).set({ estado: "publicado" }).where(inArray(schema.catalogoBorrador.id, publicadas));
    await tx.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "catalogo_publicado", entidad: "catalogo", entidadId: tenantId, detalle: { nuevos, actualizados, omitidos } });
    return { ok: true as const, nuevos, actualizados, omitidos };
  });
}
