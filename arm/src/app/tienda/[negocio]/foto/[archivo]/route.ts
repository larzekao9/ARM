import { fotoPublicaRegistrada, negocioPorSlug } from "@/models/catalogo";
import { MIME_FOTO, NOMBRE_FOTO, leerFotoProducto } from "@/models/almacen";

/**
 * Foto pública de un producto resuelta por el slug de la tienda (nunca expone `tenant_id`).
 * Si la tienda está apagada, el slug no es el actual o el archivo no está registrado en un producto publicable → 404.
 */
export async function GET(_: Request, ctx: { params: Promise<{ negocio: string; archivo: string }> }) {
  const { negocio, archivo } = await ctx.params;
  if (!NOMBRE_FOTO.test(archivo)) return new Response("No encontrada", { status: 404 });

  const r = await negocioPorSlug(negocio);
  if (r.tipo !== "ok") return new Response("No encontrada", { status: 404 });

  if (!(await fotoPublicaRegistrada(r.negocio.tenantId, archivo))) {
    return new Response("No encontrada", { status: 404 });
  }

  try {
    const bytes = await leerFotoProducto(r.negocio.tenantId, archivo);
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
