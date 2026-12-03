import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { abrirDelivery, abrirTareaPedirDelivery } from "./cotizaciones";
import { emitirEventoArm } from "./eventos";
import { registrarHistorial } from "./historial";
import { cargarNegocio } from "./negocio";

/**
 * Pagos. REGLA CENTRAL: el AGENTE solo REGISTRA comprobantes (`registrarComprobante`).
 * `aprobarComprobante` y `rechazarComprobante` los usa SOLO el panel, con sesión de una persona.
 * Estas dos funciones NO están ni deben estar entre las herramientas de Nova.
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
        sql`${schema.pedidos.estado} in ('pendiente_pago','por_validar')`,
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
  | { ok: true; comprobanteId: number; pedidoCodigo: string; totalBs: number; montoLeidoBs: number | null; validaciones: Validaciones; concepto: "pedido" | "envio" }
  | { ok: false; motivo: "sin_pedido" | "demasiados_comprobantes" };

/** Registra el comprobante como `por_validar`. NO confirma nada: una persona decide en el panel. */
export async function registrarComprobante(
  tenantId: string,
  p: { resourceId: string; imagenRef: string; imagenMime: string; extraido?: DatosExtraidos | null; ahora?: Date },
): Promise<ResultadoRegistro> {
  // ¿Paga los productos de un pedido o el delivery (cuando pidió que lo pague la tienda)? Si hay las dos cosas, manda el monto de la imagen.
  const pedidoPago = await pedidoPorPagarDe(tenantId, p.resourceId);
  const envioPago = await envioPorPagarDe(tenantId, p.resourceId);
  const leido = typeof p.extraido?.montoBs === "number" ? p.extraido.montoBs : null;
  const esDelEnvio = !!envioPago && (!pedidoPago || (leido != null && Math.abs(leido - envioPago.montoBs) < 0.01 && Math.abs(leido - pedidoPago.totalBs) >= 0.01));
  const concepto: "pedido" | "envio" = esDelEnvio ? "envio" : "pedido";
  const pedido = esDelEnvio ? envioPago!.pedido : pedidoPago;
  if (!pedido) return { ok: false, motivo: "sin_pedido" };
  const totalEsperado = esDelEnvio ? envioPago!.montoBs : pedido.totalBs;

  const existentes = await db
    .select({ id: schema.comprobantes.id })
    .from(schema.comprobantes)
    .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, pedido.codigo), eq(schema.comprobantes.concepto, concepto)));
  if (existentes.length >= MAX_COMPROBANTES_POR_PEDIDO) return { ok: false, motivo: "demasiados_comprobantes" };

  const negocio = await cargarNegocio(tenantId);
  const datos: DatosExtraidos = {
    montoBs: typeof p.extraido?.montoBs === "number" && Number.isFinite(p.extraido.montoBs) ? p.extraido.montoBs : null,
    fechaOperacion: limpiar(p.extraido?.fechaOperacion, 10),
    nroOperacion: limpiar(p.extraido?.nroOperacion, 60),
    destinatario: limpiar(p.extraido?.destinatario),
  };

  // ¿Ya existe esa operación en otro comprobante aprobado o pendiente?
  let operacionNueva = true;
  if (datos.nroOperacion) {
    const otros = await db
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

  const validaciones = validarDatos(datos, {
    totalBs: totalEsperado,
    destinatariosValidos: negocio.destinatarios_validos ?? [],
    operacionNueva,
    ahora: p.ahora,
  });

  return db.transaction(async (tx) => {
    const [c] = await tx
      .insert(schema.comprobantes)
      .values({
        tenantId,
        pedidoCodigo: pedido.codigo,
        resourceId: p.resourceId,
        imagenRef: p.imagenRef,
        imagenMime: p.imagenMime,
        concepto,
        montoBs: datos.montoBs,
        fechaOperacion: datos.fechaOperacion,
        nroOperacion: datos.nroOperacion,
        destinatario: datos.destinatario,
        extraido: p.extraido ?? null,
        validaciones,
      })
      .returning({ id: schema.comprobantes.id });
    if (concepto === "pedido") {
      await tx
        .update(schema.pedidos)
        .set({ estado: "por_validar", pagoEstado: "por_validar" })
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, pedido.codigo), eq(schema.pedidos.estado, "pendiente_pago")));
      await registrarHistorial(tx, tenantId, {
        pedidoCodigo: pedido.codigo,
        carril: "pago",
        estadoAnterior: pedido.pagoEstado,
        estadoNuevo: "por_validar",
        usuario: "nova",
        nota: `comprobante #${c.id}`,
      });
    } else {
      await tx.update(schema.cotizacionesEnvio).set({ estado: "por_validar" }).where(eq(schema.cotizacionesEnvio.id, envioPago!.cotizacionId));
    }
    await tx.insert(schema.tareasHumanas).values({
      tenantId,
      resourceId: p.resourceId,
      motivo: "validar_pago",
      pedidoCodigo: pedido.codigo,
      silenciaAgente: false,
      resumen: concepto === "envio"
        ? `Validar comprobante #${c.id} del ENVÍO del pedido ${pedido.codigo} (Bs ${totalEsperado})`
        : `Validar comprobante #${c.id} del pedido ${pedido.codigo} (total Bs ${pedido.totalBs})`,
    });
    await auditar(tx, tenantId, "nova", "comprobante_registrado", c.id, { pedido: pedido.codigo, concepto, validaciones });
    return { ok: true as const, comprobanteId: c.id, pedidoCodigo: pedido.codigo, totalBs: totalEsperado, montoLeidoBs: datos.montoBs ?? null, validaciones, concepto };
  });
}

export type ResultadoRevision =
  | { ok: true; pedidoCodigo: string }
  | { ok: false; motivo: "no_existe" | "ya_revisado" | "operacion_duplicada" };

/** SOLO PANEL. Una persona aprueba: el pedido pasa a `pagado` y `confirmado`. Queda auditado quién lo hizo. */
export async function aprobarComprobante(tenantId: string, id: number, usuario: string): Promise<ResultadoRevision> {
  if (!usuario.trim()) throw new Error("Aprobar requiere una persona identificada");
  try {
    return await db.transaction(async (tx) => {
      const [c] = await tx
        .select()
        .from(schema.comprobantes)
        .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.id, id)))
        .for("update");
      if (!c) return { ok: false as const, motivo: "no_existe" as const };
      if (c.estado !== "por_validar") return { ok: false as const, motivo: "ya_revisado" as const };

      const [ped] = await tx
        .select()
        .from(schema.pedidos)
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, c.pedidoCodigo)))
        .for("update");

      // Si la operación ya fue aprobada en otro comprobante, el índice único de la base lo impide (se captura abajo).
      const ahora = new Date();
      await tx
        .update(schema.comprobantes)
        .set({ estado: "aprobado", revisadoPor: usuario, revisadoEn: ahora })
        .where(eq(schema.comprobantes.id, id));

      // Comprobante del ENVÍO: no toca el pago del pedido (ya estaba pagado); deja el delivery listo para pedirse a la empresa.
      if (c.concepto === "envio") {
        await tx
          .update(schema.cotizacionesEnvio)
          .set({ estado: "aceptada" })
          .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, c.pedidoCodigo), eq(schema.cotizacionesEnvio.estado, "por_validar")));
        await tx
          .update(schema.tareasHumanas)
          .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
          .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, c.pedidoCodigo), eq(schema.tareasHumanas.motivo, "validar_pago"), eq(schema.tareasHumanas.estado, "abierto")));
        await abrirTareaPedirDelivery(tx, tenantId, c.resourceId, c.pedidoCodigo, "El cliente ya pagó el envío a la tienda; la tienda paga a la empresa");
        await emitirEventoArm(tx, tenantId, { tipo: "pago_aprobado", resourceId: c.resourceId, pedidoCodigo: c.pedidoCodigo, payload: { pedidoCodigo: c.pedidoCodigo, comprobanteId: id, concepto: "envio" } });
        await auditar(tx, tenantId, usuario, "comprobante_envio_aprobado", id, { pedido: c.pedidoCodigo });
        return { ok: true as const, pedidoCodigo: c.pedidoCodigo };
      }
      const nuevaEntrega = ped?.entregaEstado === "cotizado" ? "por_preparar" : ped?.entregaEstado ?? "por_preparar";
      await tx
        .update(schema.pedidos)
        .set({ estado: "pagado", pagoEstado: "pagado", pedidoEstado: "confirmado", entregaEstado: nuevaEntrega, pagadoEn: ahora })
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, c.pedidoCodigo)));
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
      await registrarHistorial(tx, tenantId, {
        pedidoCodigo: c.pedidoCodigo,
        carril: "pago",
        estadoAnterior: ped?.pagoEstado ?? "por_validar",
        estadoNuevo: "pagado",
        usuario,
        nota: `comprobante #${id} aprobado`,
      });
      await registrarHistorial(tx, tenantId, {
        pedidoCodigo: c.pedidoCodigo,
        carril: "pedido",
        estadoAnterior: ped?.pedidoEstado ?? "creado",
        estadoNuevo: "confirmado",
        usuario,
      });
      if (ped?.entregaEstado === "cotizado") {
        await registrarHistorial(tx, tenantId, {
          pedidoCodigo: c.pedidoCodigo,
          carril: "envio",
          estadoAnterior: "cotizado",
          estadoNuevo: "por_preparar",
          usuario,
        });
      }
      // Delivery: ahora que el pedido está pagado, queda esperando la ubicación y el teléfono del cliente.
      if (ped) await abrirDelivery(tx, tenantId, { codigo: ped.codigo, tipoEntrega: ped.tipoEntrega, direccion: ped.direccion });
      await emitirEventoArm(tx, tenantId, {
        tipo: "pago_aprobado",
        resourceId: ped?.resourceId ?? c.resourceId,
        pedidoCodigo: c.pedidoCodigo,
        payload: { pedidoCodigo: c.pedidoCodigo, comprobanteId: id, totalBs: ped?.totalBs ?? null },
      });
      await auditar(tx, tenantId, usuario, "comprobante_aprobado", id, { pedido: c.pedidoCodigo, validaciones: c.validaciones });
      return { ok: true as const, pedidoCodigo: c.pedidoCodigo };
    });
  } catch (e: any) {
    // Drizzle envuelve el error de Postgres: el código real está en e.cause.
    const pg = e?.cause ?? e;
    if (pg?.code === "23505" && /comprobantes_operacion_aprobada_unica/.test(String(pg?.constraint ?? pg?.message))) {
      return { ok: false, motivo: "operacion_duplicada" };
    }
    throw e;
  }
}

/** SOLO PANEL. El pedido vuelve a `pendiente_pago` para que el cliente pueda reenviar el comprobante. */
export async function rechazarComprobante(tenantId: string, id: number, usuario: string, motivo: string): Promise<ResultadoRevision> {
  if (!usuario.trim()) throw new Error("Rechazar requiere una persona identificada");
  const motivoLimpio = limpiar(motivo, 300) ?? "Sin motivo";
  return db.transaction(async (tx) => {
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
      await tx
        .update(schema.cotizacionesEnvio)
        .set({ estado: "por_pagar" })
        .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, c.pedidoCodigo), eq(schema.cotizacionesEnvio.estado, "por_validar")));
      await tx
        .update(schema.tareasHumanas)
        .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
        .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, c.pedidoCodigo), eq(schema.tareasHumanas.motivo, "validar_pago"), eq(schema.tareasHumanas.estado, "abierto")));
      await emitirEventoArm(tx, tenantId, { tipo: "pago_rechazado", resourceId: c.resourceId, pedidoCodigo: c.pedidoCodigo, payload: { pedidoCodigo: c.pedidoCodigo, comprobanteId: id, motivo: motivoLimpio, concepto: "envio" } });
      await auditar(tx, tenantId, usuario, "comprobante_envio_rechazado", id, { pedido: c.pedidoCodigo, motivo: motivoLimpio });
      return { ok: true as const, pedidoCodigo: c.pedidoCodigo };
    }
    // Si no queda otro comprobante por validar de ese pedido, vuelve a pendiente_pago (y pagoEstado = rechazado).
    const quedan = await tx
      .select({ id: schema.comprobantes.id })
      .from(schema.comprobantes)
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, c.pedidoCodigo), eq(schema.comprobantes.estado, "por_validar")));
    if (quedan.length === 0) {
      await tx
        .update(schema.pedidos)
        .set({ estado: "pendiente_pago", pagoEstado: "rechazado" })
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, c.pedidoCodigo), eq(schema.pedidos.estado, "por_validar")));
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
      await registrarHistorial(tx, tenantId, {
        pedidoCodigo: c.pedidoCodigo,
        carril: "pago",
        estadoAnterior: "por_validar",
        estadoNuevo: "rechazado",
        usuario,
        nota: motivoLimpio,
      });
    }
    await emitirEventoArm(tx, tenantId, {
      tipo: "pago_rechazado",
      resourceId: c.resourceId,
      pedidoCodigo: c.pedidoCodigo,
      payload: { pedidoCodigo: c.pedidoCodigo, comprobanteId: id, motivo: motivoLimpio },
    });
    await auditar(tx, tenantId, usuario, "comprobante_rechazado", id, { pedido: c.pedidoCodigo, motivo: motivoLimpio });
    return { ok: true as const, pedidoCodigo: c.pedidoCodigo };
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
