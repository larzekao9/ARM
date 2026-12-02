import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "../db";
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

/** El pedido por pagar más reciente DE ESE CLIENTE. Un cliente nunca puede asociar su comprobante al pedido de otro. */
export async function pedidoPorPagarDe(tenantId: string, resourceId: string) {
  const [p] = await db
    .select()
    .from(schema.pedidos)
    .where(
      and(
        eq(schema.pedidos.tenantId, tenantId),
        eq(schema.pedidos.resourceId, resourceId),
        sql`${schema.pedidos.estado} in ('pendiente_pago','por_validar')`,
      ),
    )
    .orderBy(desc(schema.pedidos.numero))
    .limit(1);
  return p ?? null;
}

async function auditar(tx: Pick<typeof db, "insert">, tenantId: string, quien: string, accion: string, entidadId: string | number, detalle?: unknown) {
  await tx.insert(schema.auditoria).values({ tenantId, quien, accion, entidad: "comprobante", entidadId: String(entidadId), detalle: detalle ?? null });
}

export type ResultadoRegistro =
  | { ok: true; comprobanteId: number; pedidoCodigo: string; totalBs: number; montoLeidoBs: number | null; validaciones: Validaciones }
  | { ok: false; motivo: "sin_pedido" | "demasiados_comprobantes" };

/** Registra el comprobante como `por_validar`. NO confirma nada: una persona decide en el panel. */
export async function registrarComprobante(
  tenantId: string,
  p: { resourceId: string; imagenRef: string; imagenMime: string; extraido?: DatosExtraidos | null; ahora?: Date },
): Promise<ResultadoRegistro> {
  const pedido = await pedidoPorPagarDe(tenantId, p.resourceId);
  if (!pedido) return { ok: false, motivo: "sin_pedido" };

  const existentes = await db
    .select({ id: schema.comprobantes.id })
    .from(schema.comprobantes)
    .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, pedido.codigo)));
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
    totalBs: pedido.totalBs,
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
        montoBs: datos.montoBs,
        fechaOperacion: datos.fechaOperacion,
        nroOperacion: datos.nroOperacion,
        destinatario: datos.destinatario,
        extraido: p.extraido ?? null,
        validaciones,
      })
      .returning({ id: schema.comprobantes.id });
    await tx
      .update(schema.pedidos)
      .set({ estado: "por_validar" })
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, pedido.codigo), eq(schema.pedidos.estado, "pendiente_pago")));
    await auditar(tx, tenantId, "nova", "comprobante_registrado", c.id, { pedido: pedido.codigo, validaciones });
    return { ok: true as const, comprobanteId: c.id, pedidoCodigo: pedido.codigo, totalBs: pedido.totalBs, montoLeidoBs: datos.montoBs ?? null, validaciones };
  });
}

export type ResultadoRevision =
  | { ok: true; pedidoCodigo: string }
  | { ok: false; motivo: "no_existe" | "ya_revisado" | "operacion_duplicada" };

/** SOLO PANEL. Una persona aprueba: el pedido pasa a `pagado`. Queda auditado quién lo hizo. */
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

      // Si la operación ya fue aprobada en otro comprobante, el índice único de la base lo impide (se captura abajo).
      await tx
        .update(schema.comprobantes)
        .set({ estado: "aprobado", revisadoPor: usuario, revisadoEn: new Date() })
        .where(eq(schema.comprobantes.id, id));
      await tx
        .update(schema.pedidos)
        .set({ estado: "pagado", pagadoEn: new Date() })
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, c.pedidoCodigo)));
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

    await tx
      .update(schema.comprobantes)
      .set({ estado: "rechazado", motivoRechazo: motivoLimpio, revisadoPor: usuario, revisadoEn: new Date() })
      .where(eq(schema.comprobantes.id, id));
    // Si no queda otro comprobante por validar de ese pedido, vuelve a pendiente_pago.
    const quedan = await tx
      .select({ id: schema.comprobantes.id })
      .from(schema.comprobantes)
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, c.pedidoCodigo), eq(schema.comprobantes.estado, "por_validar")));
    if (quedan.length === 0) {
      await tx
        .update(schema.pedidos)
        .set({ estado: "pendiente_pago" })
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, c.pedidoCodigo), eq(schema.pedidos.estado, "por_validar")));
    }
    await auditar(tx, tenantId, usuario, "comprobante_rechazado", id, { pedido: c.pedidoCodigo, motivo: motivoLimpio });
    return { ok: true as const, pedidoCodigo: c.pedidoCodigo };
  });
}

export async function comprobantesPorValidar(tenantId: string) {
  return db
    .select({ c: schema.comprobantes, total: schema.pedidos.totalBs, tipoEntrega: schema.pedidos.tipoEntrega })
    .from(schema.comprobantes)
    .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.comprobantes.tenantId), eq(schema.pedidos.codigo, schema.comprobantes.pedidoCodigo)))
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
