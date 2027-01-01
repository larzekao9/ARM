import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { actualizarDireccionPedidosActivos } from "./pedidos";
import { extraerDatosDelCliente, type DatosCliente } from "./clientes-texto";

export { extraerDatosDelCliente, type DatosCliente } from "./clientes-texto";

const limpiar = (t: string, max: number) => t.replace(/[\u0000-\u001f\u007f<>`{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Guarda lo que el cliente dijo en su ficha y lo copia a sus pedidos de delivery vivos (sin entregar) que aún no tienen dirección,
 * o la actualiza si cambió. Nunca falla la conversación: si algo sale mal, se ignora.
 */
export async function registrarDatosDelCliente(tenantId: string, resourceId: string, texto: string): Promise<DatosCliente> {
  const datos = extraerDatosDelCliente(texto);
  if (!datos.nombre && !datos.direccion) return {};
  try {
    await db
      .insert(schema.clientes)
      .values({ tenantId, resourceId, nombre: datos.nombre ?? null, direccion: datos.direccion ?? null })
      .onConflictDoUpdate({
        target: [schema.clientes.tenantId, schema.clientes.resourceId],
        set: {
          ...(datos.nombre ? { nombre: datos.nombre } : {}),
          ...(datos.direccion ? { direccion: datos.direccion } : {}),
          actualizado: sql`now()`,
        },
      });
    if (datos.direccion) {
      await actualizarDireccionPedidosActivos(tenantId, resourceId, datos.direccion);
    }
  } catch (e) {
    console.error("[clientes] no se pudo guardar la ficha:", (e as Error).message);
  }
  return datos;
}

export async function fichaDeCliente(tenantId: string, resourceId: string) {
  const [f] = await db.select().from(schema.clientes).where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, resourceId)));
  return f ?? null;
}

// ---------- Direcciones múltiples por cliente (F3 §8–9) ----------

/** Agrega una dirección al cliente. Si es la primera o `esPrincipal` es true, actualiza también `clientes.direccion`. */
export async function agregarDireccionCliente(
  tenantId: string,
  resourceId: string,
  p: { etiqueta?: string; direccion: string; referencia?: string | null; esPrincipal?: boolean },
): Promise<{ ok: true; id: number; esPrincipal: boolean } | { ok: false; error: string }> {
  const dir = limpiar(p.direccion, 200);
  if (dir.length < 5 || /https?:|www\.|@/i.test(dir)) return { ok: false, error: "Dirección inválida." };
  const etiqueta = limpiar(p.etiqueta || "Principal", 40) || "Principal";
  const referencia = p.referencia ? limpiar(p.referencia, 160) : null;

  return db.transaction(async (tx) => {
    const existentes = await tx
      .select({ id: schema.direcciones.id })
      .from(schema.direcciones)
      .where(and(eq(schema.direcciones.tenantId, tenantId), eq(schema.direcciones.resourceId, resourceId)));
    const esPrincipal = p.esPrincipal ?? existentes.length === 0;
    if (esPrincipal && existentes.length > 0) {
      await tx
        .update(schema.direcciones)
        .set({ esPrincipal: false })
        .where(and(eq(schema.direcciones.tenantId, tenantId), eq(schema.direcciones.resourceId, resourceId)));
    }
    const [d] = await tx
      .insert(schema.direcciones)
      .values({ tenantId, resourceId, etiqueta, direccion: dir, referencia, esPrincipal })
      .returning({ id: schema.direcciones.id });

    if (esPrincipal) {
      await tx
        .insert(schema.clientes)
        .values({ tenantId, resourceId, direccion: dir })
        .onConflictDoUpdate({
          target: [schema.clientes.tenantId, schema.clientes.resourceId],
          set: { direccion: dir, actualizado: sql`now()` },
        });
    }
    return { ok: true as const, id: d.id, esPrincipal };
  });
}

export async function listarDireccionesCliente(tenantId: string, resourceId: string) {
  return db
    .select()
    .from(schema.direcciones)
    .where(and(eq(schema.direcciones.tenantId, tenantId), eq(schema.direcciones.resourceId, resourceId)))
    .orderBy(asc(schema.direcciones.id));
}

export async function fijarDireccionPrincipal(tenantId: string, resourceId: string, direccionId: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [d] = await tx
      .select()
      .from(schema.direcciones)
      .where(and(eq(schema.direcciones.tenantId, tenantId), eq(schema.direcciones.resourceId, resourceId), eq(schema.direcciones.id, direccionId)));
    if (!d) return false;
    await tx
      .update(schema.direcciones)
      .set({ esPrincipal: false })
      .where(and(eq(schema.direcciones.tenantId, tenantId), eq(schema.direcciones.resourceId, resourceId)));
    await tx.update(schema.direcciones).set({ esPrincipal: true }).where(eq(schema.direcciones.id, direccionId));
    await tx
      .insert(schema.clientes)
      .values({ tenantId, resourceId, direccion: d.direccion })
      .onConflictDoUpdate({
        target: [schema.clientes.tenantId, schema.clientes.resourceId],
        set: { direccion: d.direccion, actualizado: sql`now()` },
      });
    return true;
  });
}

export async function eliminarDireccionCliente(tenantId: string, resourceId: string, direccionId: number): Promise<boolean> {
  const r = await db
    .delete(schema.direcciones)
    .where(and(eq(schema.direcciones.tenantId, tenantId), eq(schema.direcciones.resourceId, resourceId), eq(schema.direcciones.id, direccionId)))
    .returning({ id: schema.direcciones.id });
  return r.length > 0;
}


/** Alta (o actualización) del cliente que entra por el chat con su nombre y teléfono. Devuelve si es nuevo. */
export async function registrarCliente(tenantId: string, d: { resourceId: string; nombre: string; telefono: string }): Promise<{ ok: true; nuevo: boolean }> {
  const nombre = d.nombre.replace(/\s+/g, " ").trim().slice(0, 80);
  const [previo] = await db
    .select({ r: schema.clientes.resourceId })
    .from(schema.clientes)
    .where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, d.resourceId)));
  await db
    .insert(schema.clientes)
    .values({ tenantId, resourceId: d.resourceId, nombre, telefono: d.telefono })
    .onConflictDoUpdate({
      target: [schema.clientes.tenantId, schema.clientes.resourceId],
      set: { nombre, telefono: d.telefono, actualizado: new Date() },
    });
  return { ok: true, nuevo: !previo };
}

/**
 * Guarda el nombre que el cliente dio para su pedido en su ficha (lo muestran Pedidos, Ventas y la bandeja).
 * El texto es dato del cliente: se limpia y se acota. Nunca rompe la creación del pedido.
 */
export async function guardarNombreCliente(tenantId: string, resourceId: string, nombre: string): Promise<boolean> {
  const limpio = nombre.replace(/[\u0000-\u001f\u007f<>`{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (limpio.length < 2 || !resourceId.trim()) return false;
  try {
    await db
      .insert(schema.clientes)
      .values({ tenantId, resourceId, nombre: limpio })
      .onConflictDoUpdate({
        target: [schema.clientes.tenantId, schema.clientes.resourceId],
        set: { nombre: limpio, actualizado: sql`now()` },
      });
    return true;
  } catch (e) {
    console.error("[clientes] no se pudo guardar el nombre:", (e as Error).message);
    return false;
  }
}
