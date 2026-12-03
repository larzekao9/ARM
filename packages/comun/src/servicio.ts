import { timingSafeEqual } from "node:crypto";

/**
 * Autenticación entre servicios (ARM ↔ Nova): clave compartida en `Authorization: Bearer <clave>` y negocio en `X-Tenant-Id`.
 * Funciones puras compartidas para que las dos APIs (la del ARM y la de Nova) validen exactamente igual.
 */

/** Compara la clave del encabezado con la esperada en tiempo constante. Sin clave configurada, nadie entra. */
export function claveDeServicioValida(req: Request, esperada: string | undefined): boolean {
  const clave = esperada?.trim();
  if (!clave) return false;
  const auth = req.headers.get("authorization");
  if (!auth || !auth.startsWith("Bearer ")) return false;
  const a = Buffer.from(auth.slice(7));
  const b = Buffer.from(clave);
  return a.length === b.length && timingSafeEqual(a, b);
}

const TENANT_OK = /^[a-z0-9_-]{1,100}$/i;

/** Negocio del encabezado `X-Tenant-Id` (lo pone el servidor que llama, nunca el navegador ni el modelo). null si falta o es inválido. */
export function tenantDeEncabezado(req: Request): string | null {
  const t = req.headers.get("x-tenant-id")?.trim() ?? "";
  return TENANT_OK.test(t) ? t : null;
}
