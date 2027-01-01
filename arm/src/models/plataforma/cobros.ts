import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db";
import { registrarAuditoriaPlataforma } from "./auditoria";
import { marcarCambio } from "./suscripciones";

export type MetodoCobro = "qr" | "transferencia" | "efectivo" | "cortesia";

/** Suma un mes calendario a una fecha AAAA-MM-DD (31 de enero → 28/29 de febrero). */
export function sumarUnMesCalendario(fechaIso: string): string {
  const [y, m, d] = fechaIso.split("-").map(Number);
  const sigMes = m === 12 ? 1 : m + 1;
  const sigAnio = m === 12 ? y + 1 : y;
  const ultimoDia = new Date(Date.UTC(sigAnio, sigMes, 0)).getUTCDate();
  const dia = Math.min(d, ultimoDia);
  return `${String(sigAnio).padStart(4, "0")}-${String(sigMes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Suma (o resta, si negativo) días calendario a una fecha AAAA-MM-DD sin desvío de zona. */
export function sumarDiasIso(fechaIso: string, dias: number): string {
  const [y, m, d] = fechaIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dias));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Fecha actual en zona America/La_Paz como AAAA-MM-DD. */
export function hoyLaPaz(ahora = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/La_Paz",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ahora);
  const y = partes.find((p) => p.type === "year")?.value ?? "2026";
  const m = partes.find((p) => p.type === "month")?.value ?? "01";
  const d = partes.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

/** True si `venceEn` ya superó los 5 días completos de gracia en hora de La Paz. */
export function estaVencidoPasadaGracia(venceEn: string | null, ahora = new Date()): boolean {
  if (!venceEn) return false;
  const corteIso = sumarDiasIso(hoyLaPaz(ahora), -5);
  return venceEn < corteIso;
}

export type AvisoServicio = { nivel: "discreto" | "visible"; texto: string } | null;

/** Lo que ve el dueño sobre su plan: 7 días antes, al vencer, durante la gracia y ya suspendido (8.2). */
export function avisoDelServicio(
  s: { servicio: "activo" | "suspendido"; venceEn: string | null },
  ahora = new Date(),
): AvisoServicio {
  if (s.servicio === "suspendido") {
    return {
      nivel: "visible",
      texto: "Su servicio está suspendido y el agente no atiende. Sus datos están a salvo: puede seguir con sus chats y pedidos.",
    };
  }
  if (!s.venceEn) return null;
  const hoy = hoyLaPaz(ahora);
  const fecha = s.venceEn.split("-").reverse().join("/");
  if (s.venceEn < hoy) {
    return { nivel: "visible", texto: `Su plan venció el ${fecha}. Renuévelo hasta el ${sumarDiasIso(s.venceEn, 5).split("-").reverse().join("/")} para que su agente siga atendiendo.` };
  }
  if (s.venceEn === hoy) return { nivel: "visible", texto: "Su plan vence hoy. Renuévelo para que su agente siga atendiendo." };
  if (s.venceEn <= sumarDiasIso(hoy, 7)) return { nivel: "discreto", texto: `Su plan vence el ${fecha}.` };
  return null;
}

async function recalcularVencimiento(tx: Tx, tenantId: string): Promise<string | null> {
  const [row] = await tx
    .select({ maxHasta: sql<string | null>`MAX(${schema.cobrosPlataforma.hasta})` })
    .from(schema.cobrosPlataforma)
    .where(and(eq(schema.cobrosPlataforma.tenantId, tenantId), isNull(schema.cobrosPlataforma.anuladoEn)));
  const venceEn = row?.maxHasta ?? null;
  await tx
    .update(schema.suscripciones)
    .set({ venceEn, actualizado: sql`now()` })
    .where(eq(schema.suscripciones.tenantId, tenantId));
  return venceEn;
}

export async function registrarCobro(datos: {
  tenantId: string;
  planId: string;
  montoBs: number;
  metodo: MetodoCobro;
  referencia: string;
  desde: string;
  hasta: string;
  idempotencia: string;
  registradoPor: string;
}): Promise<{ duplicado: boolean; cobroId: number; venceEn: string | null }> {
  if (!Number.isFinite(datos.montoBs) || datos.montoBs < 0) {
    throw new Error("El monto debe ser 0 o mayor.");
  }
  if (datos.hasta <= datos.desde) {
    throw new Error("La fecha «hasta» debe ser posterior a «desde».");
  }

  return db.transaction(async (tx) => {
    const [insertado] = await tx
      .insert(schema.cobrosPlataforma)
      .values({
        tenantId: datos.tenantId,
        planId: datos.planId,
        montoBs: datos.montoBs,
        metodo: datos.metodo,
        referencia: datos.referencia.trim(),
        desde: datos.desde,
        hasta: datos.hasta,
        idempotencia: datos.idempotencia,
        registradoPor: datos.registradoPor,
      })
      .onConflictDoNothing({ target: schema.cobrosPlataforma.idempotencia })
      .returning({ id: schema.cobrosPlataforma.id });

    if (!insertado) {
      const [prev] = await tx
        .select({ id: schema.cobrosPlataforma.id })
        .from(schema.cobrosPlataforma)
        .where(eq(schema.cobrosPlataforma.idempotencia, datos.idempotencia));
      const [sus] = await tx
        .select({ venceEn: schema.suscripciones.venceEn })
        .from(schema.suscripciones)
        .where(eq(schema.suscripciones.tenantId, datos.tenantId));
      return { duplicado: true, cobroId: prev?.id ?? 0, venceEn: sus?.venceEn ?? null };
    }

    const [sus] = await tx
      .select()
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.tenantId, datos.tenantId))
      .for("update");

    const venceAnterior = sus?.venceEn ?? null;
    const planAnterior = sus?.planId ?? null;

    if (!sus) {
      await tx.insert(schema.suscripciones).values({
        tenantId: datos.tenantId,
        planId: datos.planId,
        servicio: "activo",
        venceEn: datos.hasta,
      });
    } else {
      const reactivar = sus.servicio === "suspendido" && sus.motivo === "pago_vencido";
      await tx
        .update(schema.suscripciones)
        .set({
          planId: datos.planId,
          ...(reactivar ? { servicio: "activo", motivo: null } : {}),
          actualizado: sql`now()`,
        })
        .where(eq(schema.suscripciones.tenantId, datos.tenantId));
    }

    const venceEn = await recalcularVencimiento(tx, datos.tenantId);
    await marcarCambio(tx, datos.tenantId);
    await registrarAuditoriaPlataforma(tx, {
      quien: datos.registradoPor,
      accion: "registrar_cobro",
      tenantId: datos.tenantId,
      detalle: {
        cobroId: insertado.id,
        planId: datos.planId,
        montoBs: datos.montoBs,
        metodo: datos.metodo,
        desde: datos.desde,
        hasta: datos.hasta,
        venceAnterior,
        planAnterior,
      },
    });
    return { duplicado: false, cobroId: insertado.id, venceEn };
  });
}

type EstadoPrevio = { planId: string | null; venceEn: string | null };

/**
 * Plan y vencimiento que tendría el negocio si los cobros anulados nunca hubieran existido.
 * Recorre la auditoría en orden: cobros válidos, cambios de plan y reactivaciones.
 * `null` = no hay de dónde saberlo.
 */
async function estadoSinAnulados(
  tx: Tx,
  tenantId: string,
): Promise<EstadoPrevio | null> {
  const cobros = await tx
    .select({
      id: schema.cobrosPlataforma.id,
      planId: schema.cobrosPlataforma.planId,
      hasta: schema.cobrosPlataforma.hasta,
      anuladoEn: schema.cobrosPlataforma.anuladoEn,
    })
    .from(schema.cobrosPlataforma)
    .where(eq(schema.cobrosPlataforma.tenantId, tenantId))
    .orderBy(asc(schema.cobrosPlataforma.id));
  const eventos = await tx
    .select({ accion: schema.auditoriaPlataforma.accion, detalle: schema.auditoriaPlataforma.detalle })
    .from(schema.auditoriaPlataforma)
    .where(
      and(
        eq(schema.auditoriaPlataforma.tenantId, tenantId),
        inArray(schema.auditoriaPlataforma.accion, ["registrar_cobro", "cambiar_plan", "reactivar_negocio"]),
      ),
    )
    .orderBy(asc(schema.auditoriaPlataforma.id));

  const texto = (v: unknown) => (typeof v === "string" && v ? v : null);
  const detalles = eventos.map((e) => ({ accion: e.accion, d: (e.detalle ?? {}) as Record<string, unknown> }));
  const validos = new Map(cobros.filter((c) => !c.anuladoEn).map((c) => [c.id, c]));
  const auditados = new Set(detalles.filter((e) => e.accion === "registrar_cobro").map((e) => Number(e.d.cobroId)));

  let estado = null as EstadoPrevio | null;
  let maxHasta = "";
  const aplicarCobro = (c: { planId: string; hasta: string }) => {
    if (c.hasta > maxHasta) maxHasta = c.hasta;
    estado = { planId: c.planId, venceEn: maxHasta };
  };

  // Los cobros sin auditoría son anteriores a ella: el que vence último manda.
  for (const c of [...validos.values()].filter((c) => !auditados.has(c.id)).sort((a, b) => (a.hasta < b.hasta ? -1 : 1))) {
    aplicarCobro(c);
  }
  for (const { accion, d } of detalles) {
    const previo = estado as EstadoPrevio | null;
    if (accion === "registrar_cobro") {
      const c = validos.get(Number(d.cobroId));
      if (c) aplicarCobro(c);
      else if (!previo && "venceAnterior" in d) {
        estado = { planId: texto(d.planAnterior), venceEn: texto(d.venceAnterior) };
      }
    } else if (accion === "cambiar_plan") {
      if ("venceEn" in d) estado = { planId: texto(d.planId), venceEn: texto(d.venceEn) };
      else if (previo) estado = { planId: texto(d.planId), venceEn: previo.venceEn };
    } else if ("venceNuevo" in d) {
      estado = { planId: previo?.planId ?? null, venceEn: texto(d.venceNuevo) };
    }
  }
  return estado;
}

export async function anularCobro(
  cobroId: number,
  motivo: string,
  quien: string,
): Promise<{ tenantId: string; venceEn: string | null; planId: string }> {
  const limpio = motivo.trim();
  if (limpio.length < 3) throw new Error("Indique el motivo de la anulación.");

  return db.transaction(async (tx) => {
    const [cobro] = await tx
      .update(schema.cobrosPlataforma)
      .set({ anuladoEn: sql`now()`, anuladoMotivo: limpio })
      .where(and(eq(schema.cobrosPlataforma.id, cobroId), isNull(schema.cobrosPlataforma.anuladoEn)))
      .returning({ tenantId: schema.cobrosPlataforma.tenantId });
    if (!cobro) throw new Error("Cobro no encontrado o ya anulado.");

    const [sus] = await tx
      .select()
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.tenantId, cobro.tenantId))
      .for("update");

    const previo = await estadoSinAnulados(tx, cobro.tenantId);
    // Sin historial (cobro anterior a la auditoría): vence hoy, nunca queda sin vencimiento.
    const venceEn = previo ? previo.venceEn : hoyLaPaz();
    const planId = previo?.planId ?? sus?.planId ?? "prueba";

    await tx
      .update(schema.suscripciones)
      .set({ venceEn, planId, actualizado: sql`now()` })
      .where(eq(schema.suscripciones.tenantId, cobro.tenantId));

    await marcarCambio(tx, cobro.tenantId);
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: "anular_cobro",
      tenantId: cobro.tenantId,
      detalle: { cobroId, motivo: limpio, venceEn, planId },
    });
    return { tenantId: cobro.tenantId, venceEn, planId };
  });
}

export async function reactivarNegocio(
  tenantId: string,
  quien: string,
  nuevoVenceEn?: string | null,
  ahora = new Date(),
): Promise<{ venceEn: string | null }> {
  return db.transaction(async (tx) => {
    const [sus] = await tx
      .select()
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.tenantId, tenantId))
      .for("update");

    const venceActual = sus?.venceEn ?? null;
    const hoy = hoyLaPaz(ahora);
    const fechaLimpia = nuevoVenceEn?.trim() || null;

    if (estaVencidoPasadaGracia(venceActual, ahora)) {
      if (!fechaLimpia || !/^\d{4}-\d{2}-\d{2}$/.test(fechaLimpia) || fechaLimpia < hoy) {
        throw new Error(
          "Este negocio ya superó la gracia. Indique una nueva fecha de vencimiento vigente para reactivarlo.",
        );
      }
    }

    const venceFinal = fechaLimpia ?? venceActual;
    await tx
      .insert(schema.suscripciones)
      .values({
        tenantId,
        planId: "prueba",
        servicio: "activo",
        motivo: null,
        venceEn: venceFinal,
        version: 1,
        versionEnviada: 0,
      })
      .onConflictDoUpdate({
        target: schema.suscripciones.tenantId,
        set: {
          servicio: "activo",
          motivo: null,
          venceEn: venceFinal,
          actualizado: sql`now()`,
        },
      });

    await marcarCambio(tx, tenantId);
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: "reactivar_negocio",
      tenantId,
      detalle: { venceAnterior: venceActual, venceNuevo: venceFinal },
    });
    return { venceEn: venceFinal };
  });
}

export async function listarCobros(filtros: { tenantId?: string; limite?: number } = {}) {
  const q = db
    .select({
      id: schema.cobrosPlataforma.id,
      tenantId: schema.cobrosPlataforma.tenantId,
      negocioNombre: schema.negocios.nombre,
      planId: schema.cobrosPlataforma.planId,
      montoBs: schema.cobrosPlataforma.montoBs,
      metodo: schema.cobrosPlataforma.metodo,
      referencia: schema.cobrosPlataforma.referencia,
      desde: schema.cobrosPlataforma.desde,
      hasta: schema.cobrosPlataforma.hasta,
      registradoPor: schema.cobrosPlataforma.registradoPor,
      anuladoEn: schema.cobrosPlataforma.anuladoEn,
      anuladoMotivo: schema.cobrosPlataforma.anuladoMotivo,
      creado: schema.cobrosPlataforma.creado,
    })
    .from(schema.cobrosPlataforma)
    .innerJoin(schema.negocios, eq(schema.negocios.tenantId, schema.cobrosPlataforma.tenantId));

  const rows = filtros.tenantId
    ? await q
        .where(eq(schema.cobrosPlataforma.tenantId, filtros.tenantId))
        .orderBy(desc(schema.cobrosPlataforma.creado))
        .limit(filtros.limite ?? 100)
    : await q.orderBy(desc(schema.cobrosPlataforma.creado)).limit(filtros.limite ?? 100);

  return rows.map((r) => ({ ...r, montoBs: Number(r.montoBs) }));
}

/** Suspende negocios activos cuyo vencimiento superó los 5 días completos de gracia en La Paz. */
export async function revisarVencimientos(ahora = new Date()): Promise<string[]> {
  const corteIso = sumarDiasIso(hoyLaPaz(ahora), -5);

  return db.transaction(async (tx) => {
    const vencidos = await tx
      .select({ tenantId: schema.suscripciones.tenantId })
      .from(schema.suscripciones)
      .where(
        and(
          eq(schema.suscripciones.servicio, "activo"),
          lt(schema.suscripciones.venceEn, corteIso),
        ),
      )
      .for("update", { skipLocked: true });

    const suspendidos: string[] = [];
    for (const v of vencidos) {
      await tx
        .update(schema.suscripciones)
        .set({ servicio: "suspendido", motivo: "pago_vencido", actualizado: sql`now()` })
        .where(eq(schema.suscripciones.tenantId, v.tenantId));
      await marcarCambio(tx, v.tenantId);
      await registrarAuditoriaPlataforma(tx, {
        quien: "sistema",
        accion: "suspender_por_vencimiento",
        tenantId: v.tenantId,
        detalle: { corte: corteIso },
      });
      suspendidos.push(v.tenantId);
    }
    return suspendidos;
  });
}
