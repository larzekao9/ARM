import { NextResponse } from "next/server";
import { obtenerMediaBandeja } from "@/controllers/conversaciones";
import { puede } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";

/** Proxy autenticado para mostrar fotos de la bandeja desde el agente sin exponer el secreto HMAC. */
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string[] }> },
) {
  const s = await sesionActual();
  if (!s || !puede(s.rol, "conversaciones")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const { id } = await context.params;
  const mediaId = id.join("/");
  if (!mediaId || mediaId.includes("..")) {
    return NextResponse.json({ error: "Identificador inválido" }, { status: 400 });
  }
  const res = await obtenerMediaBandeja(s.tenantId, mediaId);
  if (!res.ok) {
    return NextResponse.json({ error: res.mensaje }, { status: res.motivo === "no_existe" ? 404 : 502 });
  }
  return new NextResponse(res.datos.bytes, {
    status: 200,
    headers: {
      "Content-Type": res.datos.contentType,
      "Cache-Control": "private, max-age=300",
    },
  });
}
