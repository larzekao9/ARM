import { fotoProductoRegistrada } from "@/controllers/consultas";
import { MIME_FOTO, NOMBRE_FOTO, leerFotoProducto } from "@/models/almacen";

/**
 * Foto de un producto, pública (es para mostrarla en el catálogo). Solo sirve archivos que estén registrados como foto de un producto
 * de ese negocio: nunca comprobantes ni otros archivos privados. El nombre es un UUID, así que no se puede adivinar ni recorrer carpetas.
 */
export async function GET(_: Request, ctx: { params: Promise<{ tenant: string; archivo: string }> }) {
  const { tenant, archivo } = await ctx.params;
  if (!/^[a-z0-9_-]+$/i.test(tenant) || !NOMBRE_FOTO.test(archivo)) return new Response("No encontrada", { status: 404 });
  if (!(await fotoProductoRegistrada(tenant, archivo))) return new Response("No encontrada", { status: 404 });
  try {
    const bytes = await leerFotoProducto(tenant, archivo);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": MIME_FOTO[archivo.split(".").pop() ?? ""] ?? "application/octet-stream",
        "Cache-Control": "public, max-age=86400, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("No encontrada", { status: 404 });
  }
}
