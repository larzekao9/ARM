import { claveDeServicioValida, tenantDeEncabezado } from "@nova/comun/servicio";
import { getHistorial, postChat } from "../../../chat/manejador";

/**
 * API de CHAT de Nova para otros servicios (el panel del ARM la usa en «Probar mi agente»). Dos candados:
 *  1. clave de servicio (`Authorization: Bearer NOVA_SERVICE_KEY`): sin ella, 401;
 *  2. el negocio sale del encabezado `X-Tenant-Id` que pone el SERVIDOR que llama (el ARM, desde la sesión del dueño),
 *     nunca del cuerpo ni del navegador (regla 3).
 */
function autorizar(req: Request): { tenantId: string } | Response {
  if (!claveDeServicioValida(req, process.env.NOVA_SERVICE_KEY)) return Response.json({ error: "No autorizado" }, { status: 401 });
  const tenantId = tenantDeEncabezado(req);
  if (!tenantId) return Response.json({ codigo: "TENANT_INVALIDO", error: "Encabezado X-Tenant-Id faltante o inválido" }, { status: 400 });
  return { tenantId };
}

export async function POST(req: Request) {
  const a = autorizar(req);
  return a instanceof Response ? a : postChat(req, a.tenantId);
}

export async function GET(req: Request) {
  const a = autorizar(req);
  return a instanceof Response ? a : getHistorial(req, a.tenantId);
}
