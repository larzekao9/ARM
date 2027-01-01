"use server";

import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, schema } from "@/models/db";
import { marcarAtencionAtendida, marcarAtencionTomada } from "@/models/api-arm";
import {
  actualizarEstadoConversacion,
  avisarConversacion,
  listarConversaciones,
  marcarLeida,
  obtenerConversacion,
} from "@/models/atencion";
import {
  devolverConversacionAgente,
  olvidarConversacionAgente,
  obtenerMediaAgente,
  obtenerMensajesAgente,
  responderConversacionAgente,
  tomarConversacionAgente,
  type ConversacionAgente,
  type DestinoAgente,
  type MensajeAgente,
} from "@/services/canal-bandeja";
import { puede, puedeEscribir } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";

/**
 * Controlador de la bandeja de conversaciones (`/panel/conversaciones`, B5).
 * Coordina el resumen local (`conversaciones_canal`), las tareas `atencion_cliente` del ARM
 * y los mensajes/acciones en vivo contra el agente por HTTP firmado (D8).
 */

export type ResultadoAccionBandeja = { ok?: string; error?: string } | null;

async function sesionBandeja() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, "conversaciones")) redirect("/panel");
  if (!puedeEscribir(s.rol)) {
    redirect(`/panel/conversaciones?aviso=${encodeURIComponent("Está en modo de solo lectura.")}`);
  }
  return s;
}

export async function cargarBandeja(
  tenantId: string,
  filtros: { filtro?: string; usuario?: string; q?: string } = {},
) {
  const filtro = filtros.filtro || "todas";
  const estado = filtro === "piden" ? "pide_persona" : filtro === "mias" ? "tomada" : undefined;
  const tomadaPor = filtro === "mias" ? filtros.usuario : undefined;
  const filas = await listarConversaciones(tenantId, { estado, tomadaPor, q: filtros.q, limite: 100 });
  return filas.map((f) => ({
    id: f.conversacionId,
    resourceId: f.resourceId,
    nombre: f.nombre,
    estado: f.estado as "agente" | "pide_persona" | "tomada",
    tomadaPor: f.tomadaPor,
    ultimoAutor: f.ultimoAutor,
    vistaPrevia: f.vistaPrevia,
    ultimoEn: f.ultimoEn.toISOString(),
    pidePersona: f.pidePersona,
    motivo: f.motivo,
    noLeidos: f.noLeidos,
  }));
}

export async function cargarDetalleConversacion(
  tenantId: string,
  conversacionId: string,
  opciones?: { destino?: DestinoAgente; fetchFn?: typeof fetch },
) {
  const local = await obtenerConversacion(tenantId, conversacionId);
  const res = await obtenerMensajesAgente(tenantId, conversacionId, opciones);
  if (local) {
    await marcarLeida(tenantId, conversacionId);
  }
  const resourceId = res.ok ? res.datos.conversacion.resourceId : (local?.resourceId ?? "");

  const [pedidos, tareas] = resourceId
    ? await Promise.all([
        db
          .select({
            codigo: schema.pedidos.codigo,
            pedidoEstado: schema.pedidos.pedidoEstado,
            pagoEstado: schema.pedidos.pagoEstado,
            entregaEstado: schema.pedidos.entregaEstado,
            totalBs: schema.pedidos.totalBs,
            tipoEntrega: schema.pedidos.tipoEntrega,
          })
          .from(schema.pedidos)
          .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.resourceId, resourceId)))
          .orderBy(desc(schema.pedidos.numero))
          .limit(5),
        db
          .select({
            id: schema.tareasHumanas.id,
            motivo: schema.tareasHumanas.motivo,
            resumen: schema.tareasHumanas.resumen,
            estado: schema.tareasHumanas.estado,
            pedidoCodigo: schema.tareasHumanas.pedidoCodigo,
          })
          .from(schema.tareasHumanas)
          .where(
            and(
              eq(schema.tareasHumanas.tenantId, tenantId),
              eq(schema.tareasHumanas.resourceId, resourceId),
              eq(schema.tareasHumanas.estado, "abierto"),
            ),
          )
          .orderBy(desc(schema.tareasHumanas.id))
          .limit(5),
      ])
    : [[], []];

  const conversacion: ConversacionAgente | null = res.ok
    ? res.datos.conversacion
    : local
      ? {
          id: local.conversacionId,
          resourceId: local.resourceId,
          nombre: local.nombre,
          estado: local.estado as ConversacionAgente["estado"],
          tomadaPor: local.tomadaPor,
          ventana24hAbierta: true,
          motivo: local.motivo,
        }
      : null;

  const mensajes: MensajeAgente[] = res.ok ? res.datos.mensajes : [];
  const errorAgente = res.ok ? null : res.mensaje;

  return { conversacion, mensajes, pedidos, tareas, errorAgente };
}

async function sincronizarTareaAtencion(
  tenantId: string,
  resourceId: string,
  accion: "tomar" | "devolver",
  usuario: string,
) {
  if (!resourceId) return;
  const abiertas = await db
    .select({ id: schema.tareasHumanas.id })
    .from(schema.tareasHumanas)
    .where(
      and(
        eq(schema.tareasHumanas.tenantId, tenantId),
        eq(schema.tareasHumanas.resourceId, resourceId),
        eq(schema.tareasHumanas.motivo, "atencion_cliente"),
        eq(schema.tareasHumanas.estado, "abierto"),
      ),
    );
  for (const t of abiertas) {
    if (accion === "tomar") await marcarAtencionTomada(tenantId, t.id, usuario);
    else await marcarAtencionAtendida(tenantId, t.id, usuario);
  }
}

export async function tomarConversacionConPermiso(
  rol: unknown,
  tenantId: string,
  conversacionId: string,
  usuario: string,
  opciones?: { destino?: DestinoAgente; fetchFn?: typeof fetch },
): Promise<ResultadoAccionBandeja> {
  if (!puede(rol, "conversaciones")) return { error: "Sin permiso para atender conversaciones." };
  if (!puedeEscribir(rol)) return { error: "Está en modo de solo lectura." };
  const res = await tomarConversacionAgente(tenantId, conversacionId, usuario, opciones);
  if (!res.ok) return { error: res.mensaje };
  const local = await obtenerConversacion(tenantId, conversacionId);
  await actualizarEstadoConversacion(tenantId, conversacionId, {
    estado: "tomada",
    tomadaPor: usuario,
    pidePersona: false,
  });
  if (local?.resourceId) {
    await sincronizarTareaAtencion(tenantId, local.resourceId, "tomar", usuario);
  }
  return { ok: "Conversación tomada. El agente no intervendrá hasta que la devuelva." };
}

export async function devolverConversacionConPermiso(
  rol: unknown,
  tenantId: string,
  conversacionId: string,
  usuario: string,
  opciones?: { destino?: DestinoAgente; fetchFn?: typeof fetch },
): Promise<ResultadoAccionBandeja> {
  if (!puede(rol, "conversaciones")) return { error: "Sin permiso para atender conversaciones." };
  if (!puedeEscribir(rol)) return { error: "Está en modo de solo lectura." };
  const res = await devolverConversacionAgente(tenantId, conversacionId, usuario, opciones);
  if (!res.ok) return { error: res.mensaje };
  const local = await obtenerConversacion(tenantId, conversacionId);
  await actualizarEstadoConversacion(tenantId, conversacionId, {
    estado: "agente",
    tomadaPor: null,
    pidePersona: false,
  });
  if (local?.resourceId) {
    await sincronizarTareaAtencion(tenantId, local.resourceId, "devolver", usuario);
  }
  return { ok: "Conversación devuelta al agente." };
}

/** Borra la memoria del cliente para que el agente lo atienda de cero (útil para volver a probar). */
export async function olvidarConversacionConPermiso(
  rol: unknown,
  tenantId: string,
  conversacionId: string,
  usuario: string,
  opciones?: { destino?: DestinoAgente; fetchFn?: typeof fetch },
): Promise<ResultadoAccionBandeja> {
  if (!puede(rol, "conversaciones")) return { error: "Sin permiso para atender conversaciones." };
  if (!puedeEscribir(rol)) return { error: "Está en modo de solo lectura." };
  const res = await olvidarConversacionAgente(tenantId, conversacionId, usuario, opciones);
  if (!res.ok) return { error: res.mensaje };
  return { ok: "Memoria del cliente borrada: el agente lo atiende de cero. Los mensajes siguen aquí." };
}

export async function responderConversacionConPermiso(
  rol: unknown,
  tenantId: string,
  conversacionId: string,
  texto: string,
  usuario: string,
  opciones?: { destino?: DestinoAgente; fetchFn?: typeof fetch; idempotencia?: string },
): Promise<ResultadoAccionBandeja> {
  if (!puede(rol, "conversaciones")) return { error: "Sin permiso para responder conversaciones." };
  if (!puedeEscribir(rol)) return { error: "Está en modo de solo lectura." };
  const limpio = texto.trim();
  if (!limpio) return { error: "Escriba un mensaje antes de enviar." };
  const res = await responderConversacionAgente(
    tenantId,
    conversacionId,
    { texto: limpio.slice(0, 4000), usuario, idempotencia: opciones?.idempotencia ?? randomUUID() },
    opciones,
  );
  if (!res.ok) return { error: res.mensaje };
  const local = await obtenerConversacion(tenantId, conversacionId);
  if (local) {
    await avisarConversacion(tenantId, {
      conversacionId,
      resourceId: local.resourceId,
      nombre: local.nombre,
      estado: "tomada",
      tomadaPor: usuario,
      ultimoAutor: "persona",
      vistaPrevia: limpio.slice(0, 120),
      ultimoEn: new Date().toISOString(),
      pidePersona: false,
    });
    await sincronizarTareaAtencion(tenantId, local.resourceId, "tomar", usuario);
  }
  return { ok: "Mensaje enviado." };
}

export async function tomarConversacionPanel(conversacionId: string): Promise<ResultadoAccionBandeja> {
  const s = await sesionBandeja();
  const res = await tomarConversacionConPermiso(s.rol, s.tenantId, conversacionId, s.usuario);
  revalidatePath("/panel/conversaciones");
  revalidatePath(`/panel/conversaciones/${conversacionId}`);
  return res;
}

export async function devolverConversacionPanel(conversacionId: string): Promise<ResultadoAccionBandeja> {
  const s = await sesionBandeja();
  const res = await devolverConversacionConPermiso(s.rol, s.tenantId, conversacionId, s.usuario);
  revalidatePath("/panel/conversaciones");
  revalidatePath(`/panel/conversaciones/${conversacionId}`);
  return res;
}

export async function olvidarConversacionPanel(conversacionId: string): Promise<ResultadoAccionBandeja> {
  const s = await sesionBandeja();
  const res = await olvidarConversacionConPermiso(s.rol, s.tenantId, conversacionId, s.usuario);
  revalidatePath(`/panel/conversaciones/${conversacionId}`);
  return res;
}

export async function responderConversacionPanel(
  conversacionId: string,
  _: unknown,
  f: FormData,
): Promise<ResultadoAccionBandeja> {
  const s = await sesionBandeja();
  const texto = String(f.get("texto") ?? "");
  const res = await responderConversacionConPermiso(s.rol, s.tenantId, conversacionId, texto, s.usuario);
  revalidatePath("/panel/conversaciones");
  revalidatePath(`/panel/conversaciones/${conversacionId}`);
  return res;
}

export async function obtenerMediaBandeja(tenantId: string, mediaId: string) {
  return obtenerMediaAgente(tenantId, mediaId);
}
