import { eq } from "drizzle-orm";
import { db, schema } from "@/models/db";
import { leerImagenPrivada } from "@/models/almacen";
import { puede } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";

/** Vista previa del QR de cobro del propio negocio (privada: solo con sesión del panel). */
export async function GET() {
  const sesion = await sesionActual();
  if (!sesion) return new Response("No autorizado", { status: 401 });
  if (!puede(sesion.rol, "config")) return new Response("No permitido para su rol", { status: 403 });
  const [n] = await db.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, sesion.tenantId));
  const qr = (n?.config as { cuenta_qr?: { imagenRef?: string; imagenMime?: string } | null } | undefined)?.cuenta_qr;
  if (!qr?.imagenRef) return new Response("Sin QR", { status: 404 });
  try {
    return new Response(new Uint8Array(leerImagenPrivada(qr.imagenRef)), { headers: { "content-type": qr.imagenMime ?? "image/png", "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  } catch {
    return new Response("No encontrado", { status: 404 });
  }
}
