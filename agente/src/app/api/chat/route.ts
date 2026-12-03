import { chatDePruebaActivo, negocioElegido } from "./acceso";
import { getHistorial, postChat } from "./manejador";

/** Chat de prueba con registro: el cuerpo trae `tenantId` (elegido en el select) y `sessionId` = `wa-<teléfono>`. Se valida contra los negocios publicados. */
export async function POST(req: Request) {
  if (!chatDePruebaActivo()) return new Response("No disponible", { status: 404 });
  const body = await req.clone().json().catch(() => null);
  const tenant = await negocioElegido(body?.tenantId);
  if (!tenant) return Response.json({ error: "Negocio no disponible" }, { status: 400 });
  return postChat(req, tenant);
}

export async function GET(req: Request) {
  if (!chatDePruebaActivo()) return new Response("No disponible", { status: 404 });
  const tenant = await negocioElegido(new URL(req.url).searchParams.get("tenantId"));
  return tenant ? getHistorial(req, tenant) : Response.json([]);
}
