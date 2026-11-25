import { getHistorial, postChat } from "../chat/manejador";
import { sesionActual } from "@/panel/sesion";

/**
 * Chat de PRUEBA del dueño: habla con el agente de SU negocio. El negocio sale de la sesión (cookie firmada),
 * nunca de lo que envíe el navegador. En WhatsApp, el negocio saldrá del número que recibió el mensaje.
 */
export async function POST(req: Request) {
  const s = await sesionActual();
  if (!s) return new Response("No autorizado", { status: 401 });
  return postChat(req, s.tenantId);
}

export async function GET(req: Request) {
  const s = await sesionActual();
  if (!s) return new Response("No autorizado", { status: 401 });
  return getHistorial(req, s.tenantId);
}
