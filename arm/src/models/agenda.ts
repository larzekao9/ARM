import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { emitirEventoArm } from "./eventos";
import { DIAS, NOMBRE_DIA, type Dia, type Horario } from "./configuracion";
import { pedidoPorPagarDe } from "./pagos";
import { fechaValida } from "@nova/comun/fechas";

export { fechaValida };

/**
 * AGENDA de visitas y de recojos (RF-03, acciones). La IA registra, una PERSONA del negocio confirma.
 *
 *  - Las franjas salen del horario del negocio (lo que el dueño configuró), nunca del modelo.
 *  - Fecha y hora son del RELOJ DEL NEGOCIO (texto "YYYY-MM-DD" y "HH:MM"): sin husos horarios que se confundan.
 *  - La disponibilidad y la reserva las hace el CÓDIGO, con un candado por franja para que dos clientes no se queden con el mismo cupo.
 *  - Una cita nace `por_confirmar`; la persona la confirma o cancela en el panel.
 */

export type AhoraLocal = { fecha: string; hora: string };
export type ConfigAgenda = { activa: boolean; duracionMin: number; capacidad: number; anticipacionMin: number; zona: string };

export const ZONA_POR_DEFECTO = "America/La_Paz";
const MAX_CITAS_ACTIVAS_POR_CLIENTE = 2;
const DIAS_VISTA = 7;

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const pad = (n: number) => String(n).padStart(2, "0");

// ---------- fechas y horas (funciones puras) ----------

/** Fecha y hora actuales en la zona del negocio. */
export function ahoraLocal(zona = ZONA_POR_DEFECTO, ahora = new Date()): AhoraLocal {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ahora).map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

const HORA_OK = /^([01]\d|2[0-3]):[0-5]\d$/;
export const horaValida = (h: string) => HORA_OK.test(h);

export function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Día de la semana de una fecha (como las claves del horario del negocio). */
export function diaDeSemana(fecha: string): Dia {
  const i = new Date(`${fecha}T12:00:00Z`).getUTCDay(); // 0 = domingo
  return DIAS[(i + 6) % 7];
}

const aMinutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const deMinutos = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** Todas las franjas del día según el horario: una cada `duracionMin`, y la cita debe TERMINAR antes del cierre. */
export function franjasDelDia(horario: Horario, fecha: string, duracionMin: number): string[] {
  const salida: string[] = [];
  for (const t of horario[diaDeSemana(fecha)] ?? []) {
    for (let m = aMinutos(t.desde); m + duracionMin <= aMinutos(t.hasta); m += duracionMin) salida.push(deMinutos(m));
  }
  return salida;
}

/** Franjas con cupo: descuenta las pasadas (o muy próximas) y las que ya llegaron a la capacidad. */
export function franjasLibres(horario: Horario, fecha: string, ocupadas: Record<string, number>, ahora: AhoraLocal, cfg: Pick<ConfigAgenda, "duracionMin" | "capacidad" | "anticipacionMin">): string[] {
  if (fecha < ahora.fecha) return [];
  const minimo = fecha === ahora.fecha ? aMinutos(ahora.hora) + cfg.anticipacionMin : -1;
  return franjasDelDia(horario, fecha, cfg.duracionMin).filter((h) => aMinutos(h) >= minimo && (ocupadas[h] ?? 0) < cfg.capacidad);
}

export function nombreDeFecha(fecha: string): string {
  const [, m, d] = fecha.split("-");
  return `${NOMBRE_DIA[diaDeSemana(fecha)].toLowerCase()} ${Number(d)}/${m}`;
}

// ---------- entender «mañana a las 10» (función pura) ----------

const RE_AGENDAR = /\b(agend\w*|cita|visita\w*|reserv\w*|apart\w*|pasar(?:e|ia|ia)?\s+(?:a\s+)?(?:recoger|retirar|por la tienda|por el local)|ir a la tienda|acercar\w*|recoger\w*|retirar\w*|recojo|horario para|a que hora puedo|cuando puedo (?:ir|pasar|recoger))\b/;

/** ¿El cliente quiere agendar una visita o un recojo? (si solo dice «recojo en tienda» al armar el pedido, no cuenta) */
export function pareceQuererAgendar(texto: string): boolean {
  const t = sinTildes(texto);
  if (/\b(delivery|envio|enviar|domicilio)\b/.test(t) && !/\b(agend|cita|visita|reserv)/.test(t)) return false;
  return RE_AGENDAR.test(t);
}

const DIAS_NOMBRE: Record<string, Dia> = { lunes: "lunes", martes: "martes", miercoles: "miercoles", jueves: "jueves", viernes: "viernes", sabado: "sabado", domingo: "domingo" };

export function interpretarFecha(texto: string, ahora: AhoraLocal): string | null {
  const t = sinTildes(texto);
  if (/\bpasado manana\b/.test(t)) return sumarDias(ahora.fecha, 2);
  // «10 de la mañana» / «por la mañana» es una franja del día; «mañana» a secas es el día siguiente.
  if (/\bmanana\b/.test(t.replace(/\b(?:de|por|en|a)\s+la\s+manana\b/g, " "))) return sumarDias(ahora.fecha, 1);
  if (/\bhoy\b/.test(t)) return ahora.fecha;
  for (const [nombre, dia] of Object.entries(DIAS_NOMBRE)) {
    if (new RegExp(`\\b${nombre}\\b`).test(t)) {
      for (let i = 1; i <= 7; i++) if (diaDeSemana(sumarDias(ahora.fecha, i)) === dia) return sumarDias(ahora.fecha, i);
    }
  }
  const dm = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (dm) {
    const ano = dm[3] ? (dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3])) : Number(ahora.fecha.slice(0, 4));
    const f = `${ano}-${pad(Number(dm[2]))}-${pad(Number(dm[1]))}`;
    return fechaValida(f) ? f : null;
  }
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const enPalabras = t.match(new RegExp(`\\b(\\d{1,2}) de (${MESES.join("|")})\\b`));
  if (enPalabras) {
    const mes = MESES.indexOf(enPalabras[2]) + 1;
    let ano = Number(ahora.fecha.slice(0, 4));
    let f = `${ano}-${pad(mes)}-${pad(Number(enPalabras[1]))}`;
    if (fechaValida(f) && f < ahora.fecha) f = `${++ano}-${pad(mes)}-${pad(Number(enPalabras[1]))}`; // ya pasó este año: el próximo
    return fechaValida(f) ? f : null;
  }
  const dia = t.match(/\bel (\d{1,2})\b(?!\s*(?:am|pm|:|h))/);
  if (dia) {
    const n = Number(dia[1]);
    for (let i = 0; i <= 31; i++) {
      const f = sumarDias(ahora.fecha, i);
      if (Number(f.slice(8, 10)) === n) return f;
    }
  }
  return null;
}

/** Hora pedida: «a las 10», «10:30», «3 pm», «10 de la mañana». Devuelve candidatas (sin am/pm puede ser mañana o tarde). */
export function interpretarHora(texto: string): string[] {
  // «a las diez de la mañana» (así lo transcribe un audio) → «a las 10 de la mañana»
  const PALABRAS_HORA: Record<string, string> = { una: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9", diez: "10", once: "11", doce: "12" };
  const t = sinTildes(texto).replace(/\b(a las?)\s+(una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b/g, (_, a, w) => `${a} ${PALABRAS_HORA[w]}`);
  const m = t.match(/\b(?:a las?\s+)?(\d{1,2})(?::|h)?(\d{2})?\s*(am|pm|a\.m\.|p\.m\.|de la manana|de la tarde|de la noche|del mediodia)?(?!\d)/g);
  if (!m) return [];
  for (const trozo of m) {
    const x = trozo.match(/^(?:a las?\s+)?(\d{1,2})(?::|h)?(\d{2})?\s*(am|pm|a\.m\.|p\.m\.|de la manana|de la tarde|de la noche|del mediodia)?$/);
    if (!x) continue;
    const h = Number(x[1]);
    const min = x[2] ? Number(x[2]) : 0;
    const marca = x[3] ?? "";
    // Solo es una hora si dice «a las», tiene minutos o trae am/pm/mañana/tarde (un «10» suelto puede ser una cantidad).
    if (!/^a las?/.test(trozo) && !x[2] && !marca) continue;
    if (h > 24 || min > 59) continue;
    const pm = /pm|p\.m\.|tarde|noche/.test(marca);
    const am = /am|a\.m\.|manana/.test(marca);
    const candidatas = h > 12 ? [h] : pm ? [h === 12 ? 12 : h + 12] : am ? [h === 12 ? 0 : h] : h === 12 ? [12] : [h, h + 12];
    return candidatas.filter((c) => c < 24).map((c) => `${pad(c)}:${pad(min)}`);
  }
  return [];
}

// ---------- base de datos ----------

export async function configDeAgenda(tenantId: string): Promise<{ cfg: ConfigAgenda; horario: Horario | null }> {
  const [fila] = await db.select({ horario: schema.negocios.horario, config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  const c = ((fila?.config ?? {}) as { agenda?: Partial<ConfigAgenda> }).agenda ?? {};
  const horario = (fila?.horario as Horario | null) ?? null;
  const tieneHorario = !!horario && DIAS.some((d) => (horario[d] ?? []).length > 0);
  return {
    horario,
    cfg: {
      // Por defecto está activa si el negocio tiene horario; el dueño puede apagarla.
      activa: c.activa ?? tieneHorario,
      duracionMin: Math.min(240, Math.max(10, Number(c.duracionMin) || 30)),
      capacidad: Math.min(20, Math.max(1, Number(c.capacidad) || 2)),
      anticipacionMin: Math.min(1440, Math.max(0, Number(c.anticipacionMin ?? 30))),
      zona: c.zona || ZONA_POR_DEFECTO,
    },
  };
}

async function ocupacion(tenantId: string, fecha: string): Promise<Record<string, number>> {
  const filas = await db.select({ hora: schema.citas.hora }).from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.fecha, fecha), ne(schema.citas.estado, "cancelada")));
  const o: Record<string, number> = {};
  for (const f of filas) o[f.hora] = (o[f.hora] ?? 0) + 1;
  return o;
}

export type Disponibilidad = { fecha: string; nombre: string; horas: string[] };

/** Franjas libres de un día. [] si la agenda está apagada o el negocio no abre ese día. */
export async function disponibilidadDelDia(tenantId: string, fecha: string, ahora?: AhoraLocal): Promise<string[]> {
  const { cfg, horario } = await configDeAgenda(tenantId);
  if (!cfg.activa || !horario || !fechaValida(fecha)) return [];
  return franjasLibres(horario, fecha, await ocupacion(tenantId, fecha), ahora ?? ahoraLocal(cfg.zona), cfg);
}

/** Los próximos días con cupo (hasta `max`), con sus horas libres. */
export async function proximasDisponibilidades(tenantId: string, max = 3, ahora?: AhoraLocal): Promise<Disponibilidad[]> {
  const { cfg } = await configDeAgenda(tenantId);
  if (!cfg.activa) return [];
  const hoy = ahora ?? ahoraLocal(cfg.zona);
  const salida: Disponibilidad[] = [];
  for (let i = 0; i < DIAS_VISTA && salida.length < max; i++) {
    const fecha = sumarDias(hoy.fecha, i);
    const horas = await disponibilidadDelDia(tenantId, fecha, hoy);
    if (horas.length) salida.push({ fecha, nombre: nombreDeFecha(fecha), horas });
  }
  return salida;
}

export type ResultadoCita =
  | { ok: true; id: number; fecha: string; hora: string; tipo: "visita" | "recojo"; nombre: string }
  | { ok: false; motivo: "agenda_apagada" | "fecha_invalida" | "hora_invalida" | "sin_cupo" | "demasiadas_citas" | "pedido_ajeno"; alternativas?: Disponibilidad[] };

/** Reserva una franja. Transacción con candado por franja: nunca se pasa de la capacidad, ni con clientes simultáneos. */
export async function agendarCita(
  tenantId: string,
  p: { resourceId: string; tipo: "visita" | "recojo"; fecha: string; hora: string; pedidoCodigo?: string | null },
  ahora?: AhoraLocal,
): Promise<ResultadoCita> {
  const { cfg, horario } = await configDeAgenda(tenantId);
  if (!cfg.activa || !horario) return { ok: false, motivo: "agenda_apagada" };
  if (!fechaValida(p.fecha)) return { ok: false, motivo: "fecha_invalida" };
  if (!horaValida(p.hora)) return { ok: false, motivo: "hora_invalida" };
  const hoy = ahora ?? ahoraLocal(cfg.zona);

  // Si habla de un pedido, tiene que ser SU pedido (nunca el de otro cliente).
  let pedidoCodigo: string | null = null;
  if (p.pedidoCodigo) {
    const [ped] = await db.select({ codigo: schema.pedidos.codigo }).from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, p.pedidoCodigo), eq(schema.pedidos.resourceId, p.resourceId)));
    if (!ped) return { ok: false, motivo: "pedido_ajeno" };
    pedidoCodigo = ped.codigo;
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${tenantId}|${p.fecha}|${p.hora}`}))`);
    const activas = await tx.select({ id: schema.citas.id }).from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.resourceId, p.resourceId), ne(schema.citas.estado, "cancelada"), sql`${schema.citas.fecha} >= ${hoy.fecha}`));
    if (activas.length >= MAX_CITAS_ACTIVAS_POR_CLIENTE) return { ok: false as const, motivo: "demasiadas_citas" as const };

    const filas = await tx.select({ hora: schema.citas.hora }).from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.fecha, p.fecha), ne(schema.citas.estado, "cancelada")));
    const ocupadas: Record<string, number> = {};
    for (const f of filas) ocupadas[f.hora] = (ocupadas[f.hora] ?? 0) + 1;
    if (!franjasLibres(horario, p.fecha, ocupadas, hoy, cfg).includes(p.hora)) return { ok: false as const, motivo: "sin_cupo" as const };

    const [c] = await tx.insert(schema.citas).values({ tenantId, resourceId: p.resourceId, pedidoCodigo, tipo: p.tipo, fecha: p.fecha, hora: p.hora }).returning({ id: schema.citas.id });
    await tx.insert(schema.tareasHumanas).values({
      tenantId,
      resourceId: p.resourceId,
      motivo: "confirmar_cita",
      pedidoCodigo,
      silenciaAgente: false,
      resumen: `Confirmar cita #${c.id} (${p.tipo}) para ${nombreDeFecha(p.fecha)} a las ${p.hora}`,
    });
    await tx.insert(schema.auditoria).values({ tenantId, quien: "agente", accion: "cita_registrada", entidad: "cita", entidadId: String(c.id), detalle: { fecha: p.fecha, hora: p.hora, tipo: p.tipo } });
    return { ok: true as const, id: c.id, fecha: p.fecha, hora: p.hora, tipo: p.tipo, nombre: nombreDeFecha(p.fecha) };
  });
}

export async function citasDeCliente(tenantId: string, resourceId: string) {
  return db.select().from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.resourceId, resourceId), ne(schema.citas.estado, "cancelada"))).orderBy(asc(schema.citas.fecha), asc(schema.citas.hora));
}

/** Citas que el equipo aún debe confirmar (las que no son del pasado). */
export async function citasPorConfirmar(tenantId: string) {
  return db.select().from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.estado, "por_confirmar"))).orderBy(asc(schema.citas.fecha), asc(schema.citas.hora));
}

export async function citasProximas(tenantId: string, desde: string) {
  return db.select().from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.estado, "confirmada"), sql`${schema.citas.fecha} >= ${desde}`)).orderBy(asc(schema.citas.fecha), asc(schema.citas.hora));
}

/** Solo una PERSONA del negocio confirma o cancela. Siempre acotado a su negocio. */
export async function decidirCita(tenantId: string, id: number, estado: "confirmada" | "cancelada", usuario: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [cita] = await tx
      .update(schema.citas)
      .set({ estado })
      .where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.id, id), ne(schema.citas.estado, "cancelada")))
      .returning();
    if (!cita) return false;
    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor: usuario })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.resourceId, cita.resourceId),
          eq(schema.tareasHumanas.motivo, "confirmar_cita"),
          eq(schema.tareasHumanas.estado, "abierto"),
        ),
      );
    if (estado === "confirmada") {
      await emitirEventoArm(tx, tenantId, {
        tipo: "cita_confirmada",
        resourceId: cita.resourceId,
        pedidoCodigo: cita.pedidoCodigo,
        payload: { citaId: cita.id, tipo: cita.tipo, fecha: cita.fecha, hora: cita.hora },
      });
    }
    await tx.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: estado === "confirmada" ? "cita_confirmada" : "cita_cancelada", entidad: "cita", entidadId: String(id) });
    return true;
  });
}

// ---------- contexto del turno (lo que el código hace por Nova) ----------

const textoHoras = (hs: string[]) => (hs.length > 8 ? `${hs.slice(0, 8).join(", ")} y más` : hs.join(", "));
const lista = (d: Disponibilidad[]) => d.map((x) => `${x.nombre}: ${textoHoras(x.horas)}`).join(" · ");

/**
 * Si el cliente quiere agendar, el CÓDIGO hace lo que puede: si ya dijo día y hora y hay cupo, registra la cita;
 * si no, le da a Nova las franjas reales para ofrecer. Nova nunca inventa un horario.
 */
export async function contextoAgenda(tenantId: string, resourceId: string, texto: string, ahoraDado?: AhoraLocal): Promise<string | null> {
  if (!pareceQuererAgendar(texto)) return null;
  const { cfg, horario } = await configDeAgenda(tenantId);
  if (!cfg.activa || !horario) {
    return "El cliente quiere agendar una visita o un recojo, pero este negocio NO maneja agenda. No invente horarios ni promesas: dígale el horario de atención de sus instrucciones y que puede pasar en ese horario, o que una persona del equipo coordinará con usted. Háblele de USTED.";
  }
  const hoy = ahoraDado ?? ahoraLocal(cfg.zona);
  const fecha = interpretarFecha(texto, hoy);
  const candidatas = interpretarHora(texto);

  // ¿Es un recojo de su pedido o una visita?
  const pedido = await pedidoPorPagarDe(tenantId, resourceId).catch(() => null);
  const tipo: "visita" | "recojo" = /\b(recoger\w*|retirar\w*|recojo|mi pedido)\b/.test(sinTildes(texto)) ? "recojo" : "visita";

  if (fecha && candidatas.length) {
    const libres = await disponibilidadDelDia(tenantId, fecha, hoy);
    const hora = candidatas.find((h) => libres.includes(h));
    if (hora) {
      const r = await agendarCita(tenantId, { resourceId, tipo, fecha, hora, pedidoCodigo: tipo === "recojo" ? (pedido?.codigo ?? null) : null }, hoy);
      if (r.ok) {
        return `CITA REGISTRADA por el sistema: ${tipo === "recojo" ? "recojo" : "visita"} el ${r.nombre} a las ${r.hora}. Queda POR CONFIRMAR: una persona del equipo la confirma. Comuníqueselo al cliente con ese día y hora exactos y recuérdele la dirección. No cambie la fecha ni la hora. Háblele de USTED.`;
      }
      if (r.motivo === "demasiadas_citas") return `El cliente ya tiene ${MAX_CITAS_ACTIVAS_POR_CLIENTE} citas pendientes y no se pueden registrar más. Dígale con amabilidad que una persona del equipo coordinará cambios. Háblele de USTED.`;
    }
    const alternativas = await proximasDisponibilidades(tenantId, 3, hoy);
    return `La franja que pidió el cliente NO está disponible (cerrado, pasada o sin cupo). Ofrézcale SOLO estas franjas reales: ${alternativas.length ? lista(alternativas) : "(no hay cupos en los próximos días: una persona del equipo coordinará)"}. No invente otros horarios. Háblele de USTED.`;
  }

  if (fecha) {
    const horas = await disponibilidadDelDia(tenantId, fecha, hoy);
    if (horas.length) return `El cliente quiere agendar para el ${nombreDeFecha(fecha)}. Horas libres ese día: ${textoHoras(horas)}. Pregúntele cuál prefiere y NO invente otras. Cuando elija una, el sistema la registra. Háblele de USTED.`;
  }
  const alternativas = await proximasDisponibilidades(tenantId, 3, hoy);
  return `El cliente quiere agendar una visita o un recojo. Franjas REALES disponibles: ${alternativas.length ? lista(alternativas) : "(no hay cupos en los próximos días: una persona del equipo coordinará)"}. Pregúntele qué día y hora prefiere entre ellas; no invente horarios. Cuando diga día y hora, el sistema la registra. Háblele de USTED.`;
}

