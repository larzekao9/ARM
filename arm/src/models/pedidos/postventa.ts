import { montosDe } from "../datos";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { redondear, type ResultadoSolicitudDevolucion } from "@nova/contrato";
import { db, schema } from "../db";
import { emitirEvento } from "../eventos-salida";
import { reponer } from "../inventario";
import { transicionarPedido } from "./estados";
import { registrarHistorial } from "./historial";

export type { ResultadoSolicitudDevolucion };

/**
 * POSTVENTA: DEVOLUCIONES Y REEMBOLSOS (F3 §8–9).
 * Regla: el cliente solo SOLICITA una devolución (crea tarea humana `devolucion`);
 * aprobar, rechazar, recibir, reintegrar stock y registrar el reembolso lo hace SOLO una PERSONA del negocio.
 */

/** Solicita devolución total o parcial de un pedido pagado/entregado. Crea tarea humana `devolucion`. */
export async function solicitarDevolucion(
  tenantId: string,
  p: {
    pedidoCodigo: string;
    resourceId?: string | null;
    motivo: string;
    items: Array<{ productoId: string; cantidad: number }>;
  },
): Promise<ResultadoSolicitudDevolucion> {
  const codigo = p.pedidoCodigo.trim().toUpperCase();
  const motivo = p.motivo.trim().slice(0, 400);
  if (!codigo) {
    return { ok: false, motivo: "pedido_no_existe", mensaje: "No se encontró ese pedido." };
  }
  if (!motivo || !p.items.length) {
    return { ok: false, motivo: "items_invalidos", mensaje: "Indique el motivo y al menos un producto a devolver." };
  }

  return db.transaction(async (tx) => {
    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
      .for("update");
    if (p.resourceId !== undefined && (!p.resourceId?.trim() || !ped || ped.resourceId !== p.resourceId)) {
      return { ok: false as const, motivo: "pedido_no_existe" as const, mensaje: "No se encontró ese pedido." };
    }
    if (!ped) {
      return { ok: false as const, motivo: "pedido_no_existe" as const, mensaje: "No se encontró ese pedido." };
    }
    if (ped.pedidoEstado === "cancelado") {
      return { ok: false as const, motivo: "pedido_no_elegible" as const, mensaje: "Ese pedido está cancelado." };
    }
    if (ped.pagoEstado !== "pagado" && ped.pagoEstado !== "reembolsado") {
      return { ok: false as const, motivo: "pedido_no_elegible" as const, mensaje: "Solo se pueden devolver pedidos ya pagados." };
    }

    const itemsPed = await tx
      .select()
      .from(schema.pedidoItems)
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));

    const devsPrevias = await tx
      .select({ id: schema.devoluciones.id })
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), eq(schema.devoluciones.pedidoCodigo, codigo), ne(schema.devoluciones.estado, "rechazada")));
    const devueltoPorProd = new Map<string, number>();
    if (devsPrevias.length) {
      const lineasPrev = await tx
        .select()
        .from(schema.devolucionLineas)
        .where(inArray(schema.devolucionLineas.devolucionId, devsPrevias.map((d) => d.id)));
      for (const l of lineasPrev) devueltoPorProd.set(l.productoId, (devueltoPorProd.get(l.productoId) ?? 0) + l.cantidad);
    }

    const lineas: Array<{ productoId: string; cantidad: number; montoBs: number }> = [];
    for (const it of p.items) {
      if (!Number.isInteger(it.cantidad) || it.cantidad <= 0) {
        return { ok: false as const, motivo: "items_invalidos" as const, mensaje: "Las cantidades a devolver deben ser enteros positivos." };
      }
      const orig = itemsPed.find((x) => x.productoId.toLowerCase() === it.productoId.trim().toLowerCase());
      if (!orig) {
        return { ok: false as const, motivo: "items_invalidos" as const, mensaje: `El producto ${it.productoId} no pertenece al pedido ${codigo}.` };
      }
      const yaDevuelto = devueltoPorProd.get(orig.productoId) ?? 0;
      if (yaDevuelto + it.cantidad > orig.cantidad) {
        return {
          ok: false as const,
          motivo: "cantidad_excedida" as const,
          mensaje: `No puede devolver ${it.cantidad} de ${orig.nombre}: quedan ${orig.cantidad - yaDevuelto} elegibles.`,
        };
      }
      devueltoPorProd.set(orig.productoId, yaDevuelto + it.cantidad);
      lineas.push({ productoId: orig.productoId, cantidad: it.cantidad, montoBs: redondear(orig.precioUnitarioBs * it.cantidad) });
    }

    const [dev] = await tx
      .insert(schema.devoluciones)
      .values({
        tenantId,
        pedidoCodigo: codigo,
        resourceId: ped.resourceId,
        motivo,
        estado: "solicitada",
      })
      .returning({ id: schema.devoluciones.id });

    await tx.insert(schema.devolucionLineas).values(lineas.map((l) => ({ tenantId, devolucionId: dev.id, ...l })));

    const montoEstimado = redondear(lineas.reduce((s, l) => s + l.montoBs, 0));
    await tx.insert(schema.tareasHumanas).values({
      tenantId,
      resourceId: ped.resourceId ?? "sin-cliente",
      motivo: "devolucion",
      pedidoCodigo: codigo,
      resumen: `Devolución #${dev.id} del pedido ${codigo} (${(await montosDe(tenantId, tx))(montoEstimado)}): ${motivo}`,
    });
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: p.resourceId ? "cliente" : "sistema",
      accion: "devolucion_solicitada",
      entidad: "devolucion",
      entidadId: String(dev.id),
      detalle: { pedidoCodigo: codigo, montoEstimado, motivo },
    });

    return { ok: true as const, devolucionId: dev.id, montoEstimadoBs: montoEstimado };
  });
}

export type ResultadoDevolucion =
  | { ok: true; devolucionId: number; estado: string }
  | { ok: false; motivo: "no_existe" | "estado_invalido"; mensaje: string };

/** SOLO PANEL. Una persona aprueba la devolución. */
export async function aprobarDevolucion(tenantId: string, devolucionId: number, usuario: string): Promise<ResultadoDevolucion> {
  if (!usuario.trim()) throw new Error("Aprobar una devolución requiere una persona identificada");
  return db.transaction(async (tx) => {
    const [previa] = await tx
      .select({ pedidoCodigo: schema.devoluciones.pedidoCodigo })
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), eq(schema.devoluciones.id, devolucionId)));
    if (!previa) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe esa devolución." };

    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, previa.pedidoCodigo)))
      .for("update");

    const [d] = await tx
      .select()
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), eq(schema.devoluciones.id, devolucionId)))
      .for("update");
    if (!d) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe esa devolución." };
    if (!ped || ped.pedidoEstado === "cancelado") {
      return { ok: false as const, motivo: "estado_invalido" as const, mensaje: "Ese pedido está cancelado." };
    }
    if (d.estado !== "solicitada") return { ok: false as const, motivo: "estado_invalido" as const, mensaje: "Esa devolución ya fue revisada." };

    const ahora = new Date();
    await tx
      .update(schema.devoluciones)
      .set({ estado: "aprobada", revisadoPor: usuario, revisadoEn: ahora })
      .where(eq(schema.devoluciones.id, devolucionId));
    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.pedidoCodigo, d.pedidoCodigo),
          eq(schema.tareasHumanas.motivo, "devolucion"),
          eq(schema.tareasHumanas.estado, "abierto"),
          sql`${schema.tareasHumanas.detalle} is distinct from 'pago_repetido'`,
        ),
      );
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "devolucion_aprobada",
      entidad: "devolucion",
      entidadId: String(devolucionId),
      detalle: { pedidoCodigo: d.pedidoCodigo },
    });
    await emitirEvento(tx, tenantId, {
      tipo: "devolucion_aprobada",
      pedidoCodigo: d.pedidoCodigo,
      resourceId: ped.resourceId ?? null,
      datos: { devolucionId },
    });
    return { ok: true as const, devolucionId, estado: "aprobada" };
  });
}

/** SOLO PANEL. Una persona rechaza la devolución con motivo. */
export async function rechazarDevolucion(tenantId: string, devolucionId: number, usuario: string, motivo: string): Promise<ResultadoDevolucion> {
  if (!usuario.trim()) throw new Error("Rechazar una devolución requiere una persona identificada");
  const motivoLimpio = motivo.trim().slice(0, 300) || "Sin motivo";
  return db.transaction(async (tx) => {
    const [previa] = await tx
      .select({ pedidoCodigo: schema.devoluciones.pedidoCodigo })
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), eq(schema.devoluciones.id, devolucionId)));
    if (!previa) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe esa devolución." };

    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, previa.pedidoCodigo)))
      .for("update");

    const [d] = await tx
      .select()
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), eq(schema.devoluciones.id, devolucionId)))
      .for("update");
    if (!d) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe esa devolución." };
    if (d.estado !== "solicitada") return { ok: false as const, motivo: "estado_invalido" as const, mensaje: "Esa devolución ya fue revisada." };

    const ahora = new Date();
    await tx
      .update(schema.devoluciones)
      .set({ estado: "rechazada", motivoRechazo: motivoLimpio, revisadoPor: usuario, revisadoEn: ahora })
      .where(eq(schema.devoluciones.id, devolucionId));
    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.pedidoCodigo, d.pedidoCodigo),
          eq(schema.tareasHumanas.motivo, "devolucion"),
          eq(schema.tareasHumanas.estado, "abierto"),
          sql`${schema.tareasHumanas.detalle} is distinct from 'pago_repetido'`,
        ),
      );
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "devolucion_rechazada",
      entidad: "devolucion",
      entidadId: String(devolucionId),
      detalle: { pedidoCodigo: d.pedidoCodigo, motivo: motivoLimpio },
    });
    await emitirEvento(tx, tenantId, {
      tipo: "devolucion_rechazada",
      pedidoCodigo: d.pedidoCodigo,
      resourceId: ped?.resourceId ?? null,
      datos: { devolucionId, motivo: motivoLimpio.slice(0, 200) },
    });
    return { ok: true as const, devolucionId, estado: "rechazada" };
  });
}

/** SOLO PANEL. Registra la recepción física del producto devuelto y, si `reintegrarStock` es true, repone stock en `models/inventario`. */
export async function recibirDevolucion(tenantId: string, devolucionId: number, usuario: string, reintegrarStock = true): Promise<ResultadoDevolucion> {
  if (!usuario.trim()) throw new Error("Recibir una devolución requiere una persona identificada");
  return db.transaction(async (tx) => {
    const [previa] = await tx
      .select({ pedidoCodigo: schema.devoluciones.pedidoCodigo })
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), eq(schema.devoluciones.id, devolucionId)));
    if (!previa) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe esa devolución." };

    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, previa.pedidoCodigo)))
      .for("update");

    const [d] = await tx
      .select()
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), eq(schema.devoluciones.id, devolucionId)))
      .for("update");
    if (!d) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe esa devolución." };
    if (!ped || ped.pedidoEstado === "cancelado") {
      return { ok: false as const, motivo: "estado_invalido" as const, mensaje: "Ese pedido está cancelado." };
    }
    if (d.estado !== "aprobada") return { ok: false as const, motivo: "estado_invalido" as const, mensaje: "Solo se puede recibir una devolución aprobada." };

    await tx
      .update(schema.devoluciones)
      .set({ estado: "recibida", reintegrarStock, recibidoEn: new Date() })
      .where(eq(schema.devoluciones.id, devolucionId));

    if (reintegrarStock) {
      const lineas = await tx
        .select()
        .from(schema.devolucionLineas)
        .where(eq(schema.devolucionLineas.devolucionId, devolucionId));
      await reponer(tx, tenantId, lineas, {
        referencia: d.pedidoCodigo,
        motivo: `devolución #${devolucionId} recibida`,
        usuario,
      });
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "devolucion_recibida",
      entidad: "devolucion",
      entidadId: String(devolucionId),
      detalle: { pedidoCodigo: d.pedidoCodigo, reintegrarStock },
    });
    return { ok: true as const, devolucionId, estado: "recibida" };
  });
}

export type ResultadoReembolso =
  | { ok: true; reembolsoId: number; montoBs: number }
  | { ok: false; motivo: "pedido_no_existe" | "no_pagado" | "monto_invalido"; mensaje: string };

/** SOLO PANEL. Registra el reembolso manual al cliente y mueve el carril de pago a `reembolsado` usando `transicionarPedido`. */
export async function registrarReembolso(
  tenantId: string,
  p: {
    pedidoCodigo: string;
    devolucionId?: number | null;
    montoBs: number;
    metodo: string;
    referencia?: string | null;
    usuario: string;
  },
): Promise<ResultadoReembolso> {
  if (!p.usuario.trim()) throw new Error("Registrar un reembolso requiere una persona identificada");
  if (!Number.isFinite(p.montoBs) || p.montoBs <= 0) {
    return { ok: false, motivo: "monto_invalido", mensaje: "El monto del reembolso debe ser mayor a 0." };
  }
  const monto = redondear(p.montoBs);
  const metodo = p.metodo.trim().slice(0, 60) || "transferencia";

  return db.transaction(async (tx) => {
    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, p.pedidoCodigo)))
      .for("update");
    if (!ped) return { ok: false as const, motivo: "pedido_no_existe" as const, mensaje: "No existe ese pedido." };
    if (ped.pagoEstado !== "pagado" && ped.pagoEstado !== "reembolsado") {
      return { ok: false as const, motivo: "no_pagado" as const, mensaje: "Solo se puede reembolsar un pedido pagado." };
    }

    const previos = await tx
      .select({ montoBs: schema.reembolsos.montoBs })
      .from(schema.reembolsos)
      .where(and(eq(schema.reembolsos.tenantId, tenantId), eq(schema.reembolsos.pedidoCodigo, p.pedidoCodigo), eq(schema.reembolsos.estado, "completado")));
    const yaReembolsado = redondear(previos.reduce((s, r) => s + r.montoBs, 0));
    const escribir = await montosDe(tenantId, tx);
    if (redondear(yaReembolsado + monto) > ped.totalBs) {
      return {
        ok: false as const,
        motivo: "monto_invalido" as const,
        mensaje: `El reembolso supera el total del pedido (disponible para reembolsar: ${escribir(redondear(ped.totalBs - yaReembolsado))}).`,
      };
    }

    const [r] = await tx
      .insert(schema.reembolsos)
      .values({
        tenantId,
        pedidoCodigo: p.pedidoCodigo,
        devolucionId: p.devolucionId ?? null,
        montoBs: monto,
        metodo,
        referencia: p.referencia?.trim().slice(0, 120) || null,
        estado: "completado",
        registradoPor: p.usuario,
      })
      .returning({ id: schema.reembolsos.id });

    const totalTrasReembolso = redondear(yaReembolsado + monto);
    if (totalTrasReembolso >= redondear(ped.totalBs) - 0.005) {
      if (ped.pagoEstado !== "reembolsado") {
        await transicionarPedido(tx, tenantId, p.pedidoCodigo, {
          pagoEstado: "reembolsado",
          usuario: p.usuario,
          notaPago: `reembolso #${r.id} (${escribir(monto)} por ${metodo})`,
          auditar: false,
        });
      }
    } else {
      await registrarHistorial(tx, tenantId, {
        pedidoCodigo: p.pedidoCodigo,
        carril: "pago",
        estadoAnterior: ped.pagoEstado,
        estadoNuevo: ped.pagoEstado,
        usuario: p.usuario,
        nota: `reembolso parcial #${r.id} (${escribir(monto)} por ${metodo})`,
      });
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: p.usuario,
      accion: "reembolso_registrado",
      entidad: "reembolso",
      entidadId: String(r.id),
      detalle: { pedidoCodigo: p.pedidoCodigo, devolucionId: p.devolucionId ?? null, montoBs: monto, metodo },
    });

    return { ok: true as const, reembolsoId: r.id, montoBs: monto };
  });
}

/** SOLO PANEL. Cierra una tarea humana de motivo `devolucion` (ej. pago duplicado ya resuelto). Deja auditoría y no emite avisos. */
export async function cerrarTareaDevolucion(
  tenantId: string,
  tareaId: number,
  usuario: string,
): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  if (!usuario.trim()) throw new Error("Cerrar una tarea requiere una persona identificada");
  return db.transaction(async (tx) => {
    const [actualizada] = await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor: usuario })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.id, tareaId),
          eq(schema.tareasHumanas.motivo, "devolucion"),
          eq(schema.tareasHumanas.estado, "abierto"),
        ),
      )
      .returning({ id: schema.tareasHumanas.id, pedidoCodigo: schema.tareasHumanas.pedidoCodigo, detalle: schema.tareasHumanas.detalle });
    if (!actualizada) {
      return { ok: false as const, mensaje: "Esa tarea ya estaba cerrada o no existe." };
    }
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "tarea_devolucion_cerrada",
      entidad: "tarea_humana",
      entidadId: String(tareaId),
      detalle: { pedidoCodigo: actualizada.pedidoCodigo, detalle: actualizada.detalle },
    });
    return { ok: true as const };
  });
}

export async function listarDevoluciones(tenantId: string, pedidoCodigo?: string) {
  const conds = [eq(schema.devoluciones.tenantId, tenantId)];
  if (pedidoCodigo) conds.push(eq(schema.devoluciones.pedidoCodigo, pedidoCodigo));
  return db.select().from(schema.devoluciones).where(and(...conds)).orderBy(asc(schema.devoluciones.id));
}
