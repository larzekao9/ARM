"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { leerPrecioBs } from "@nova/comun/numeros";
import { db, schema } from "@/models/db";
import { crearNegocioYCuenta, cuentaPorEmail, type Plan } from "@/models/cuentas";
import {
  actualizarPlan,
  anularCobro,
  cambiarPlanNegocio,
  cambiarServicioNegocio,
  crearAccesoSoporte,
  crearEnlaceUnUso,
  fijarAgenteEncendido,
  reactivarNegocio,
  registrarAuditoriaPlataforma,
  registrarCobro,
  renovarCredencialNegocio,
  type MetodoCobro,
} from "@/models/plataforma";
import { intentarSincronizarAhora } from "@/casos-de-uso/sincronizar-agente";
import {
  asignarNumeroWhatsappNova,
  crearEnlaceWhatsappNova,
  desconectarWhatsappNova,
  pausaGeneralNova,
} from "@/services/plataforma-nova";
import { COOKIE, crearToken, opcionesCookie } from "@/controllers/sesion";
import { exigirAdmin } from "./sesion";

export type ResultadoAdmin = { ok?: string; error?: string; enlace?: string; mensajeWhatsapp?: string } | null;

async function verificarNegocioExiste(tenantId: string): Promise<boolean> {
  const [n] = await db
    .select({ tenantId: schema.negocios.tenantId })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, tenantId));
  return Boolean(n);
}

function basePublicaArm(): string {
  return (process.env.ARM_URL_PUBLICA?.trim() || "http://localhost:3000").replace(/\/+$/, "");
}

export async function crearNegocioAdmin(_prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  const nombreNegocio = String(fd.get("nombreNegocio") ?? "").trim();
  const rubro = String(fd.get("rubro") ?? "").trim();
  const nombre = String(fd.get("nombre") ?? "").trim();
  const email = String(fd.get("email") ?? "").trim();
  const plan = String(fd.get("plan") ?? "prueba") as Plan;
  const venceEn = String(fd.get("venceEn") ?? "").trim() || null;

  const claveOculta = randomBytes(18).toString("base64url");
  const alta = await crearNegocioYCuenta({
    nombreNegocio,
    rubro,
    nombre,
    email,
    clave: claveOculta,
    plan,
    pais: String(fd.get("pais") ?? "") || undefined,
    moneda: String(fd.get("moneda") ?? "") || undefined,
  });
  if (!alta.ok) return { error: alta.error };

  const cuenta = await cuentaPorEmail(email);
  if (!cuenta) return { error: "No se pudo leer la cuenta creada." };

  const fechaVence =
    venceEn ?? (plan === "prueba" ? new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10) : null);
  if (fechaVence) {
    await cambiarPlanNegocio(alta.tenantId, plan, admin.email, fechaVence);
  }
  const { token } = await crearEnlaceUnUso(cuenta.id, "invitacion", admin.email, alta.tenantId);
  await intentarSincronizarAhora(alta.tenantId);
  revalidatePath("/admin/negocios");

  const enlace = `${basePublicaArm()}/acceso/${token}`;
  const mensajeWhatsapp = `Hola ${nombre}, ya creamos la cuenta de ${nombreNegocio}. Entre aquí para elegir su clave (vale 72 horas): ${enlace}`;
  return { ok: `Negocio "${nombreNegocio}" creado.`, enlace, mensajeWhatsapp };
}

export async function cambiarPlanAdmin(tenantId: string, _prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const planId = String(fd.get("planId") ?? "");
  const venceEn = String(fd.get("venceEn") ?? "").trim() || null;
  try {
    await cambiarPlanNegocio(tenantId, planId, admin.email, venceEn);
    await intentarSincronizarAhora(tenantId);
    revalidatePath(`/admin/negocios/${tenantId}`);
    return { ok: "Plan actualizado." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo cambiar el plan." };
  }
}

export async function suspenderNegocioAdmin(tenantId: string, _prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const motivo = String(fd.get("motivo") ?? "").trim();
  if (motivo.length < 3) return { error: "Indique el motivo de la suspensión." };
  await cambiarServicioNegocio(tenantId, "suspendido", motivo, admin.email);
  await intentarSincronizarAhora(tenantId);
  revalidatePath(`/admin/negocios/${tenantId}`);
  return { ok: "Servicio suspendido." };
}

export async function reactivarNegocioAdmin(
  tenantId: string,
  _prev?: ResultadoAdmin,
  fd?: FormData,
): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const nuevoVenceEn = fd ? String(fd.get("venceEn") ?? "").trim() || null : null;
  try {
    const r = await reactivarNegocio(tenantId, admin.email, nuevoVenceEn);
    await intentarSincronizarAhora(tenantId);
    revalidatePath(`/admin/negocios/${tenantId}`);
    return {
      ok: r.venceEn ? `Servicio reactivado (vence el ${r.venceEn}).` : "Servicio reactivado.",
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo reactivar el servicio." };
  }
}

export async function apagarAgenteAdmin(tenantId: string): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  await fijarAgenteEncendido(tenantId, false, admin.email);
  await intentarSincronizarAhora(tenantId);
  revalidatePath(`/admin/negocios/${tenantId}`);
  return { ok: "Agente apagado." };
}

export async function renovarCredencialAdmin(tenantId: string): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const v = await renovarCredencialNegocio(tenantId, admin.email);
  await intentarSincronizarAhora(tenantId);
  revalidatePath(`/admin/negocios/${tenantId}`);
  return { ok: `Clave de conexión renovada (v${v}).` };
}

export async function crearEnlaceWhatsappAdmin(tenantId: string): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  const [neg] = await db
    .select({ nombre: schema.negocios.nombre })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, tenantId));
  if (!neg) return { error: "Negocio no encontrado." };
  const res = await crearEnlaceWhatsappNova(tenantId, neg.nombre, basePublicaArm());
  if (!res.ok) return { error: res.mensaje };
  await registrarAuditoriaPlataforma(db, {
    quien: admin.email,
    accion: "crear_enlace_whatsapp",
    tenantId,
  });
  revalidatePath(`/admin/negocios/${tenantId}`);
  return { ok: "Enlace listo para enviar al dueño.", enlace: res.datos.enlace_url };
}

export async function asignarNumeroWhatsappAdmin(
  tenantId: string,
  _prev: ResultadoAdmin,
  fd: FormData,
): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const phoneId = String(fd.get("phoneNumberId") ?? "").trim();
  const visible = String(fd.get("numeroVisible") ?? "").trim() || undefined;
  if (!phoneId) return { error: "Indique el identificador del número." };
  const res = await asignarNumeroWhatsappNova(tenantId, phoneId, visible);
  if (!res.ok) return { error: res.mensaje };
  await registrarAuditoriaPlataforma(db, {
    quien: admin.email,
    accion: "asignar_numero_whatsapp",
    tenantId,
    detalle: { phoneId, visible: visible ?? null },
  });
  revalidatePath(`/admin/negocios/${tenantId}`);
  return { ok: "Número asignado." };
}

export async function desconectarWhatsappAdmin(tenantId: string): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const res = await desconectarWhatsappNova(tenantId);
  if (!res.ok) return { error: res.mensaje };
  await registrarAuditoriaPlataforma(db, { quien: admin.email, accion: "desconectar_whatsapp", tenantId });
  revalidatePath(`/admin/negocios/${tenantId}`);
  return { ok: "WhatsApp desconectado. El agente ya no atiende ese número." };
}

export async function crearEnlaceClaveAdmin(tenantId: string): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  const [cuenta] = await db.select().from(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantId));
  if (!cuenta) return { error: "No se encontró cuenta del dueño." };
  const { token } = await crearEnlaceUnUso(cuenta.id, "clave", admin.email, tenantId);
  const enlace = `${basePublicaArm()}/acceso/${token}`;
  revalidatePath(`/admin/negocios/${tenantId}`);
  return { ok: "Enlace de clave nueva creado (válido 1 hora).", enlace };
}

export async function entrarSoporteAdmin(tenantId: string, _prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const motivo = String(fd.get("motivo") ?? "").trim();
  if (motivo.length < 10 || motivo.length > 200) {
    return { error: "Escriba el motivo del acceso (entre 10 y 200 letras)." };
  }
  const acceso = await crearAccesoSoporte(admin.id, admin.email, tenantId, motivo);
  const token = crearToken(
    { usuario: admin.email, tenantId, rol: "soporte", accesoSoporteId: acceso.id },
    acceso.id,
    30 * 60 * 1000,
  );
  (await cookies()).set(COOKIE, token, { ...opcionesCookie, maxAge: 30 * 60 });
  redirect("/panel");
}

export async function registrarCobroAdmin(_prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  const tenantId = String(fd.get("tenantId") ?? "").trim();
  if (!(await verificarNegocioExiste(tenantId))) return { error: "Negocio no encontrado." };
  const planId = String(fd.get("planId") ?? "basico");
  const monto = leerPrecioBs(String(fd.get("montoBs") ?? ""));
  if (!monto.ok) return { error: monto.error || "Escriba un monto válido en bolivianos." };
  const metodo = String(fd.get("metodo") ?? "qr") as MetodoCobro;
  const referencia = String(fd.get("referencia") ?? "");
  const desde = String(fd.get("desde") ?? "");
  const hasta = String(fd.get("hasta") ?? "");
  const idempotencia = String(fd.get("idempotencia") ?? "").trim() || randomUUID();

  try {
    const r = await registrarCobro({
      tenantId,
      planId,
      montoBs: monto.valor,
      metodo,
      referencia,
      desde,
      hasta,
      idempotencia,
      registradoPor: admin.email,
    });
    await intentarSincronizarAhora(tenantId);
    revalidatePath("/admin/cobros");
    revalidatePath(`/admin/negocios/${tenantId}`);
    return { ok: r.duplicado ? "Ese cobro ya estaba registrado." : "Cobro registrado." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo registrar el cobro." };
  }
}

export async function anularCobroAdmin(cobroId: number, _prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  const motivo = String(fd.get("motivo") ?? "").trim();
  try {
    const r = await anularCobro(cobroId, motivo, admin.email);
    await intentarSincronizarAhora(r.tenantId);
    revalidatePath("/admin/cobros");
    revalidatePath(`/admin/negocios/${r.tenantId}`);
    return {
      ok: `Cobro anulado. Plan vigente: ${r.planId} · Vencimiento: ${r.venceEn ?? "sin fecha"}.`,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo anular el cobro." };
  }
}

export async function actualizarPlanAdmin(planId: string, _prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  const nombre = String(fd.get("nombre") ?? "").trim();
  const precio = leerPrecioBs(String(fd.get("precioBs") ?? ""));
  const maxProductos = Number(fd.get("maxProductos") ?? 0);
  const maxConversaciones = Number(fd.get("maxConversaciones") ?? 0);
  const activo = fd.get("activo") === "on";
  if (!precio.ok) return { error: precio.error || "Precio inválido." };
  try {
    const r = await actualizarPlan(
      planId,
      { nombre, precioBs: precio.valor, maxProductos, maxConversaciones, activo },
      admin.email,
    );
    revalidatePath("/admin/planes");
    return { ok: `Plan guardado. Afecta a ${r.negociosAfectados} negocio(s).` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo guardar el plan." };
  }
}

export async function pausarPlataformaAdmin(_prev: ResultadoAdmin, fd: FormData): Promise<ResultadoAdmin> {
  const admin = await exigirAdmin();
  const pausada = fd.get("pausada") === "true";
  const confirmacion = String(fd.get("confirmacion") ?? "").trim();
  const motivo = String(fd.get("motivo") ?? "").trim();
  if (pausada && confirmacion !== "PAUSAR") {
    return { error: "Escriba PAUSAR en mayúsculas para confirmar." };
  }
  if (motivo.length < 3) return { error: "Indique el motivo." };
  const res = await pausaGeneralNova(pausada, motivo, admin.email);
  if (!res.ok) return { error: res.mensaje };
  await registrarAuditoriaPlataforma(db, {
    quien: admin.email,
    accion: pausada ? "pausar_plataforma" : "reanudar_plataforma",
    detalle: { motivo },
  });
  revalidatePath("/admin/sistema");
  revalidatePath("/admin");
  return { ok: pausada ? "Todos los agentes fueron pausados." : "Agentes reanudados." };
}
