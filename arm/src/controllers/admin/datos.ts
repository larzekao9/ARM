import { readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { raizProyecto } from "@nova/comun/raiz";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/models/db";
import {
  contarNegociosEnPlan,
  hoyLaPaz,
  leerAgenteConfig,
  leerSuscripcion,
  listarAccesosSoporteNegocio,
  listarAuditoriaPlataforma,
  listarCobros,
  listarPlanes,
} from "@/models/plataforma";
import { estadoNegocioNova, resumenPlataformaNova, type ResumenNegocioNova } from "@/services/plataforma-nova";

export type AlertaAdmin = {
  tenantId: string;
  nombre: string;
  motivo: string;
  severidad: "alta" | "media";
};

async function totalCobradoMesLaPaz(): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(${schema.cobrosPlataforma.montoBs}), 0)::float` })
    .from(schema.cobrosPlataforma)
    .where(
      and(
        isNull(schema.cobrosPlataforma.anuladoEn),
        sql`date_trunc('month', ${schema.cobrosPlataforma.creado} AT TIME ZONE 'America/La_Paz') = date_trunc('month', now() AT TIME ZONE 'America/La_Paz')`,
      ),
    );
  return Number(row?.total ?? 0);
}

export async function cargarInicioAdmin() {
  const [negocios, suscripciones, planes, cobradoMesBs, novaRes] = await Promise.all([
    db.select({ tenantId: schema.negocios.tenantId, nombre: schema.negocios.nombre, creado: schema.negocios.creado }).from(schema.negocios),
    db.select().from(schema.suscripciones),
    listarPlanes(false),
    totalCobradoMesLaPaz(),
    resumenPlataformaNova(),
  ]);

  const planPorId = new Map(planes.map((p) => [p.id, p]));
  const susPorTenant = new Map(suscripciones.map((s) => [s.tenantId, s]));
  const novaPorTenant: Record<string, ResumenNegocioNova> = novaRes.ok ? novaRes.datos.negocios : {};

  const hoy = hoyLaPaz();
  const en7Dias = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const hace10Min = Date.now() - 10 * 60_000;
  const hace24h = Date.now() - 24 * 3_600_000;
  const hace3Dias = Date.now() - 3 * 86_400_000;

  const alertas: AlertaAdmin[] = [];
  if (!novaRes.ok) {
    alertas.push({
      tenantId: "_sistema",
      nombre: "Servicio del agente",
      motivo: "No se pudo revisar el agente",
      severidad: "alta",
    });
  }
  let activos = 0;
  let enPrueba = 0;

  for (const n of negocios) {
    const s = susPorTenant.get(n.tenantId);
    const plan = planPorId.get(s?.planId ?? "prueba");
    const nv = novaPorTenant[n.tenantId];

    if (!s || s.servicio === "activo") {
      activos++;
      if ((s?.planId ?? "prueba") === "prueba") enPrueba++;
    }

    if (nv && (nv.canal_estado === "con_falla" || nv.canal_estado === "desconectado")) {
      alertas.push({ tenantId: n.tenantId, nombre: n.nombre, motivo: "WhatsApp desconectado o con falla", severidad: "alta" });
    }
    if (s?.agenteEncendido && nv?.ultimo_recibido) {
      const tIn = Date.parse(nv.ultimo_recibido);
      const tOut = nv.ultimo_enviado ? Date.parse(nv.ultimo_enviado) : 0;
      if (tIn > hace24h && tOut < tIn - 24 * 3_600_000) {
        alertas.push({ tenantId: n.tenantId, nombre: n.nombre, motivo: "Agente encendido sin responder en 24 h", severidad: "alta" });
      }
    }
    if (s && s.versionEnviada < s.version && s.actualizado.getTime() < hace10Min) {
      alertas.push({ tenantId: n.tenantId, nombre: n.nombre, motivo: "Ajustes pendientes de llegar al agente (>10 min)", severidad: "alta" });
    }
    if (s?.venceEn && s.servicio === "activo") {
      if (s.venceEn < hoy) {
        alertas.push({ tenantId: n.tenantId, nombre: n.nombre, motivo: `Plan vencido el ${s.venceEn}`, severidad: "alta" });
      } else if (s.venceEn <= en7Dias) {
        alertas.push({ tenantId: n.tenantId, nombre: n.nombre, motivo: `Vence pronto (${s.venceEn})`, severidad: "media" });
      }
    }
    if (nv && plan && plan.maxConversaciones > 0 && nv.conversaciones_mes >= plan.maxConversaciones * 0.8) {
      alertas.push({
        tenantId: n.tenantId,
        nombre: n.nombre,
        motivo: `Consumo alto: ${nv.conversaciones_mes} de ${plan.maxConversaciones} conversaciones`,
        severidad: "media",
      });
    }
    if (s && !s.agenteEncendido && n.creado.getTime() < hace3Dias && (!nv || nv.canal_estado === "sin_conectar")) {
      alertas.push({ tenantId: n.tenantId, nombre: n.nombre, motivo: "Creado hace más de 3 días sin terminar de conectar", severidad: "media" });
    }
  }

  const costoMesUsd = novaRes.ok
    ? Object.values(novaPorTenant).reduce((acc, x) => acc + x.costo_ia_usd + (x.costo_whatsapp_usd ?? 0), 0)
    : null;

  return {
    alertas,
    kpis: {
      activos,
      enPrueba,
      cobradoMesBs,
      costoMesUsd,
    },
    novaDisponible: novaRes.ok,
    plataformaPausada: novaRes.ok ? novaRes.datos.pausada : null,
  };
}

export async function cargarNegociosAdmin(filtros: { q?: string; estado?: string; pagina?: number } = {}) {
  const pagina = Math.max(1, filtros.pagina ?? 1);
  const porPagina = 50;
  const [negocios, suscripciones, planes, novaRes] = await Promise.all([
    db.select().from(schema.negocios).orderBy(desc(schema.negocios.creado)),
    db.select().from(schema.suscripciones),
    listarPlanes(false),
    resumenPlataformaNova(),
  ]);

  const planPorId = new Map(planes.map((p) => [p.id, p]));
  const susPorTenant = new Map(suscripciones.map((s) => [s.tenantId, s]));
  const novaPorTenant = novaRes.ok ? novaRes.datos.negocios : {};
  const q = (filtros.q ?? "").trim().toLowerCase();

  const filas = negocios
    .map((n) => {
      const s = susPorTenant.get(n.tenantId);
      const plan = planPorId.get(s?.planId ?? n.plan ?? "prueba");
      const nv = novaPorTenant[n.tenantId];
      return {
        tenantId: n.tenantId,
        nombre: n.nombre,
        planId: s?.planId ?? n.plan ?? "prueba",
        planNombre: plan?.nombre ?? (s?.planId ?? "Prueba"),
        servicio: s?.servicio ?? "activo",
        venceEn: s?.venceEn ?? null,
        agenteEncendido: s?.agenteEncendido ?? false,
        canalEstado: novaRes.ok ? (nv?.canal_estado ?? "sin_conectar") : null,
        conversacionesMes: novaRes.ok ? (nv?.conversaciones_mes ?? 0) : null,
        maxConversaciones: plan?.maxConversaciones ?? 0,
        ultimoMovimiento: novaRes.ok ? (nv?.ultimo_recibido ?? nv?.ultimo_enviado ?? null) : null,
      };
    })
    .filter((f) => {
      if (q && !f.nombre.toLowerCase().includes(q) && !f.tenantId.toLowerCase().includes(q)) return false;
      if (filtros.estado === "activo" && f.servicio !== "activo") return false;
      if (filtros.estado === "suspendido" && f.servicio !== "suspendido") return false;
      if (filtros.estado === "prueba" && f.planId !== "prueba") return false;
      return true;
    });

  const total = filas.length;
  const inicio = (pagina - 1) * porPagina;
  return {
    filas: filas.slice(inicio, inicio + porPagina),
    total,
    pagina,
    totalPaginas: Math.max(1, Math.ceil(total / porPagina)),
    planes,
    novaDisponible: novaRes.ok,
  };
}

export async function cargarFichaNegocioAdmin(tenantId: string) {
  const [neg] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!neg) return null;

  const [sus, ag, planes, cobros, cuentas, accesos, auditoria, productosRes, estadoNova] = await Promise.all([
    leerSuscripcion(tenantId),
    leerAgenteConfig(tenantId),
    listarPlanes(false),
    listarCobros({ tenantId, limite: 30 }),
    db.select().from(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantId)),
    listarAccesosSoporteNegocio(tenantId, 20),
    listarAuditoriaPlataforma(tenantId, 30),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true))),
    estadoNegocioNova(tenantId),
  ]);

  const plan = planes.find((p) => p.id === sus.planId) ?? planes[0];
  const cobradoTotal = cobros.filter((c) => !c.anuladoEn).reduce((acc, c) => acc + c.montoBs, 0);

  return {
    negocio: {
      tenantId: neg.tenantId,
      nombre: neg.nombre,
      tieneHorario: Boolean(neg.horario && Object.values(neg.horario as Record<string, unknown[]>).some((d) => Array.isArray(d) && d.length > 0)),
      creado: neg.creado,
    },
    suscripcion: sus,
    agente: ag,
    plan,
    planes,
    productosActivos: Number(productosRes[0]?.n ?? 0),
    cobros,
    cobradoTotal,
    dueno: cuentas[0] ? { id: cuentas[0].id, email: cuentas[0].email, nombre: cuentas[0].nombre } : null,
    accesosSoporte: accesos,
    auditoria,
    nova: estadoNova.ok ? estadoNova.datos : null,
  };
}

export async function cargarPlanesAdmin() {
  const planes = await listarPlanes(false);
  const conConteo = await Promise.all(
    planes.map(async (p) => ({ ...p, negocios: await contarNegociosEnPlan(p.id) })),
  );
  return conConteo;
}

export async function cargarCobrosAdmin() {
  const [cobros, totalMes, planes, negocios] = await Promise.all([
    listarCobros({ limite: 100 }),
    totalCobradoMesLaPaz(),
    listarPlanes(false),
    db.select({ tenantId: schema.negocios.tenantId, nombre: schema.negocios.nombre }).from(schema.negocios),
  ]);
  return { cobros, totalMes, planes, negocios };
}

export async function cargarSistemaAdmin() {
  const [syncPend, evtPend, novaRes] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.suscripciones)
      .where(sql`${schema.suscripciones.versionEnviada} < ${schema.suscripciones.version}`),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.eventosSalida)
      .where(eq(schema.eventosSalida.estado, "pendiente")),
    resumenPlataformaNova(),
  ]);

  const dir = process.env.RESPALDO_DIR?.trim() || resolve(raizProyecto(), "local/backups");
  let ultimaCopia: string | null = null;
  let ultimaPasadaTrabajos: string | null = null;
  try {
    const dirs = readdirSync(/*turbopackIgnore: true*/ dir)
      .filter((n) => /^auto-\d{8}-\d{6}$/.test(n))
      .sort()
      .reverse();
    if (dirs.length > 0) {
      ultimaCopia = statSync(/*turbopackIgnore: true*/ resolve(dir, dirs[0])).mtime.toISOString();
    }
  } catch {
    ultimaCopia = null;
  }
  try {
    ultimaPasadaTrabajos = statSync(/*turbopackIgnore: true*/ resolve(dir, ".trabajos-ok")).mtime.toISOString();
  } catch {
    ultimaPasadaTrabajos = null;
  }

  return {
    novaResponde: novaRes.ok,
    plataformaPausada: novaRes.ok ? novaRes.datos.pausada : null,
    motivoPausa: novaRes.ok ? novaRes.datos.motivo : "",
    ajustesPendientes: Number(syncPend[0]?.n ?? 0),
    avisosPendientes: Number(evtPend[0]?.n ?? 0),
    ultimaCopia,
    ultimaPasadaTrabajos,
    copiaExternaConfigurada: Boolean(process.env.RESPALDO_EXTERNO_COMANDO?.trim()),
  };
}
