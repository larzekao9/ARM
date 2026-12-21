import { ImagenInvalida, leerImagenPrivada } from "@/models/almacen";
import { leerComprobanteDe, leerImagenComprobanteDb } from "@/models/pagos";
import { puede } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";

/** Las imágenes de comprobantes son PRIVADAS: solo se sirven a una persona con sesión del panel. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return new Response("No autorizado", { status: 401 });
  if (!puede(sesion.rol, "pagos")) return new Response("No permitido para su rol", { status: 403 });
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return new Response("No encontrado", { status: 404 });

  const c = await leerComprobanteDe(sesion.tenantId, id);
  if (!c) return new Response("No encontrado", { status: 404 });
  try {
    const bytes = c.imagenRef === "db:comprobante"
      ? await leerImagenComprobanteDb(sesion.tenantId, c.id)
      : await leerImagenPrivada(c.imagenRef);
    if (!bytes) return new Response("No encontrado", { status: 404 });
    return new Response(new Uint8Array(bytes), {
      headers: { "content-type": c.imagenMime, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch (e) {
    return new Response(e instanceof ImagenInvalida ? "No permitido" : "No encontrado", { status: 404 });
  }
}
