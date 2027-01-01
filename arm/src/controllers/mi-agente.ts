"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { leerConfiguracion } from "@/models/negocio";
import {
  exigirServicioActivo,
  fijarAgenteEncendido,
  guardarAgenteConfig,
  marcarAgenteProbado,
} from "@/models/plataforma";
import { puedeEncenderAgente, verificarLimitePruebas } from "@/casos-de-uso/mi-agente";
import { intentarSincronizarAhora } from "@/casos-de-uso/sincronizar-agente";
import {
  crearEnlaceWhatsappNova,
  estadoNegocioNova,
  llamarPlataformaNova,
  type EstadoAgenteNova,
} from "@/services/plataforma-nova";
import { puede, puedeEscribir } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";

export type ResultadoMiAgente = { ok?: string; error?: string; enlace?: string } | null;

async function sesionAgenteEscritura() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, "agente")) redirect("/panel");
  if (!puedeEscribir(s.rol)) {
    redirect(`/panel/agente?aviso=${encodeURIComponent("Está en modo de solo lectura.")}`);
  }
  return s;
}

export async function guardarConfigAgentePanel(_prev: ResultadoMiAgente, fd: FormData): Promise<ResultadoMiAgente> {
  const s = await sesionAgenteEscritura();
  const nombre = String(fd.get("nombre") ?? "").trim();
  const trato = String(fd.get("trato") ?? "usted") === "tu" ? "tu" : "usted";
  const atiende =
    String(fd.get("atiende") ?? "siempre") === "fuera_de_horario" ? "fuera_de_horario" : "siempre";
  const indicaciones = String(fd.get("indicaciones") ?? "").trim();

  if (atiende === "fuera_de_horario") {
    const conf = await leerConfiguracion(s.tenantId);
    const tieneHorario = Boolean(
      conf?.horario && Object.values(conf.horario).some((d) => Array.isArray(d) && d.length > 0),
    );
    if (!tieneHorario) {
      return {
        error: "Para atender solo fuera de su horario, primero cargue su horario en Configuración.",
      };
    }
  }

  try {
    await guardarAgenteConfig(s.tenantId, { nombre, trato, atiende, indicaciones });
    await intentarSincronizarAhora(s.tenantId);
    revalidatePath("/panel/agente");
    return { ok: "Ajustes de su agente guardados." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudieron guardar los ajustes." };
  }
}

export async function encenderAgentePanel(): Promise<ResultadoMiAgente> {
  const s = await sesionAgenteEscritura();
  const est = await estadoNegocioNova(s.tenantId);
  const canalEstado = est.ok ? est.datos.canal.estado : "desconocido";
  const v = await puedeEncenderAgente(s.tenantId, canalEstado);
  if (!v.ok) return { error: v.error };
  await fijarAgenteEncendido(s.tenantId, true, s.usuario);
  await intentarSincronizarAhora(s.tenantId);
  revalidatePath("/panel/agente");
  return { ok: "Su agente está encendido y atendiendo." };
}

export async function apagarAgentePanel(): Promise<ResultadoMiAgente> {
  const s = await sesionAgenteEscritura();
  await fijarAgenteEncendido(s.tenantId, false, s.usuario);
  await intentarSincronizarAhora(s.tenantId);
  revalidatePath("/panel/agente");
  return { ok: "Agente apagado. Los mensajes seguirán llegando a Chats." };
}

export async function iniciarConexionWhatsappPanel(): Promise<ResultadoMiAgente> {
  const s = await sesionAgenteEscritura();
  const act = await exigirServicioActivo(s.tenantId);
  if (!act.ok) return { error: act.error };
  const conf = await leerConfiguracion(s.tenantId);
  const armUrl = (process.env.ARM_URL_PUBLICA?.trim() || "http://localhost:3000").replace(/\/+$/, "");
  const r = await crearEnlaceWhatsappNova(s.tenantId, conf?.nombre ?? s.tenantId, armUrl);
  if (!r.ok) return { error: r.mensaje };
  return { ok: "Enlace listo.", enlace: r.datos.enlace_url };
}

export async function consultarEstadoAgentePanel(): Promise<
  { ok: true; datos: EstadoAgenteNova; hora: string } | { ok: false; error: string }
> {
  const s = await sesionActual();
  if (!s || !puede(s.rol, "agente")) return { ok: false, error: "Sin sesión." };
  const r = await estadoNegocioNova(s.tenantId);
  if (!r.ok) return { ok: false, error: r.mensaje };
  return { ok: true, datos: r.datos, hora: new Date().toISOString() };
}

export async function probarAgentePanel(entrada: {
  texto: string;
  historial: Array<{ role: string; content: string }>;
  estado: Record<string, unknown>;
  agente: { nombre: string; trato: "usted" | "tu"; atiende: "siempre" | "fuera_de_horario"; indicaciones: string };
}): Promise<
  | {
      ok: true;
      texto: string;
      botones: string[];
      imagenUrl: string | null;
      estado: Record<string, unknown>;
    }
  | { ok: false; error: string }
> {
  const s = await sesionAgenteEscritura();
  const act = await exigirServicioActivo(s.tenantId);
  if (!act.ok) return { ok: false, error: act.error };
  const lim = await verificarLimitePruebas(s.tenantId);
  if (!lim.ok) return { ok: false, error: lim.error };

  const texto = entrada.texto.trim().slice(0, 500);
  if (!texto) return { ok: false, error: "Escriba un mensaje para probar." };

  const res = await llamarPlataformaNova<{
    texto: string;
    botones: string[];
    imagen_url: string | null;
    estado: Record<string, unknown>;
  }>(
    s.tenantId,
    "/probar",
    {
      texto,
      historial: entrada.historial.slice(-20),
      estado: entrada.estado,
      agente: entrada.agente,
    },
    { timeoutMs: 30_000 },
  );
  if (!res.ok) return { ok: false, error: res.mensaje };

  await marcarAgenteProbado(s.tenantId);
  return {
    ok: true,
    texto: res.datos.texto,
    botones: res.datos.botones ?? [],
    imagenUrl: res.datos.imagen_url ?? null,
    estado: res.datos.estado ?? {},
  };
}
