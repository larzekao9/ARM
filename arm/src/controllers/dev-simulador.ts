import { timingSafeEqual } from "node:crypto";
import { TenantIdSchema } from "@nova/contrato";
import { emitirCredencialSimulador, listarNegociosDev } from "@/models/dev-simulador";

/**
 * Rutas de desarrollo para el simulador de chat del agente (`/api/dev/*`).
 * Solo existen con `NODE_ENV=development` Y con `ARM_DEV_TOKEN` definido; en cualquier otro caso responden 404
 * como si la ruta no existiera. El token viaja en `X-Dev-Token` (el servidor de desarrollo escucha en toda la red local).
 */

function json(cuerpo: unknown, status = 200): Response {
  return Response.json(cuerpo, { status, headers: { "cache-control": "no-store" } });
}

function noExiste(): Response {
  return new Response("Not found", { status: 404 });
}

function autorizado(req: Request): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  const esperado = process.env.ARM_DEV_TOKEN?.trim();
  if (!esperado) return false;
  const recibido = req.headers.get("x-dev-token")?.trim() ?? "";
  const a = Buffer.from(recibido, "utf8");
  const b = Buffer.from(esperado, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** GET /api/dev/negocios → `{ negocios: [{ tenantId, nombre, estado }] }` */
export async function listarNegocios(req: Request): Promise<Response> {
  if (!autorizado(req)) return noExiste();
  return json({ negocios: await listarNegociosDev() });
}

/** POST /api/dev/credencial `{ tenantId }` → `{ tenantId, nombre, clave, prefijo }` (la clave solo se ve una vez). */
export async function emitirCredencial(req: Request): Promise<Response> {
  if (!autorizado(req)) return noExiste();
  let cuerpo: unknown;
  try {
    cuerpo = await req.json();
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }
  const tenant = TenantIdSchema.safeParse((cuerpo as { tenantId?: unknown } | null)?.tenantId);
  if (!tenant.success) return json({ error: "tenantId faltante o inválido" }, 400);
  const cred = await emitirCredencialSimulador(tenant.data);
  if (!cred) return json({ error: "El negocio no existe" }, 404);
  return json(cred);
}
