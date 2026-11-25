import { handleChatStream } from "@mastra/ai-sdk";
import { toAISdkMessages } from "@mastra/ai-sdk/ui";
import { RequestContext } from "@mastra/core/request-context";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { mastra } from "@/mastra";
import { novaDebeResponder } from "@/mastra/datos";

/**
 * Chat web de PRUEBA (no es el canal del cliente: ese será WhatsApp por Kapso, Paso 3).
 * El servidor decide tenantId, thread y resource; el navegador solo aporta un sessionId aleatorio
 * (guardado en su localStorage) para separar conversaciones. Nada de eso lo decide el modelo.
 */
const TENANT_ID = "demo";
const SESSION_OK = /^[a-z0-9-]{8,64}$/i;

function ids(sessionId: unknown) {
  if (typeof sessionId !== "string" || !SESSION_OK.test(sessionId)) return null;
  return { thread: `web-${sessionId}`, resource: `${TENANT_ID}:web-${sessionId}` };
}

export async function POST(req: Request) {
  const body = await req.json();
  const sesion = ids(body?.sessionId);
  if (!sesion) return Response.json({ error: "sessionId inválido" }, { status: 400 });

  // Pase a humano: si una persona ya tiene el caso abierto, Nova NO responde (ni gasta el modelo).
  // En WhatsApp (Paso 3) el webhook hará esta misma comprobación y simplemente no contestará.
  if (!(await novaDebeResponder(TENANT_ID, sesion.resource))) {
    const stream = createUIMessageStream({
      execute: ({ writer }) => {
        writer.write({ type: "text-start", id: "aviso" });
        writer.write({ type: "text-delta", id: "aviso", delta: "Una persona del equipo ya tiene su caso y le escribirá pronto. Gracias por su paciencia." });
        writer.write({ type: "text-end", id: "aviso" });
      },
    });
    return createUIMessageStreamResponse({ stream });
  }

  const requestContext = new RequestContext();
  requestContext.set("tenantId", TENANT_ID);

  const stream = await handleChatStream({
    mastra,
    agentId: "nova",
    version: "v7",
    // Solo se pasan campos conocidos: el navegador no puede inyectar opciones del agente.
    params: {
      id: body.id,
      trigger: body.trigger,
      messages: body.messages,
      memory: sesion,
      requestContext,
    },
  });
  return createUIMessageStreamResponse({ stream });
}

/** Historial de la conversación (para no perderla al recargar la página). */
export async function GET(req: Request) {
  const sesion = ids(new URL(req.url).searchParams.get("sessionId"));
  if (!sesion) return Response.json([]);

  const memory = await mastra.getAgentById("nova").getMemory();
  if (!memory) return Response.json([]);

  const { messages } = await memory.recall({ threadId: sesion.thread, resourceId: sesion.resource });
  return Response.json(toAISdkMessages(messages));
}
