import { arm } from "@/arm-cliente";
import { chatDePruebaActivo, negocioElegido } from "../acceso";

/** Imagen del QR de cobro del negocio, para mostrarla en el chat cuando Nova da los datos de pago. Solo negocios publicados; sin QR vigente → 404. */
export async function GET(req: Request) {
  if (!chatDePruebaActivo()) return new Response("No disponible", { status: 404 });
  const tenantId = await negocioElegido(new URL(req.url).searchParams.get("tenantId"));
  if (!tenantId) return new Response("No encontrado", { status: 404 });
  try {
    const qr = await arm.obtenerQrPago({ tenantId });
    if (!qr) return new Response("Sin QR vigente", { status: 404 });
    return new Response(new Uint8Array(Buffer.from(qr.base64, "base64")), { headers: { "content-type": qr.mime, "cache-control": "private, max-age=60", "x-content-type-options": "nosniff" } });
  } catch {
    return new Response("No disponible", { status: 503 });
  }
}
