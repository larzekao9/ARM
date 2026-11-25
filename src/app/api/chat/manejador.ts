import { toAISdkMessages } from "@mastra/ai-sdk/ui";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { mastra } from "@/mastra";
import { decodificarAudio, decodificarDocumento, decodificarImagen } from "@/mastra/comprobantes";
import { procesarMensaje, type Media } from "@/mastra/pipeline";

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

  // El navegador solo aporta el último mensaje (texto y/o archivo); el historial lo pone la memoria del servidor.
  const ultimo = body.messages?.at(-1);
  const archivo = (ultimo?.parts ?? []).find((p: any) => p.type === "file" && typeof p.url === "string");
  const texto: string = (ultimo?.parts ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join(" ");

  let media: Media[] = [];
  if (archivo) {
    const url = String(archivo.url);
    const tipo = url.startsWith("data:audio/") ? "audio" : url.startsWith("data:application/pdf") ? "documento" : "imagen";
    const bytes = tipo === "audio" ? decodificarAudio(url) : tipo === "documento" ? decodificarDocumento(url) : decodificarImagen(url);
    if (!bytes) return textoComoStream("No pude abrir ese archivo. Envíe una imagen (JPG, PNG o WEBP), un PDF o un audio.");
    media = [{ tipo, bytes }];
  }

  // Todo el trabajo (comprobantes, pase a humano, contexto, agente, guardia) lo hace el pipeline, igual para todo canal.
  const r = await procesarMensaje({ tenantId: TENANT_ID, resourceId: sesion.resource, threadId: sesion.thread, texto, media });

  if (r.tipo === "silencio") return textoComoStream("Una persona del equipo ya tiene su caso y le escribirá pronto. Gracias por su paciencia."); // solo para este chat de prueba
  if (r.tipo === "codigo") return textoComoStream(r.texto);

  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      // Etiquetas 🔧 de las herramientas usadas (solo para este chat de prueba).
      for (const paso of r.bruto.steps ?? []) {
        for (const tr of paso.toolResults ?? []) {
          const t = (tr as { payload?: { toolCallId?: string; toolName?: string; args?: unknown; result?: unknown } }).payload;
          if (!t?.toolName) continue;
          const id = t.toolCallId ?? `${t.toolName}-${Math.random()}`;
          writer.write({ type: "tool-input-available", toolCallId: id, toolName: t.toolName, input: t.args ?? {} });
          writer.write({ type: "tool-output-available", toolCallId: id, output: t.result ?? {} });
        }
      }
      writer.write({ type: "text-start", id: "resp" });
      writer.write({ type: "text-delta", id: "resp", delta: r.texto });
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
