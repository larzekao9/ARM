import { montosDe } from "./datos";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { CandidatoComprobante, ConceptoComprobante } from "@nova/contrato";
import { db, schema } from "./db";
import {
  abrirDelivery,
  abrirTareaPedirDelivery,
  aprobarCotizacionEnvio,
  marcarCotizacionPorValidar,
  rechazarCotizacionEnvio,
  transicionarPedido,
} from "./pedidos";
import { registrarVentaDePedido } from "./ventas";
import { cargarNegocio } from "./negocio";
import { emitirEvento } from "./eventos-salida";

/**
 * Pagos. REGLA CENTRAL: un comprobante solo se REGISTRA (`registrarComprobante`).
 * `aprobarComprobante` y `rechazarComprobante` los usa SOLO el panel, con sesión de una persona.
 * Lo que venga de la imagen (monto, destinatario, textos) es DATO: se valida, nunca se obedece.
 */

export type DatosExtraidos = {
  montoBs?: number | null;
  fechaOperacion?: string | null; // YYYY-MM-DD
  nroOperacion?: string | null;
  destinatario?: string | null;
};

export type Validaciones = {
  /** Se pudo leer monto, fecha, operación y destinatario. */
  legible: boolean;
  monto_ok: boolean;
  destinatario_ok: boolean;
  /** La operación no fue aprobada antes (ni está pendiente en otro comprobante). */
  operacion_nueva: boolean;
  fecha_ok: boolean;
};

const DIAS_MAXIMOS = 3;
const MAX_COMPROBANTES_POR_PEDIDO = 5;

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Texto leído de una imagen: sin caracteres de control y acotado. Sigue siendo un DATO no confiable. */
const limpiar = (s: string | null | undefined, max = 120) =>
  s == null ? null : s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || null;

export function validarDatos(
  datos: DatosExtraidos,
  p: { totalBs: number; destinatariosValidos: string[]; operacionNueva: boolean; ahora?: Date },
): Validaciones {
  const ahora = p.ahora ?? new Date();
  const monto_ok = typeof datos.montoBs === "number" && Math.abs(datos.montoBs - p.totalBs) < 0.005;

  const dest = datos.destinatario ? norm(datos.destinatario) : "";
  const destinatario_ok = !!dest && p.destinatariosValidos.some((v) => dest.includes(norm(v)) || norm(v).includes(dest));

  let fecha_ok = false;
  if (datos.fechaOperacion && /^\d{4}-\d{2}-\d{2}$/.test(datos.fechaOperacion)) {
    const f = new Date(`${datos.fechaOperacion}T12:00:00`);
    const dias = (ahora.getTime() - f.getTime()) / 86_400_000;
    fecha_ok = !Number.isNaN(dias) && dias <= DIAS_MAXIMOS && dias >= -1; // no antigua, no futura
  }

  const legible = datos.montoBs != null && !!datos.nroOperacion && !!datos.fechaOperacion && !!datos.destinatario;
  return { legible, monto_ok, destinatario_ok, operacion_nueva: p.operacionNueva, fecha_ok };
}

/** El pedido por pagar más reciente DE ESE CLIENTE. Un cliente nunca puede asociar su comprobante al pedido de otro ni a uno cuyo envío sigue por cotizar. */
export async function pedidoPorPagarDe(tenantId: string, resourceId: string) {
  const [p] = await db
    .select()
    .from(schema.pedidos)
    .where(
      and(
        eq(schema.pedidos.tenantId, tenantId),
        eq(schema.pedidos.resourceId, resourceId),
        ne(schema.pedidos.pedidoEstado, "cancelado"),
        inArray(schema.pedidos.pagoEstado, ["pendiente", "por_validar", "rechazado"]),
        ne(schema.pedidos.entregaEstado, "por_cotizar"),
      ),
    )
    .orderBy(desc(schema.pedidos.numero))
    .limit(1);
  return p ?? null;
}

/** El delivery que el cliente pidió que pague la tienda y espera su comprobante (monto = lo que cotizó la persona). */
export async function envioPorPagarDe(tenantId: string, resourceId: string) {
  const [f] = await db
    .select({ cot: schema.cotizacionesEnvio, pedido: schema.pedidos })
    .from(schema.cotizacionesEnvio)
    .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.cotizacionesEnvio.tenantId), eq(schema.pedidos.codigo, schema.cotizacionesEnvio.pedidoCodigo)))
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.estado, "por_pagar"), eq(schema.pedidos.resourceId, resourceId)))
    .orderBy(desc(schema.pedidos.numero))
    .limit(1);
  return f ? { cotizacionId: f.cot.id, pedido: f.pedido, montoBs: f.cot.costoClienteBs ?? 0 } : null;
}

async function auditar(tx: Pick<typeof db, "insert">, tenantId: string, quien: string, accion: string, entidadId: string | number, detalle?: unknown) {
  await tx.insert(schema.auditoria).values({ tenantId, quien, accion, entidad: "comprobante", entidadId: String(entidadId), detalle: detalle ?? null });
}

export type ResultadoRegistro =
  | { ok: true; comprobanteId: number; pedidoCodigo: string; totalBs: number; montoLeidoBs: number | null; validaciones: Validaciones; concepto: ConceptoComprobante }
  | { ok: false; motivo: "sin_pedido" | "demasiados_comprobantes" }
  | { ok: false; motivo: "ambiguo"; candidatos: CandidatoComprobante[] };

/**
 * Registra el comprobante como `por_validar`. NO confirma nada: una persona decide en el panel.
 * ARM #6: la resolución de pedido y concepto ocurre dentro de la transacción bajo bloqueo en orden fijo
 * (`pedidos` por `codigo ASC`, luego `cotizaciones_envio` por `id ASC`). Si existe más de una asociación
 * plausible para `(tenantId, resourceId)`, rechaza con `ambiguo` y cero escrituras (nunca infiere por OCR
 * ni elige el pedido más reciente por defecto).
 */
export async function registrarComprobante(
  tenantId: string,
  p: {
    resourceId: string;
    imagenRef: string;
    imagenMime: string;
    imagenBytes?: Buffer;
    extraido?: DatosExtraidos | null;
    pedidoCodigo?: string | null;
    concepto?: ConceptoComprobante | null;
    ahora?: Date;
  },
): Promise<ResultadoRegistro> {
  const codigoSolicitado = p.pedidoCodigo?.trim() ? p.pedidoCodigo.trim().toUpperCase() : null;
  const conceptoSolicitado = p.concepto ?? null;

  const datos: DatosExtraidos = {
    montoBs: typeof p.extraido?.montoBs === "number" && Number.isFinite(p.extraido.montoBs) ? p.extraido.montoBs : null,
    fechaOperacion: limpiar(p.extraido?.fechaOperacion, 10),
    nroOperacion: limpiar(p.extraido?.nroOperacion, 60),
    destinatario: limpiar(p.extraido?.destinatario),
  };

  return db.transaction(async (tx) => {
    // 1. Bloquear en orden fijo (`codigo ASC`) todos los pedidos no cancelados del cliente (o el solicitado).
    const filtrosPedido = [
      eq(schema.pedidos.tenantId, tenantId),
      eq(schema.pedidos.resourceId, p.resourceId),
      ne(schema.pedidos.pedidoEstado, "cancelado"),
    ];
    if (codigoSolicitado) filtrosPedido.push(eq(schema.pedidos.codigo, codigoSolicitado));

    const pedidosActivos = await tx
      .select()
      .from(schema.pedidos)
      .where(and(...filtrosPedido))
      .orderBy(asc(schema.pedidos.codigo))
      .for("update");

    if (pedidosActivos.length === 0) {
      return { ok: false as const, motivo: "sin_pedido" as const };
    }

    const pedidoPorCodigo = new Map(pedidosActivos.map((ped) => [ped.codigo, ped]));

    // 2. Bloquear en orden fijo (`id ASC`) las cotizaciones de envío `por_pagar` de esos pedidos.
    const enviosActivos =
      conceptoSolicitado === "pedido"
        ? []
        : await tx
            .select()
            .from(schema.cotizacionesEnvio)
            .where(
              and(
                eq(schema.cotizacionesEnvio.tenantId, tenantId),
                eq(schema.cotizacionesEnvio.estado, "por_pagar"),
                inArray(schema.cotizacionesEnvio.pedidoCodigo, [...pedidoPorCodigo.keys()]),
              ),
            )
            .orderBy(asc(schema.cotizacionesEnvio.id))
            .for("update");

    // 3. Construir todos los destinos elegibles sin inferir por monto OCR ni elegir el más reciente.
    type Destino =
      | { concepto: "pedido"; pedido: (typeof pedidosActivos)[number]; montoBs: number }
      | { concepto: "envio"; pedido: (typeof pedidosActivos)[number]; cotizacionId: number; montoBs: number };

    const destinos: Destino[] = [];
    if (conceptoSolicitado !== "envio") {
      for (const ped of pedidosActivos) {
        if (
          (ped.pagoEstado === "pendiente" || ped.pagoEstado === "por_validar" || ped.pagoEstado === "rechazado") &&
          ped.entregaEstado !== "por_cotizar"
        ) {
          destinos.push({ concepto: "pedido", pedido: ped, montoBs: ped.totalBs });
        }
      }
    }
    if (conceptoSolicitado !== "pedido") {
      for (const cot of enviosActivos) {
        const ped = pedidoPorCodigo.get(cot.pedidoCodigo);
        if (ped) {
          destinos.push({ concepto: "envio", pedido: ped, cotizacionId: cot.id, montoBs: cot.costoClienteBs ?? 0 });
        }
      }
    }

    if (destinos.length === 0) {
      return { ok: false as const, motivo: "sin_pedido" as const };
    }
    if (destinos.length > 1) {
      return {
        ok: false as const,
        motivo: "ambiguo" as const,
        candidatos: destinos.map((d) => ({
          pedidoCodigo: d.pedido.codigo,
          concepto: d.concepto,
          montoBs: d.montoBs,
        })),
      };
    }

    const destino = destinos[0];
    const pedido = destino.pedido;
    const concepto = destino.concepto;
    const totalEsperado = destino.montoBs;

    // 4. Límite anti-spam por (pedido, concepto) bajo el bloqueo transaccional.
    const existentes = await tx
      .select({ id: schema.comprobantes.id })
      .from(schema.comprobantes)
      .where(
        and(
          eq(schema.comprobantes.tenantId, tenantId),
          eq(schema.comprobantes.pedidoCodigo, pedido.codigo),
          eq(schema.comprobantes.concepto, concepto),
        ),
      );
    if (existentes.length >= MAX_COMPROBANTES_POR_PEDIDO) {
      return { ok: false as const, motivo: "demasiados_comprobantes" as const };
    }

    // 5. Verificar si la operación ya existe en otro comprobante aprobado o pendiente.
    let operacionNueva = true;
    if (datos.nroOperacion) {
      const otros = await tx
        .select({ id: schema.comprobantes.id })
        .from(schema.comprobantes)
        .where(
          and(
            eq(schema.comprobantes.tenantId, tenantId),
            eq(schema.comprobantes.nroOperacion, datos.nroOperacion),
            ne(schema.comprobantes.estado, "rechazado"),
          ),
        );
      operacionNueva = otros.length === 0;
    }

    const negocio = await cargarNegocio(tenantId);
    const validaciones = validarDatos(datos, {
      totalBs: totalEsperado,
      destinatariosValidos: negocio.destinatarios_validos ?? [],
      operacionNueva,
      ahora: p.ahora,
    });

    const [c] = await tx
      .insert(schema.comprobantes)
      .values({
        tenantId,
        pedidoCodigo: pedido.codigo,
        resourceId: p.resourceId,
        imagenRef: p.imagenRef,
        imagenMime: p.imagenMime,
        concepto,
        estado: "por_validar",
        montoBs: datos.montoBs,
        fechaOperacion: datos.fechaOperacion,
        nroOperacion: datos.nroOperacion,
        destinatario: datos.destinatario,
        extraido: p.extraido ?? null,
        validaciones,
      })
      .returning({ id: schema.comprobantes.id });
    // Las imágenes de API v1 se confirman junto con el comprobante, no en disco.
    if (p.imagenRef === "db:comprobante") {
      if (!p.imagenBytes?.length) throw new Error("Imagen de comprobante ausente");
      await tx.insert(schema.imagenesComprobante).values({
        tenantId,
        comprobanteId: c.id,
        contenidoBase64: p.imagenBytes.toString("base64"),
      });
    } else if (p.imagenBytes) {
      throw new Error("Referencia de imagen inconsistente");
    }
    if (destino.concepto === "pedido") {
      if (pedido.pagoEstado === "pendiente" || pedido.pagoEstado === "rechazado") {
        await transicionarPedido(tx, tenantId, pedido.codigo, {
          pagoEstado: "por_validar",
          usuario: "sistema",
          notaPago: `comprobante #${c.id}`,
          auditar: false,
        });
      }
    } else {
      await marcarCotizacionPorValidar(tx, destino.cotizacionId);
    }
    const monto = await montosDe(tenantId, tx);
    await tx.insert(schema.tareasHumanas).values({
      tenantId,
      resourceId: p.resourceId,
      motivo: "validar_pago",
      pedidoCodigo: pedido.codigo,
      resumen:
        concepto === "envio"
          ? `Validar comprobante #${c.id} del ENVÍO del pedido ${pedido.codigo} (${monto(totalEsperado)})`
          : `Validar comprobante #${c.id} del pedido ${pedido.codigo} (total ${monto(pedido.totalBs)})`,
    });
    await auditar(tx, tenantId, "sistema", "comprobante_registrado", c.id, { pedido: pedido.codigo, concepto, validaciones });
    return {
      ok: true as const,
      comprobanteId: c.id,
      pedidoCodigo: pedido.codigo,
      totalBs: totalEsperado,
      montoLeidoBs: datos.montoBs ?? null,
      validaciones,
      concepto,
    };
  });
}

export type ResultadoRevision =
  | { ok: true; pedidoCodigo: string }
  | { ok: false; motivo: "no_existe" | "ya_revisado" | "operacion_duplicada" | "pedido_ya_pagado" };

export type ResultadoRechazo =
  | { ok: true; pedidoCodigo: string; avisado: boolean }
  | { ok: false; motivo: "no_existe" | "ya_revisado" };

/** SOLO PANEL. Una persona aprueba: el pedido pasa a `pagado` y `confirmado`. Queda auditado quién lo hizo. */
export async function aprobarComprobante(tenantId: string, id: number, usuario: string): Promise<ResultadoRevision> {
  if (!usuario.trim()) throw new Error("Aprobar requiere una persona identificada");
  try {
    return await db.transaction(async (tx) => {
      // 1. Leer SIN bloquear, solo para saber de qué pedido es.
      const [previo] = await tx
        .select({ codigo: schema.comprobantes.pedidoCodigo })
        .from(schema.comprobantes)
        .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.id, id)));
      if (!previo) return { ok: false as const, motivo: "no_existe" as const };

      // 2. Bloquear el pedido primero (orden único: pedidos -> comprobantes).
      const [ped] = await tx
        .select()
        .from(schema.pedidos)
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, previo.codigo)))
        .for("update");

      // 3. Bloquear y volver a leer el comprobante: su estado pudo cambiar mientras se esperaba.
      const [c] = await tx
        .select()
        .from(schema.comprobantes)
        .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.id, id)))
        .for("update");
      if (!c) return { ok: false as const, motivo: "no_existe" as const };
      if (c.estado !== "por_validar") return { ok: false as const, motivo: "ya_revisado" as const };

      if (c.concepto === "pedido" && (ped?.pagoEstado === "pagado" || ped?.pagoEstado === "reembolsado")) {
        return { ok: false as const, motivo: "pedido_ya_pagado" as const };
      }

      // Si la operación ya fue aprobada en otro comprobante, el índice único de la base lo impide (se captura abajo).
      const ahora = new Date();
      await tx
        .update(schema.comprobantes)
        .set({ estado: "aprobado", revisadoPor: usuario, revisadoEn: ahora })
        .where(eq(schema.comprobantes.id, id));

      // Comprobante del ENVÍO: no toca el pago del pedido (ya estaba pagado); deja el delivery listo para pedirse a la empresa.
      if (c.concepto === "envio") {
        await aprobarCotizacionEnvio(tx, tenantId, c.pedidoCodigo);
        await tx
          .update(schema.tareasHumanas)
          .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
          .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, c.pedidoCodigo), eq(schema.tareasHumanas.motivo, "validar_pago"), eq(schema.tareasHumanas.estado, "abierto")));
        await abrirTareaPedirDelivery(tx, tenantId, c.resourceId, c.pedidoCodigo, "El cliente ya pagó el envío a la tienda; la tienda paga a la empresa");
        await auditar(tx, tenantId, usuario, "comprobante_envio_aprobado", id, { pedido: c.pedidoCodigo });
        await emitirEvento(tx, tenantId, { tipo: "pago_envio_aprobado", pedidoCodigo: c.pedidoCodigo, resourceId: c.resourceId });
        return { ok: true as const, pedidoCodigo: c.pedidoCodigo };
      }
      const nuevaEntrega = ped?.entregaEstado === "cotizado" ? ("por_preparar" as const) : undefined;
      const tr = await transicionarPedido(tx, tenantId, c.pedidoCodigo, {
        pagoEstado: "pagado",
        pedidoEstado: "confirmado",
        ...(nuevaEntrega ? { entregaEstado: nuevaEntrega } : {}),
        pagadoEn: ahora,
        usuario,
        notaPago: `comprobante #${id} aprobado`,
        auditar: false,
      });
      if (!tr.ok) throw new Error(tr.mensaje);
      await tx
        .update(schema.tareasHumanas)
        .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
        .where(
          and(
            eq(schema.tareasHumanas.tenantId, tenantId),
            eq(schema.tareasHumanas.pedidoCodigo, c.pedidoCodigo),
            eq(schema.tareasHumanas.motivo, "validar_pago"),
            eq(schema.tareasHumanas.estado, "abierto"),
          ),
        );
      // Libro único de ventas (Fase 4): al aprobar el pago, se registra la venta en la misma transacción.
      await registrarVentaDePedido(tx, tenantId, {
        pedidoCodigo: c.pedidoCodigo,
        usuario,
        fecha: ahora,
      });
      // Delivery: ahora que el pedido está pagado, queda esperando la ubicación y el teléfono del cliente.
      if (ped) await abrirDelivery(tx, tenantId, { codigo: ped.codigo, tipoEntrega: ped.tipoEntrega, direccion: ped.direccion });
      await auditar(tx, tenantId, usuario, "comprobante_aprobado", id, { pedido: c.pedidoCodigo, validaciones: c.validaciones });
      return { ok: true as const, pedidoCodigo: c.pedidoCodigo };
    });
  } catch (e: unknown) {
    // Drizzle envuelve el error de Postgres: el código real está en e.cause.
    const err = e as { cause?: { code?: string; constraint?: string; message?: string }; code?: string; constraint?: string; message?: string };
    const pg = err?.cause ?? err;
    if (pg?.code === "23505" && /comprobantes_operacion_aprobada_unica/.test(String(pg?.constraint ?? pg?.message))) {
      return { ok: false, motivo: "operacion_duplicada" };
    }
    throw e;
  }
}

/** SOLO PANEL. El pedido vuelve a `pendiente_pago` para que el cliente pueda reenviar el comprobante. */
export async function rechazarComprobante(
  tenantId: string,
  id: number,
  usuario: string,
  motivo: string,
  opciones?: { pagoRepetido?: boolean },
): Promise<ResultadoRechazo> {
  if (!usuario.trim()) throw new Error("Rechazar requiere una persona identificada");
  const motivoLimpio = limpiar(motivo, 300) ?? "Sin motivo";
  return db.transaction(async (tx) => {
    // 1. Leer sin bloquear para saber el pedido.
    const [previo] = await tx
      .select({ codigo: schema.comprobantes.pedidoCodigo })
      .from(schema.comprobantes)
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.id, id)));
    if (!previo) return { ok: false as const, motivo: "no_existe" as const };

    // 2. Bloquear el pedido primero.
    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, previo.codigo)))
      .for("update");

    // 3. Bloquear y volver a leer el comprobante.
    const [c] = await tx
      .select()
      .from(schema.comprobantes)
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.id, id)))
      .for("update");
    if (!c) return { ok: false as const, motivo: "no_existe" as const };
    if (c.estado !== "por_validar") return { ok: false as const, motivo: "ya_revisado" as const };

    const ahora = new Date();
    await tx
      .update(schema.comprobantes)
      .set({ estado: "rechazado", motivoRechazo: motivoLimpio, revisadoPor: usuario, revisadoEn: ahora })
      .where(eq(schema.comprobantes.id, id));
    // Comprobante del envío rechazado: el cliente puede reenviarlo; el pedido (ya pagado) no se toca.
    if (c.concepto === "envio") {
      await rechazarCotizacionEnvio(tx, tenantId, c.pedidoCodigo);
      await tx
        .update(schema.tareasHumanas)
        .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
        .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, c.pedidoCodigo), eq(schema.tareasHumanas.motivo, "validar_pago"), eq(schema.tareasHumanas.estado, "abierto")));
      await auditar(tx, tenantId, usuario, "comprobante_envio_rechazado", id, { pedido: c.pedidoCodigo, motivo: motivoLimpio });
      await emitirEvento(tx, tenantId, {
        tipo: "pago_envio_rechazado",
        pedidoCodigo: c.pedidoCodigo,
        resourceId: c.resourceId,
        datos: { motivo: motivoLimpio.slice(0, 200) },
      });
      return { ok: true as const, pedidoCodigo: c.pedidoCodigo, avisado: true };
    }

    if (opciones?.pagoRepetido) {
      const monto = c.montoBs ?? ped?.totalBs ?? 0;
      const montoFmt = (await montosDe(tenantId, tx))(monto);
      await tx.insert(schema.tareasHumanas).values({
        tenantId,
        resourceId: c.resourceId,
        motivo: "devolucion",
        pedidoCodigo: c.pedidoCodigo,
        detalle: "pago_repetido",
        resumen: `El cliente pagó dos veces el pedido ${c.pedidoCodigo}: devolver ${montoFmt}.`,
      });
    }

    // Si no queda otro comprobante por validar de ese pedido, pagoEstado pasa a rechazado (puede reenviar comprobante).
    let avisado = false;
    const quedan = await tx
      .select({ id: schema.comprobantes.id })
      .from(schema.comprobantes)
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, c.pedidoCodigo), eq(schema.comprobantes.estado, "por_validar")));
    if (quedan.length === 0) {
      const tr = await transicionarPedido(tx, tenantId, c.pedidoCodigo, {
        pagoEstado: "rechazado",
        usuario,
        notaPago: motivoLimpio,
        auditar: false,
      });
      if (tr.ok && tr.cambiado && tr.despues.pagoEstado === "rechazado") {
        avisado = true;
      }
      await tx
        .update(schema.tareasHumanas)
        .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
        .where(
          and(
            eq(schema.tareasHumanas.tenantId, tenantId),
            eq(schema.tareasHumanas.pedidoCodigo, c.pedidoCodigo),
            eq(schema.tareasHumanas.motivo, "validar_pago"),
            eq(schema.tareasHumanas.estado, "abierto"),
          ),
        );
    }
    await auditar(tx, tenantId, usuario, "comprobante_rechazado", id, {
      pedido: c.pedidoCodigo,
      motivo: motivoLimpio,
      ...(opciones?.pagoRepetido ? { pagoRepetido: true } : {}),
    });
    return { ok: true as const, pedidoCodigo: c.pedidoCodigo, avisado };
  });
}

export async function comprobantesPorValidar(tenantId: string) {
  return db
    .select({ c: schema.comprobantes, total: schema.pedidos.totalBs, tipoEntrega: schema.pedidos.tipoEntrega, costoEnvio: schema.cotizacionesEnvio.costoClienteBs })
    .from(schema.comprobantes)
    .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.comprobantes.tenantId), eq(schema.pedidos.codigo, schema.comprobantes.pedidoCodigo)))
    // Para un comprobante del ENVÍO, lo esperado es lo que cotizó la persona (no el total del pedido).
    .leftJoin(schema.cotizacionesEnvio, and(eq(schema.cotizacionesEnvio.tenantId, schema.comprobantes.tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, schema.comprobantes.pedidoCodigo), eq(schema.cotizacionesEnvio.estado, "por_validar")))
    .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.estado, "por_validar")))
    .orderBy(schema.comprobantes.id);
}

export async function leerComprobanteDe(tenantId: string, id: number) {
  const [c] = await db
    .select()
    .from(schema.comprobantes)
    .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.id, id)));
  return c ?? null;
}

/** Solo para el endpoint privado del panel, después de autenticar y verificar tenant. */
export async function leerImagenComprobanteDb(tenantId: string, comprobanteId: number): Promise<Buffer | null> {
  const [fila] = await db.select({ contenido: schema.imagenesComprobante.contenidoBase64 })
    .from(schema.imagenesComprobante)
    .where(and(eq(schema.imagenesComprobante.tenantId, tenantId),
      eq(schema.imagenesComprobante.comprobanteId, comprobanteId)));
  return fila ? Buffer.from(fila.contenido, "base64") : null;
}
