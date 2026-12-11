import { createOllama } from "ollama-ai-provider-v2";
import type { LanguageModel } from "ai";

/**
 * Modelo de IA de los asistentes del panel. Fijo: Ollama local con qwen3:8b.
 *
 *  - "ollama/<modelo>"       → Ollama local (ej. ollama/qwen3:8b). URL en OLLAMA_BASE_URL.
 *  - "deepseek/<modelo>"     → API directa de DeepSeek si existe DEEPSEEK_API_KEY (si no, AI Gateway).
 *  - "openrouter/<modelo>"   → API directa de OpenRouter si existe OPENROUTER_API_KEY (si no, AI Gateway).
 *  - "openai/<modelo>"       → API directa de OpenAI si existe OPENAI_API_KEY (si no, AI Gateway).
 *  - "<proveedor>/<modelo>"  → cualquier otro va al AI Gateway nativo del Vercel AI SDK.
 */
const DEFAULT_MODEL = "ollama/qwen3:8b";
const DEFAULT_OLLAMA_URL = "http://localhost:11434/api";

const PROVEEDORES_HTTP: Record<string, { url: string; envKey: string }> = {
  deepseek: { url: "https://api.deepseek.com/v1/chat/completions", envKey: "DEEPSEEK_API_KEY" },
  openrouter: { url: "https://openrouter.ai/api/v1/chat/completions", envKey: "OPENROUTER_API_KEY" },
  openai: { url: "https://api.openai.com/v1/chat/completions", envKey: "OPENAI_API_KEY" },
  groq: { url: "https://api.groq.com/openai/v1/chat/completions", envKey: "GROQ_API_KEY" },
};

/** Modelo para los asistentes del dueño (PDF, configurador, consultas). */
export function resolveOnboardingModel(): LanguageModel {
  return resolveSpec(DEFAULT_MODEL);
}

export function resolveSpec(spec: string): LanguageModel {
  if (spec.startsWith("ollama/")) {
    const ollama = createOllama({
      baseURL: process.env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_URL,
    });
    return ollama.chat(spec.slice("ollama/".length), { options: { num_ctx: 8192 } });
  }

  const barra = spec.indexOf("/");
  if (barra > 0) {
    const prefijo = spec.slice(0, barra).toLowerCase();
    const modeloId = spec.slice(barra + 1);
    const cfg = PROVEEDORES_HTTP[prefijo];
    const apiKey = cfg ? process.env[cfg.envKey]?.trim() : "";
    if (cfg && apiKey) {
      return crearModeloOpenAICompatible({ provider: prefijo, modelId: modeloId, endpoint: cfg.url, apiKey });
    }
  }

  return spec as LanguageModel;
}

type PartePrompt = {
  type: string;
  text?: string;
  data?: Uint8Array | string | URL;
  mediaType?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  output?: { type?: string; value?: unknown } | unknown;
};

/** Adaptador LanguageModelV4 ligero para endpoints compatibles con OpenAI Chat Completions (DeepSeek, OpenRouter, Groq, OpenAI). */
function crearModeloOpenAICompatible(cfg: { provider: string; modelId: string; endpoint: string; apiKey: string }): LanguageModel {
  const doGenerate = async (options: any) => {
    const messages = (options.prompt ?? []).flatMap((m: { role: string; content: string | PartePrompt[] }) => {
      if (m.role === "system") return [{ role: "system", content: m.content }];
      if (m.role === "user") {
        const partes = Array.isArray(m.content) ? m.content : [];
        const tieneArchivo = partes.some((p) => p.type === "file");
        if (!tieneArchivo) {
          return [{ role: "user", content: partes.map((p) => p.text ?? "").join("") }];
        }
        return [{
          role: "user",
          content: partes.map((p) => {
            if (p.type === "file") {
              const b64 = p.data instanceof Uint8Array ? Buffer.from(p.data).toString("base64") : String(p.data ?? "");
              const url = b64.startsWith("http") || b64.startsWith("data:") ? b64 : `data:${p.mediaType || "image/jpeg"};base64,${b64}`;
              return { type: "image_url", image_url: { url } };
            }
            return { type: "text", text: p.text ?? "" };
          }),
        }];
      }
      if (m.role === "assistant") {
        const partes = Array.isArray(m.content) ? m.content : [];
        const texto = partes.filter((p) => p.type === "text").map((p) => p.text ?? "").join("");
        const calls = partes
          .filter((p) => p.type === "tool-call")
          .map((p) => ({
            id: p.toolCallId,
            type: "function",
            function: { name: p.toolName, arguments: typeof p.input === "string" ? p.input : JSON.stringify(p.input ?? {}) },
          }));
        return [{ role: "assistant", content: texto || null, ...(calls.length ? { tool_calls: calls } : {}) }];
      }
      if (m.role === "tool") {
        const partes = Array.isArray(m.content) ? m.content : [];
        return partes
          .filter((p) => p.type === "tool-result")
          .map((p) => {
            const raw = (p.output as { value?: unknown } | undefined)?.value ?? p.output;
            return { role: "tool", tool_call_id: p.toolCallId, content: typeof raw === "string" ? raw : JSON.stringify(raw ?? {}) };
          });
      }
      return [];
    });

    const tools = Array.isArray(options.tools) && options.tools.length > 0
      ? options.tools
          .filter((t: { type: string }) => t.type === "function")
          .map((t: { name: string; description?: string; inputSchema: unknown }) => ({
            type: "function",
            function: { name: t.name, description: t.description, parameters: t.inputSchema },
          }))
      : undefined;

    const responseFormat = options.responseFormat?.type === "json"
      ? options.responseFormat.schema && cfg.provider !== "deepseek"
        ? { type: "json_schema", json_schema: { name: options.responseFormat.name || "respuesta", schema: options.responseFormat.schema } }
        : { type: "json_object" }
      : undefined;

    if (responseFormat?.type === "json_object" && options.responseFormat?.schema) {
      messages.unshift({
        role: "system",
        content: `Responde ÚNICAMENTE con un objeto JSON válido que cumpla este esquema:\n${JSON.stringify(options.responseFormat.schema)}`,
      });
    }

    const body: Record<string, unknown> = {
      model: cfg.modelId,
      messages,
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      ...(options.maxOutputTokens !== undefined ? { max_tokens: options.maxOutputTokens } : {}),
      ...(tools ? { tools } : {}),
      ...(responseFormat ? { response_format: responseFormat } : {}),
    };

    const res = await fetch(cfg.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(body),
      signal: options.abortSignal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Error HTTP ${res.status} en ${cfg.provider}/${cfg.modelId}: ${errText.slice(0, 240)}`);
    }
    const json: any = await res.json();
    const choice = json.choices?.[0];
    const msg = choice?.message ?? {};
    const content: any[] = [];
    if (typeof msg.content === "string" && msg.content.length > 0) {
      content.push({ type: "text", text: msg.content });
    }
    for (const tc of msg.tool_calls ?? []) {
      content.push({
        type: "tool-call",
        toolCallId: String(tc.id || crypto.randomUUID()),
        toolName: String(tc.function?.name || ""),
        input: typeof tc.function?.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {}),
      });
    }
    const rawReason: string | undefined = choice?.finish_reason;
    const unified =
      rawReason === "tool_calls" || (msg.tool_calls?.length ?? 0) > 0
        ? "tool-calls"
        : rawReason === "length"
          ? "length"
          : rawReason === "content_filter"
            ? "content-filter"
            : "stop";

    const inTok = Number(json.usage?.prompt_tokens ?? 0) || undefined;
    const outTok = Number(json.usage?.completion_tokens ?? 0) || undefined;
    return {
      content,
      finishReason: { unified, raw: rawReason },
      usage: {
        inputTokens: { total: inTok, noCache: inTok, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: outTok, text: outTok, reasoning: undefined },
      },
      warnings: [],
    };
  };

  return {
    specificationVersion: "v4",
    provider: cfg.provider,
    modelId: cfg.modelId,
    supportedUrls: {},
    doGenerate,
    doStream: async (options: any) => {
      const r = await doGenerate(options);
      const stream = new ReadableStream({
        start(controller) {
          for (const c of r.content) {
            if (c.type === "text") {
              const id = "txt-1";
              controller.enqueue({ type: "text-start", id });
              controller.enqueue({ type: "text-delta", id, delta: c.text });
              controller.enqueue({ type: "text-end", id });
            } else if (c.type === "tool-call") {
              controller.enqueue(c);
            }
          }
          controller.enqueue({ type: "finish", finishReason: r.finishReason, usage: r.usage });
          controller.close();
        },
      });
      return { stream };
    },
  } as LanguageModel;
}
