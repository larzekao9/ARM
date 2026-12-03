import { limpiarNombre, normalizarTelefono } from "@nova/comun/telefono";
import { arm } from "@/arm-cliente";
import { chatDePruebaActivo, negocioElegido } from "../acceso";

/** Alta del cliente al entrar al chat: nombre + teléfono + negocio. El `resourceId` lo arma el servidor (nunca el navegador). */
export async function POST(req: Request) {
  if (!chatDePruebaActivo()) return new Response("No disponible", { status: 404 });
  const body = await req.json().catch(() => null);
  const tenantId = await negocioElegido(body?.tenantId);
  const telefono = normalizarTelefono(body?.telefono);
  const nombre = limpiarNombre(body?.nombre);
  if (!tenantId) return Response.json({ error: "Elija un negocio de la lista." }, { status: 400 });
  if (!nombre) return Response.json({ error: "Escriba su nombre." }, { status: 400 });
  if (!telefono) return Response.json({ error: "Escriba un teléfono válido (ej. 71234567)." }, { status: 400 });
  const sessionId = `wa-${telefono}`;
  try {
    const r = await arm.registrarCliente({ tenantId }, { resourceId: `${tenantId}:${sessionId}`, nombre, telefono });
    // Para el comprobante de prueba del chat: a nombre de quién y a qué cuenta se paga en este negocio.
    const n = await arm.obtenerNegocio({ tenantId }).catch(() => null);
    const qr = n?.metodos_pago.find((m) => m.tipo === "qr");
    const destinatario = n?.destinatarios_validos[0] ?? n?.negocio ?? "";
    const cuenta = qr?.detalle.match(/\d[\d .-]{3,}/)?.[0]?.trim();
    return Response.json({ ok: true, nuevo: r.nuevo, sessionId, tenantId, nombre, telefono, destinatario, cuenta });
  } catch {
    return Response.json({ error: "No se pudo registrar. Intente de nuevo." }, { status: 503 });
  }
}
