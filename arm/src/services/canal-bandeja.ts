import { createHmac } from "node:crypto";
import { leerDestinoAgente } from "@/models/atencion";

/**
 * Cliente HTTP firmado ARM → agente (`/arm/bandeja/*`, D8).
 * Timeout de 5 s y errores tipados para que el panel nunca se cuelgue si el agente no responde.
 */

export type DestinoAgente = { urlApi: string; secreto: string };

export type ErrorAgente = {
  ok: false;
  motivo: "agente_no_disponible" | "ventana_cerrada" | "no_existe";
  mensaje: string;
};

export type ResultadoAgente<T> = { ok: true; datos: T } | ErrorAgente;

export type ConversacionAgente = {
  id: string;
  resourceId: string;
  nombre: string | null;
  estado: "agente" | "pide_persona" | "tomada";
  tomadaPor: string | null;
  ultimoMensaje?: string;
  ultimoEn?: string;
  ventana24hAbierta: boolean;
  motivo: string | null;
};

export type MensajeAgente = {
  id: string;
  autor: "cliente" | "agente" | "persona" | "sistema";
  autorNombre: string | null;
  tipo: string;
  texto: string;
  fecha: string;
  estado: string;
  mediaId: string | null;
};

export function firmarLlamadaAgente(
  secreto: string,
  timestamp: string,
  metodo: string,
  rutaConQuery: string,
  tenantId: string,
  cuerpo: string,
): string {
  // El negocio va firmado: una llamada capturada no se puede repetir cambiando `X-Tenant-Id`.
  const payload = `${timestamp}.${metodo.toUpperCase()} ${rutaConQuery}\n${tenantId}\n${cuerpo}`;
  return `sha256=${createHmac("sha256", secreto).update(payload).digest("hex")}`;
}

type Opciones = {
  destino?: DestinoAgente;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

async function llamarJson<T>(
  tenantId: string,
  metodo: "GET" | "POST",
  rutaConQuery: string,
  cuerpoObj?: Record<string, unknown>,
  opciones: Opciones = {},
): Promise<ResultadoAgente<T>> {
  const destino = opciones.destino ?? (await leerDestinoAgente(tenantId));
  if (!destino) {
    return { ok: false, motivo: "agente_no_disponible", mensaje: "No hay un agente configurado para este negocio." };
  }
  const cuerpo = cuerpoObj !== undefined ? JSON.stringify(cuerpoObj) : "";
  const ts = String(Math.floor(Date.now() / 1000));
  const firma = firmarLlamadaAgente(destino.secreto, ts, metodo, rutaConQuery, tenantId, cuerpo);
  const fetchFn = opciones.fetchFn ?? fetch;

  try {
    const resp = await fetchFn(`${destino.urlApi}${rutaConQuery}`, {
      method: metodo,
      headers: {
        "X-Tenant-Id": tenantId,
        "X-Arm-Timestamp": ts,
        "X-Arm-Signature": firma,
        ...(cuerpo ? { "Content-Type": "application/json" } : {}),
      },
      ...(cuerpo ? { body: cuerpo } : {}),
      signal: AbortSignal.timeout(opciones.timeoutMs ?? 5000),
    });

    if (resp.status === 404) {
      return { ok: false, motivo: "no_existe", mensaje: "La conversación no existe en el agente." };
    }
    if (resp.status === 409) {
      const txt = await resp.text();
      if (txt.includes("ventana_cerrada")) {
        return {
          ok: false,
          motivo: "ventana_cerrada",
          mensaje: "Pasaron más de 24 h desde el último mensaje del cliente: no se puede enviar texto libre.",
        };
      }
      return { ok: false, motivo: "agente_no_disponible", mensaje: txt || "Conflicto al responder." };
    }
    if (!resp.ok) {
      return { ok: false, motivo: "agente_no_disponible", mensaje: `El agente respondió ${resp.status}.` };
    }
    const datos = (await resp.json()) as T;
    return { ok: true, datos };
  } catch {
    return {
      ok: false,
      motivo: "agente_no_disponible",
      mensaje: "No se pudo conectar con el agente en este momento.",
    };
  }
}

export function listarConversacionesAgente(
  tenantId: string,
  filtros: { estado?: string; q?: string; limite?: number } = {},
  opciones?: Opciones,
) {
  const qs = new URLSearchParams();
  if (filtros.estado) qs.set("estado", filtros.estado);
  if (filtros.q) qs.set("q", filtros.q);
  if (filtros.limite) qs.set("limite", String(filtros.limite));
  const q = qs.toString();
  const ruta = `/arm/bandeja/conversaciones${q ? `?${q}` : ""}`;
  return llamarJson<{ conversaciones: ConversacionAgente[] }>(tenantId, "GET", ruta, undefined, opciones);
}

export function obtenerMensajesAgente(
  tenantId: string,
  conversacionId: string,
  opciones?: Opciones,
) {
  const ruta = `/arm/bandeja/conversaciones/${encodeURIComponent(conversacionId)}/mensajes`;
  return llamarJson<{ conversacion: ConversacionAgente; mensajes: MensajeAgente[] }>(
    tenantId,
    "GET",
    ruta,
    undefined,
    opciones,
  );
}

export function tomarConversacionAgente(
  tenantId: string,
  conversacionId: string,
  usuario: string,
  opciones?: Opciones,
) {
  const ruta = `/arm/bandeja/conversaciones/${encodeURIComponent(conversacionId)}/tomar`;
  return llamarJson<{ ok: true; estado: string; tomadaPor: string }>(
    tenantId,
    "POST",
    ruta,
    { usuario },
    opciones,
  );
}

export function devolverConversacionAgente(
  tenantId: string,
  conversacionId: string,
  usuario: string,
  opciones?: Opciones,
) {
  const ruta = `/arm/bandeja/conversaciones/${encodeURIComponent(conversacionId)}/devolver`;
  return llamarJson<{ ok: true; estado: string }>(tenantId, "POST", ruta, { usuario }, opciones);
}

/** Borra la memoria del cliente en el agente (recuerdos, tema, carrito); los mensajes quedan. */
export function olvidarConversacionAgente(
  tenantId: string,
  conversacionId: string,
  usuario: string,
  opciones?: Opciones,
) {
  const ruta = `/arm/bandeja/conversaciones/${encodeURIComponent(conversacionId)}/olvidar`;
  return llamarJson<{ ok: true }>(tenantId, "POST", ruta, { usuario }, opciones);
}

export function responderConversacionAgente(
  tenantId: string,
  conversacionId: string,
  p: { texto: string; usuario: string; idempotencia: string },
  opciones?: Opciones,
) {
  const ruta = `/arm/bandeja/conversaciones/${encodeURIComponent(conversacionId)}/responder`;
  return llamarJson<{ ok: true; outboxId: number | null; estado: string }>(
    tenantId,
    "POST",
    ruta,
    p,
    opciones,
  );
}

export async function obtenerMediaAgente(
  tenantId: string,
  mediaId: string,
  opciones: Opciones = {},
): Promise<ResultadoAgente<{ bytes: ArrayBuffer; contentType: string }>> {
  const destino = opciones.destino ?? (await leerDestinoAgente(tenantId));
  if (!destino) {
    return { ok: false, motivo: "agente_no_disponible", mensaje: "No hay un agente configurado." };
  }
  const ruta = `/arm/bandeja/media/${mediaId}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const firma = firmarLlamadaAgente(destino.secreto, ts, "GET", ruta, tenantId, "");
  const fetchFn = opciones.fetchFn ?? fetch;
  try {
    const resp = await fetchFn(`${destino.urlApi}${ruta}`, {
      method: "GET",
      headers: {
        "X-Tenant-Id": tenantId,
        "X-Arm-Timestamp": ts,
        "X-Arm-Signature": firma,
      },
      signal: AbortSignal.timeout(opciones.timeoutMs ?? 5000),
    });
    if (resp.status === 404) return { ok: false, motivo: "no_existe", mensaje: "Archivo no encontrado." };
    if (!resp.ok) return { ok: false, motivo: "agente_no_disponible", mensaje: "Error leyendo archivo." };
    return {
      ok: true,
      datos: {
        bytes: await resp.arrayBuffer(),
        contentType: resp.headers.get("content-type") || "application/octet-stream",
      },
    };
  } catch {
    return { ok: false, motivo: "agente_no_disponible", mensaje: "No se pudo conectar con el agente." };
  }
}
