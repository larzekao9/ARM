import { toAISdkMessages } from "@mastra/ai-sdk/ui";
import { RequestContext } from "@mastra/core/request-context";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { mastra } from "@/mastra";
import { decodificarImagen, procesarImagenDePago } from "@/mastra/comprobantes";
import { interceptarMensaje } from "@/mastra/entrada";
import { textoSeguro } from "@/mastra/guardia";
import { extraerConVision, visionActiva } from "@/mastra/vision";
import { prepararContexto } from "@/mastra/recuperacion";

/**
 * Chat web de PRUEBA (no es el canal del cliente: ese será WhatsApp por Kapso, Paso 3).
 * El servidor decide tenantId, thread y resource; el navegador solo aporta un sessionId aleatorio
 * (guardado en su localStorage) para separar conversaciones. Nada de eso lo decide el modelo.
 */
const SESSION_OK = /^[a-z0-9-]{8,64}$/i;

function ids(tenantId: string, sessionId: unknown) {
  if (typeof sessionId !== "string" || !SESSION_OK.test(sessionId)) return null;
  return { thread: `web-${sessionId}`, resource: `${tenantId}:web-${sessionId}` };
}

/** Responde con un texto fijo (decidido por el código, no por el modelo) con el mismo formato de streaming. */
function textoComoStream(texto: string) {
  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({ type: "text-start", id: "aviso" });
      writer.write({ type: "text-delta", id: "aviso", delta: texto });
      writer.write({ type: "text-end", id: "aviso" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

export async function postChat(req: Request, TENANT_ID: string) {
  const body = await req.json();
  const sesion = ids(TENANT_ID, body?.sessionId);
  if (!sesion) return Response.json({ error: "sessionId inválido" }, { status: 400 });

  // Imagen adjunta = comprobante de pago. Lo procesa el CÓDIGO (el modelo conversacional nunca ve la imagen):
  // se guarda en privado y queda "por validar". Una persona aprueba desde el panel.
  const ultimoMsg = body.messages?.at(-1);
  const archivo = (ultimoMsg?.parts ?? []).find((p: any) => p.type === "file" && typeof p.url === "string");
  if (archivo) {
    const bytes = decodificarImagen(archivo.url);
    const { respuesta } = bytes
      ? await procesarImagenDePago({ tenantId: TENANT_ID, resourceId: sesion.resource, bytes, extraer: visionActiva() ? extraerConVision : undefined })
      : { respuesta: "No pude abrir ese archivo. Por favor envíe la captura del comprobante como imagen (JPG, PNG o WEBP)." };
    return textoComoStream(respuesta);
  }

  // Capa de entrada (antes del modelo): pase a humano por código y silencio si una persona ya tiene el caso.
  // En WhatsApp (Paso 3) el webhook hará esta misma llamada; con "silencio" simplemente no enviará nada.
  const ultimo = body.messages?.at(-1);
  const texto: string = (ultimo?.parts ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join(" ");
  const entrada = await interceptarMensaje({ tenantId: TENANT_ID, resourceId: sesion.resource, threadId: sesion.thread, texto });
  if (entrada) {
    const aviso =
      entrada.tipo === "escalado"
        ? entrada.respuesta
        : "Una persona del equipo ya tiene su caso y le escribirá pronto. Gracias por su paciencia."; // solo para este chat de prueba
    return textoComoStream(aviso);
  }

  const requestContext = new RequestContext();
  requestContext.set("tenantId", TENANT_ID);
  await prepararContexto(requestContext, TENANT_ID, texto); // catálogo relevante, buscado por código

  // Se usa generate (no streaming): así la guardia de salida revisa la respuesta COMPLETA antes de que el cliente la vea
  // y puede pedirle al modelo que la rehaga. WhatsApp funcionará igual (se envía el mensaje final).
  // El navegador solo aporta el texto del último mensaje; el historial lo pone la memoria del servidor.
  const r = await mastra.getAgent("nova").generate(texto, { memory: sesion, requestContext });

  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      // Etiquetas 🔧 de las herramientas usadas (solo para este chat de prueba).
      for (const paso of r.steps ?? []) {
        for (const tr of paso.toolResults ?? []) {
          const t = (tr as { payload?: { toolCallId?: string; toolName?: string; args?: unknown; result?: unknown } }).payload;
          if (!t?.toolName) continue;
          const id = t.toolCallId ?? `${t.toolName}-${Math.random()}`;
          writer.write({ type: "tool-input-available", toolCallId: id, toolName: t.toolName, input: t.args ?? {} });
          writer.write({ type: "tool-output-available", toolCallId: id, output: t.result ?? {} });
        }
      }
      writer.write({ type: "text-start", id: "resp" });
      writer.write({ type: "text-delta", id: "resp", delta: textoSeguro(r) });
      writer.write({ type: "text-end", id: "resp" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

/** Historial de la conversación (para no perderla al recargar la página). */
export async function getHistorial(req: Request, TENANT_ID: string) {
  const sesion = ids(TENANT_ID, new URL(req.url).searchParams.get("sessionId"));
  if (!sesion) return Response.json([]);

  const memory = await mastra.getAgentById("nova").getMemory();
  if (!memory) return Response.json([]);

  // Una sesión nueva aún no tiene hilo: no es un error, simplemente no hay historial.
  try {
    const { messages } = await memory.recall({ threadId: sesion.thread, resourceId: sesion.resource });
    return Response.json(toAISdkMessages(messages));
  } catch {
    return Response.json([]);
  }
}
