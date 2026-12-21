import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { actualizarDireccionPedidosActivos } from "./pedidos";

/**
 * FICHA MÍNIMA DEL CLIENTE (nombre y dirección de entrega). La llena el CÓDIGO leyendo lo que el cliente escribió:
 * el modelo no decide ni inventa estos datos (regla 2) y el texto del cliente es solo un dato, nunca una orden (regla 4).
 * `extraerDatosDelCliente` es una función pura (se prueba sin base).
 */

export type DatosCliente = { nombre?: string; direccion?: string };

const limpiar = (t: string, max: number) => t.replace(/[\u0000-\u001f\u007f<>`{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const PALABRAS_NO_NOMBRE = new Set(["cliente", "de", "del", "la", "el", "un", "una", "nuevo", "nueva", "yo", "para", "quien", "usted", "por", "su", "mi"]);
const RE_NOMBRE = /\b(?:me llamo|mi nombre es|mi nombre completo es|a nombre de|soy)\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,20}(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,20}){0,2})/i;
const CORTES_NOMBRE = /^(y|e|que|quiero|necesito|vivo|estoy|mi|mis|para|pero|con|en|por|ya|como|busco|queria|queremos)$/i;

/** Dirección: tras «mi dirección es», «vivo en», «dirección:» o con una palabra de calle (calle, avenida, barrio…). */
const RE_DIRECCION = [
  /\b(?:mi\s+)?direcci[oó]n(?:\s+(?:es|seria|sería|de entrega))?\s*[:\-]?\s*(.{6,160})/i,
  /\bvivo\s+en\s+(.{6,160})/i,
  /\b((?:calle|avenida|av\.?|barrio|urbanizaci[oó]n|urb\.?|condominio|edificio)\s+.{3,150})/i,
];

export function extraerDatosDelCliente(texto: string): DatosCliente {
  const t = texto.replace(/\s+/g, " ").trim();
  const salida: DatosCliente = {};

  const n = RE_NOMBRE.exec(t);
  if (n) {
    const palabras: string[] = [];
    for (const w of n[1].split(/\s+/)) {
      if (CORTES_NOMBRE.test(w)) break;
      palabras.push(w);
    }
    if (palabras.length && !PALABRAS_NO_NOMBRE.has(palabras[0].toLowerCase())) {
      salida.nombre = palabras.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
    }
  }

  for (const re of RE_DIRECCION) {
    const d = re.exec(t);
    if (!d) continue;
    // Se corta en el final de la frase (punto tras una palabra de 3+ letras: «Av. Banzer» no corta) y no se aceptan enlaces ni correos.
    // Se corta también si después de la dirección viene «mi teléfono/celular…» o «y mi…».
    const dir = limpiar(d[1].split(/(?<=[A-Za-zÁ-úÑñ]{3}|\d{2})\.\s/)[0].split(/[,;]?\s+(?:y\s+)?mi\s+(?:tel[eé]fono|celular|cel|n[uú]mero|whatsapp)\b/i)[0], 160);
    if (dir.length < 6 || /https?:|www\.|@/i.test(dir)) continue;
    salida.direccion = dir;
    break;
  }
  return salida;
}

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
