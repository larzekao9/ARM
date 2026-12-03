import { sesionActual } from "@/controllers/sesion";

/**
 * Chat de PRUEBA del dueño: el agente es de NOVA y vive en otro servicio. Este endpoint (del ARM) solo comprueba la sesión del dueño
 * y reenvía la petición a la API de chat de Nova (`NOVA_URL`) con la clave de servicio y el negocio de la sesión (cookie firmada),
 * nunca el que diga el navegador. Si Nova está apagada, el ARM sigue funcionando y aquí se responde 503.
 */
async function reenviar(req: Request, metodo: "GET" | "POST"): Promise<Response> {
  const s = await sesionActual();
  if (!s) return new Response("No autorizado", { status: 401 });

  const base = process.env.NOVA_URL?.trim().replace(/\/+$/, "");
  const clave = process.env.NOVA_SERVICE_KEY?.trim();
  if (!base || !clave) return Response.json({ error: "El agente no está configurado (faltan NOVA_URL y NOVA_SERVICE_KEY)." }, { status: 503 });

  const query = metodo === "GET" ? new URL(req.url).search : "";
  try {
    const arriba = await fetch(`${base}/api/nova/v1/chat${query}`, {
      method: metodo,
      headers: { authorization: `Bearer ${clave}`, "x-tenant-id": s.tenantId, ...(metodo === "POST" ? { "content-type": "application/json" } : {}) },
      body: metodo === "POST" ? await req.text() : undefined,
      signal: AbortSignal.timeout(120_000),
      cache: "no-store",
    });
    // La respuesta (incluido el flujo de mensajes) pasa tal cual; solo se reenvían los encabezados que importan.
    const headers = new Headers();
    for (const h of ["content-type", "cache-control", "x-vercel-ai-ui-message-stream", "x-accel-buffering"]) {
      const v = arriba.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new Response(arriba.body, { status: arriba.status, headers });
  } catch {
    return Response.json({ error: "El agente no está disponible en este momento. Intente de nuevo en unos segundos." }, { status: 503 });
  }
}

export const POST = (req: Request) => reenviar(req, "POST");
export const GET = (req: Request) => reenviar(req, "GET");
