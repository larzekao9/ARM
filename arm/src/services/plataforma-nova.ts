import { firmarLlamadaAgente } from "@/services/canal-bandeja";

/** Cliente HTTP firmado ARM → Nova para `/arm/plataforma/*`. */

export type ResultadoPlataformaNova<T> =
  | { ok: true; datos: T }
  | { ok: false; status: number; mensaje: string };

export type OpcionesLlamadaNova = {
  agenteUrl?: string;
  agenteSecreto?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

export async function llamarPlataformaNova<T>(
  tenantId: string,
  ruta: string,
  cuerpoObj: Record<string, unknown> = {},
  opciones: OpcionesLlamadaNova = {},
): Promise<ResultadoPlataformaNova<T>> {
  const base = (opciones.agenteUrl ?? process.env.AGENTE_URL ?? "").trim().replace(/\/+$/, "");
  const secreto = (opciones.agenteSecreto ?? process.env.AGENTE_SECRETO ?? "").trim();
  if (!base || !secreto) {
    return { ok: false, status: 0, mensaje: "Sin conexión configurada con el servicio del agente." };
  }
  const rutaCompleta = ruta.startsWith("/arm/plataforma") ? ruta : `/arm/plataforma${ruta}`;
  const cuerpo = JSON.stringify(cuerpoObj);
  const ts = String(Math.floor(Date.now() / 1000));
  const firma = firmarLlamadaAgente(secreto, ts, "POST", rutaCompleta, tenantId, cuerpo);
  const fetchFn = opciones.fetchFn ?? fetch;

  try {
    const resp = await fetchFn(`${base}${rutaCompleta}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Tenant-Id": tenantId,
        "X-Arm-Timestamp": ts,
        "X-Arm-Signature": firma,
      },
      body: cuerpo,
      signal: AbortSignal.timeout(opciones.timeoutMs ?? 5_000),
    });
    if (!resp.ok) {
      let msg = `El servicio del agente respondió ${resp.status}.`;
      try {
        const j = (await resp.json()) as { detail?: string };
        if (j?.detail) msg = String(j.detail);
      } catch {
        // conservar mensaje genérico
      }
      return { ok: false, status: resp.status, mensaje: msg };
    }
    const datos = (await resp.json()) as T;
    return { ok: true, datos };
  } catch {
    return { ok: false, status: 0, mensaje: "Sin datos del agente ahora." };
  }
}

export type EstadoAgenteNova = {
  version: number;
  canal: {
    estado: "sin_conectar" | "conectando" | "conectado" | "con_falla" | "desconectado";
    numero_visible: string | null;
    enlace_url: string | null;
    ultimo_error: string | null;
  };
  ultimo_recibido: string | null;
  ultimo_enviado: string | null;
  conversaciones_mes: number;
};

export type ResumenNegocioNova = {
  tenant_id: string;
  conversaciones_mes: number;
  costo_ia_usd: number;
  costo_whatsapp_usd: number | null;
  errores_24h: number;
  mensajes_fallidos: number;
  ultimo_recibido: string | null;
  ultimo_enviado: string | null;
  canal_estado: string;
  numero_visible: string | null;
};

export const estadoNegocioNova = (tenantId: string, op?: OpcionesLlamadaNova) =>
  llamarPlataformaNova<EstadoAgenteNova>(tenantId, "/estado", {}, op);

export const crearEnlaceWhatsappNova = (
  tenantId: string,
  nombre: string,
  armUrlPublica: string,
  op?: OpcionesLlamadaNova,
) =>
  llamarPlataformaNova<{ enlace_url: string; expira_en: string | null }>(
    tenantId,
    "/whatsapp/enlace",
    { nombre, arm_url_publica: armUrlPublica },
    { timeoutMs: 15_000, ...op },
  );

export const asignarNumeroWhatsappNova = (
  tenantId: string,
  phoneNumberId: string,
  numeroVisible?: string,
  op?: OpcionesLlamadaNova,
) =>
  llamarPlataformaNova<{ ok: boolean }>(
    tenantId,
    "/whatsapp/numero",
    { phone_number_id: phoneNumberId, numero_visible: numeroVisible ?? null },
    op,
  );

export const desconectarWhatsappNova = (tenantId: string, op?: OpcionesLlamadaNova) =>
  llamarPlataformaNova<{ ok: boolean }>(tenantId, "/whatsapp/desconectar", {}, op);

export const resumenPlataformaNova = (mes?: string, op?: OpcionesLlamadaNova) =>
  llamarPlataformaNova<{
    pausada: boolean;
    motivo: string;
    negocios: Record<string, ResumenNegocioNova>;
  }>("_plataforma", "/resumen", mes ? { mes } : {}, { timeoutMs: 8_000, ...op });

export const pausaGeneralNova = (
  pausada: boolean,
  motivo: string,
  quien: string,
  op?: OpcionesLlamadaNova,
) =>
  llamarPlataformaNova<{ ok: boolean; pausada: boolean }>(
    "_plataforma",
    "/pausa-general",
    { pausada, motivo, quien },
    op,
  );
