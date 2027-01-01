import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db";
import { transicionarPedido } from "./estados";

/**
 * ENVÍOS CON TRANSPORTISTA, GUÍA, DESPACHOS PARCIALES E INCIDENCIAS (F3 §8–9).
 * Un pedido pagado puede despacharse en uno o varios envíos parciales; cuando todas las unidades
 * pedidas fueron entregadas, el pedido pasa automáticamente a `entrega_estado = 'entregado'` y `pedido_estado = 'completado'`.
 */

export type ResultadoEnvio =
  | { ok: true; envioId: number; parcial: boolean }
  | { ok: false; motivo: "no_existe" | "no_pagado" | "datos_invalidos" | "cantidad_excedida"; mensaje: string };

/** Registra un envío (total o parcial) con transportista y número de guía opcional. */
export async function crearEnvio(
  tenantId: string,
  p: {
    pedidoCodigo: string;
    transportista: string;
    nroGuia?: string | null;
    items?: Array<{ productoId: string; cantidad: number }>;
    usuario: string;
  },
): Promise<ResultadoEnvio> {
  if (!p.usuario.trim()) throw new Error("Crear un envío requiere una persona identificada");
  const transportista = p.transportista.trim().slice(0, 120);
  if (!transportista) return { ok: false, motivo: "datos_invalidos", mensaje: "Indique el transportista." };

  return db.transaction(async (tx) => {
    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, p.pedidoCodigo)))
      .for("update");
    if (!ped) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe ese pedido." };
    if (ped.pagoEstado !== "pagado" || ped.pedidoEstado === "cancelado") {
      return { ok: false as const, motivo: "no_pagado" as const, mensaje: "Solo se despachan pedidos con pago aprobado." };
    }

    const itemsPed = await tx
      .select()
      .from(schema.pedidoItems)
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, p.pedidoCodigo)));

    const enviosPrev = await tx
      .select({ id: schema.envios.id })
      .from(schema.envios)
      .where(and(eq(schema.envios.tenantId, tenantId), eq(schema.envios.pedidoCodigo, p.pedidoCodigo)));
    const enviadoPorProd = new Map<string, number>();
    if (enviosPrev.length) {
      const lineasPrev = await tx
        .select()
        .from(schema.envioLineas)
        .where(inArray(schema.envioLineas.envioId, enviosPrev.map((e) => e.id)));
      for (const l of lineasPrev) enviadoPorProd.set(l.productoId, (enviadoPorProd.get(l.productoId) ?? 0) + l.cantidad);
    }

    const aEnviar =
      p.items && p.items.length > 0
        ? p.items
        : itemsPed
            .map((i) => ({ productoId: i.productoId, cantidad: i.cantidad - (enviadoPorProd.get(i.productoId) ?? 0) }))
            .filter((i) => i.cantidad > 0);

    if (aEnviar.length === 0) {
      return { ok: false as const, motivo: "cantidad_excedida" as const, mensaje: "Todas las unidades del pedido ya fueron despachadas." };
    }

    for (const it of aEnviar) {
      if (!Number.isInteger(it.cantidad) || it.cantidad <= 0) {
        return { ok: false as const, motivo: "datos_invalidos" as const, mensaje: "Las cantidades a enviar deben ser enteros positivos." };
      }
      const orig = itemsPed.find((x) => x.productoId === it.productoId);
      if (!orig) return { ok: false as const, motivo: "datos_invalidos" as const, mensaje: `El producto ${it.productoId} no está en el pedido.` };
      const ya = enviadoPorProd.get(it.productoId) ?? 0;
      if (ya + it.cantidad > orig.cantidad) {
        return { ok: false as const, motivo: "cantidad_excedida" as const, mensaje: `Solo quedan ${orig.cantidad - ya} unidades por enviar de ${orig.nombre}.` };
      }
      enviadoPorProd.set(it.productoId, ya + it.cantidad);
    }

    const parcial = itemsPed.some((orig) => (enviadoPorProd.get(orig.productoId) ?? 0) < orig.cantidad);

    const [env] = await tx
      .insert(schema.envios)
      .values({
        tenantId,
        pedidoCodigo: p.pedidoCodigo,
        transportista,
        nroGuia: p.nroGuia?.trim().slice(0, 80) || null,
        estado: "en_camino",
        despachadoPor: p.usuario,
      })
      .returning({ id: schema.envios.id });

    await tx.insert(schema.envioLineas).values(aEnviar.map((i) => ({ tenantId, envioId: env.id, productoId: i.productoId, cantidad: i.cantidad })));

    if (ped.entregaEstado !== "en_camino" && ped.entregaEstado !== "entregado") {
      await transicionarPedido(tx, tenantId, p.pedidoCodigo, {
        entregaEstado: "en_camino",
        usuario: p.usuario,
        notaEnvio: `${transportista}${p.nroGuia ? ` · guía ${p.nroGuia}` : ""}${parcial ? " (parcial)" : ""}`,
        auditar: false,
      });
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: p.usuario,
      accion: "envio_despachado",
      entidad: "envio",
      entidadId: String(env.id),
      detalle: { pedidoCodigo: p.pedidoCodigo, transportista, nroGuia: p.nroGuia ?? null, parcial },
    });

    return { ok: true as const, envioId: env.id, parcial };
  });
}

/** Marca un envío como entregado. Si todos los ítems del pedido ya están entregados, completa el pedido. */
export async function marcarEnvioEntregado(
  tenantId: string,
  envioId: number,
  usuario: string,
): Promise<{ ok: true; pedidoCompletado: boolean } | { ok: false; mensaje: string }> {
  if (!usuario.trim()) throw new Error("Marcar entregado requiere una persona identificada");
  return db.transaction(async (tx) => {
    const [previo] = await tx
      .select({ pedidoCodigo: schema.envios.pedidoCodigo })
      .from(schema.envios)
      .where(and(eq(schema.envios.tenantId, tenantId), eq(schema.envios.id, envioId)));
    if (!previo) return { ok: false as const, mensaje: "No existe ese envío." };

    await tx
      .select({ codigo: schema.pedidos.codigo })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, previo.pedidoCodigo)))
      .for("update");

    const [env] = await tx
      .select()
      .from(schema.envios)
      .where(and(eq(schema.envios.tenantId, tenantId), eq(schema.envios.id, envioId)))
      .for("update");
    if (!env) return { ok: false as const, mensaje: "No existe ese envío." };
    if (env.estado === "entregado") return { ok: false as const, mensaje: "Ese envío ya fue marcado como entregado." };

    const ahora = new Date();
    await tx.update(schema.envios).set({ estado: "entregado", entregadoEn: ahora }).where(eq(schema.envios.id, envioId));

    const itemsPed = await tx
      .select()
      .from(schema.pedidoItems)
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, env.pedidoCodigo)));
    const entregados = await tx
      .select({ id: schema.envios.id })
      .from(schema.envios)
      .where(and(eq(schema.envios.tenantId, tenantId), eq(schema.envios.pedidoCodigo, env.pedidoCodigo), eq(schema.envios.estado, "entregado")));
    const entregadoPorProd = new Map<string, number>();
    if (entregados.length) {
      const lineas = await tx
        .select()
        .from(schema.envioLineas)
        .where(inArray(schema.envioLineas.envioId, entregados.map((e) => e.id)));
      for (const l of lineas) entregadoPorProd.set(l.productoId, (entregadoPorProd.get(l.productoId) ?? 0) + l.cantidad);
    }

    const todoEntregado = itemsPed.length > 0 && itemsPed.every((i) => (entregadoPorProd.get(i.productoId) ?? 0) >= i.cantidad);
    let pedidoCompletado = false;
    if (todoEntregado) {
      const tr = await transicionarPedido(tx, tenantId, env.pedidoCodigo, {
        entregaEstado: "entregado",
        entregadoEn: ahora,
        pedidoEstado: "completado",
        usuario,
        notaEnvio: `envío #${envioId}`,
        auditar: false,
      });
      pedidoCompletado = tr.ok;
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "envio_entregado",
      entidad: "envio",
      entidadId: String(envioId),
      detalle: { pedidoCodigo: env.pedidoCodigo, pedidoCompletado },
    });
    return { ok: true as const, pedidoCompletado };
  });
}

/** Registra una incidencia en un envío (dirección no encontrada, destinatario ausente, paquete dañado...). */
export async function registrarIncidenciaEnvio(
  tenantId: string,
  envioId: number,
  p: { incidencia: string; usuario: string },
): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  if (!p.usuario.trim()) throw new Error("Registrar una incidencia requiere una persona identificada");
  const texto = p.incidencia.trim().slice(0, 400);
  if (!texto) return { ok: false, mensaje: "Describa la incidencia." };
  return db.transaction(async (tx) => {
    const [previo] = await tx
      .select({ pedidoCodigo: schema.envios.pedidoCodigo })
      .from(schema.envios)
      .where(and(eq(schema.envios.tenantId, tenantId), eq(schema.envios.id, envioId)));
    if (!previo) return { ok: false as const, mensaje: "No existe ese envío." };

    await tx
      .select({ codigo: schema.pedidos.codigo })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, previo.pedidoCodigo)))
      .for("update");

    const [env] = await tx
      .select()
      .from(schema.envios)
      .where(and(eq(schema.envios.tenantId, tenantId), eq(schema.envios.id, envioId)))
      .for("update");
    if (!env) return { ok: false as const, mensaje: "No existe ese envío." };
    if (env.estado === "entregado") return { ok: false as const, mensaje: "El envío ya fue entregado." };

    await tx.update(schema.envios).set({ estado: "incidencia", incidencia: texto }).where(eq(schema.envios.id, envioId));
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: p.usuario,
      accion: "envio_incidencia",
      entidad: "envio",
      entidadId: String(envioId),
      detalle: { pedidoCodigo: env.pedidoCodigo, incidencia: texto },
    });
    return { ok: true as const };
  });
}

export async function listarEnviosDePedido(tenantId: string, pedidoCodigo: string) {
  return db
    .select()
    .from(schema.envios)
    .where(and(eq(schema.envios.tenantId, tenantId), eq(schema.envios.pedidoCodigo, pedidoCodigo)))
    .orderBy(asc(schema.envios.id));
}
