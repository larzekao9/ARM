import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/models/db";
import {
  contarIntentosAcceso,
  exigirServicioActivo,
  registrarIntentoAcceso,
} from "@/models/plataforma";

export type TipoEstadoAgente =
  | "suspendido"
  | "faltan_productos"
  | "sin_datos"
  | "sin_whatsapp"
  | "conectando"
  | "con_falla"
  | "listo"
  | "encendido";

export type EstadoPantallaAgente = {
  tipo: TipoEstadoAgente;
  frase: string;
  boton: string;
};

/** Calcula el estado principal y la acción única de la pantalla «Mi agente» (6.2). */
export function estadoPantallaAgente(p: {
  servicio: "activo" | "suspendido";
  productosVisibles: number;
  canalEstado: "sin_conectar" | "conectando" | "conectado" | "con_falla" | "desconectado" | "desconocido";
  agenteEncendido: boolean;
  agenteNombre: string;
  numeroVisible: string | null;
}): EstadoPantallaAgente {
  if (p.servicio === "suspendido") {
    return {
      tipo: "suspendido",
      frase: "Su servicio está suspendido. Sus datos están a salvo.",
      boton: "Escribir a soporte",
    };
  }
  if (p.productosVisibles <= 0) {
    return {
      tipo: "faltan_productos",
      frase: "Cargue sus productos para que el agente tenga qué ofrecer.",
      boton: "Cargar productos",
    };
  }
  if (p.canalEstado === "desconocido") {
    return {
      tipo: "sin_datos",
      frase: "No pudimos consultar el estado. Su agente puede seguir atendiendo.",
      boton: "Reintentar",
    };
  }
  if (p.canalEstado === "sin_conectar" || p.canalEstado === "desconectado") {
    return {
      tipo: "sin_whatsapp",
      frase: "Conecte su WhatsApp para que sus clientes puedan escribirle.",
      boton: "Conectar WhatsApp",
    };
  }
  if (p.canalEstado === "conectando") {
    return {
      tipo: "conectando",
      frase: "Estamos terminando de conectar su número. Suele tardar unos minutos.",
      boton: "Revisar",
    };
  }
  if (p.canalEstado === "con_falla") {
    return {
      tipo: "con_falla",
      frase: "No pudimos terminar la conexión.",
      boton: "Intentar de nuevo",
    };
  }
  if (p.agenteEncendido) {
    const num = p.numeroVisible ? ` en ${p.numeroVisible}` : "";
    return {
      tipo: "encendido",
      frase: `${p.agenteNombre || "Su agente"} está atendiendo${num}.`,
      boton: "Apagar",
    };
  }
  return {
    tipo: "listo",
    frase: "Todo listo. Pruébelo y enciéndalo cuando quiera.",
    boton: "Encender",
  };
}

/** Exige un producto visible, WhatsApp conectado y servicio activo antes de encender. */
export async function puedeEncenderAgente(
  tenantId: string,
  canalEstado: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const act = await exigirServicioActivo(tenantId);
  if (!act.ok) return act;

  const [prod] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.productos)
    .where(
      and(
        eq(schema.productos.tenantId, tenantId),
        eq(schema.productos.activo, true),
        eq(schema.productos.visibleClientes, true),
      ),
    );
  if (Number(prod?.n ?? 0) <= 0) {
    return { ok: false, error: "Cargue al menos un producto visible antes de encender su agente." };
  }
  if (canalEstado === "desconocido") {
    return { ok: false, error: "No pudimos consultar el estado. Intente de nuevo." };
  }
  if (canalEstado !== "conectado") {
    return { ok: false, error: "Conecte su WhatsApp antes de encender su agente." };
  }
  return { ok: true };
}

/** Límite de 60 mensajes de prueba por día y negocio en `intentos_acceso`. */
export async function verificarLimitePruebas(
  tenantId: string,
  tope = 60,
): Promise<{ ok: true; usados: number } | { ok: false; error: string }> {
  const clave = `prueba_agente:${tenantId}`;
  const usados = await contarIntentosAcceso(clave, 24 * 3_600_000);
  if (usados >= tope) {
    return { ok: false, error: `Llegó al límite diario de ${tope} mensajes de prueba. Intente mañana.` };
  }
  await registrarIntentoAcceso(clave);
  return { ok: true, usados: usados + 1 };
}
