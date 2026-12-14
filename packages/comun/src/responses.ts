/** Cliente de Responses API del servidor ARM. Sin herramientas ni fallback local. */

export type ResponsesConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
};

type JsonObject = Record<string, unknown>;
const object = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** No habilitar envío de datos comerciales hasta revisar el tratamiento del proveedor. */
export function responsesConfig(env: NodeJS.ProcessEnv = process.env): ResponsesConfig | null {
  if (env.ARM_AI_ENABLED !== "1") return null;
  const apiKey = env.HOSTED_API_KEY?.trim();
  const model = env.HOSTED_MODEL?.trim();
  if (!apiKey || !model) return null;
  const timeoutMs = Number(env.HOSTED_TIMEOUT_MS || "15000");
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw new Error("Timeout del proveedor inválido");
  }
  return {
    baseUrl: env.HOSTED_BASE_URL?.trim() || "https://api.mwapi.dev",
    apiKey,
    model,
    timeoutMs,
  };
}

export function responseText(data: unknown): string {
  if (!object(data) || data.status !== "completed" || data.error || !Array.isArray(data.output)) {
    throw new Error("Respuesta incompleta del proveedor");
  }
  const parts: string[] = [];
  for (const item of data.output) {
    if (!object(item) || item.type !== "message") continue;
    if ((item.status !== undefined && item.status !== "completed") || !Array.isArray(item.content)) {
      throw new Error("Mensaje incompleto del proveedor");
    }
    for (const block of item.content) {
      if (!object(block)) throw new Error("Bloque inválido del proveedor");
      if (block.type === "refusal") throw new Error("Solicitud rechazada por el proveedor");
      if (block.type === "output_text" && typeof block.text === "string") parts.push(block.text);
    }
  }
  const text = parts.join("").trim();
  if (!text) throw new Error("Respuesta sin texto del proveedor");
  return text;
}

/** Inyección de fetch solo para pruebas. Nunca imprimir cuerpos, secretos ni errores remotos. */
export async function generateResponse(
  cfg: ResponsesConfig,
  system: string,
  prompt: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let url: URL;
  try {
    url = new URL(cfg.baseUrl);
  } catch {
    throw new Error("URL del proveedor inválida");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("URL del proveedor inválida");
  }
  if (!cfg.apiKey.trim() || !cfg.model.trim()) throw new Error("Falta configuración del proveedor");
  let response: Response;
  try {
    response = await fetcher(url.href.replace(/\/+$/, "") + "/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(cfg.timeoutMs),
      body: JSON.stringify({
        model: cfg.model,
        input: [{ role: "system", content: system }, { role: "user", content: prompt }],
        store: false,
        stream: false,
      }),
    });
  } catch {
    throw new Error("Fallo de transporte del proveedor");
  }
  if (!response.ok) throw new Error("Proveedor HTTP " + response.status);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("JSON inválido del proveedor");
  }
  return responseText(data);
}
