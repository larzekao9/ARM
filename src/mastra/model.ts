import { createOllama } from "ollama-ai-provider-v2";

/**
 * El modelo se elige SOLO por la variable NOVA_MODEL (nunca tocar código para cambiarlo).
 *
 *  - "ollama/<modelo>"   → Ollama local (ej. ollama/qwen3:8b). URL en OLLAMA_BASE_URL.
 *  - "<proveedor>/<modelo>" → cualquier otro se pasa al model router de Mastra
 *    (ej. deepseek/deepseek-chat, openrouter/deepseek/deepseek-chat). Cada proveedor
 *    lee su propia clave desde el entorno (DEEPSEEK_API_KEY, OPENROUTER_API_KEY...).
 */
const DEFAULT_MODEL = "ollama/qwen3:8b";
const DEFAULT_OLLAMA_URL = "http://localhost:11434/api";

/**
 * Modelo del agente. Con `nivel: "rapido"` usa NOVA_MODEL_FAST (más barato) si está definido; si no, el principal.
 * Quién decide el nivel es el código (router.ts), nunca el cliente.
 */
export function resolveModel(nivel?: "rapido" | "completo" | null) {
  const rapido = nivel === "rapido" ? process.env.NOVA_MODEL_FAST?.trim() : "";
  return resolveSpec(rapido || process.env.NOVA_MODEL?.trim() || DEFAULT_MODEL);
}

/** Nombre del modelo (para el registro de uso, sin claves). */
export function nombreDeModelo(nivel?: "rapido" | "completo" | null): string {
  const rapido = nivel === "rapido" ? process.env.NOVA_MODEL_FAST?.trim() : "";
  return rapido || process.env.NOVA_MODEL?.trim() || DEFAULT_MODEL;
}

/** Modelo con VISIÓN para leer comprobantes (NOVA_VISION_MODEL). Sin la variable, no hay lectura automática. */
export function resolveVisionModel() {
  const spec = process.env.NOVA_VISION_MODEL?.trim();
  return spec ? resolveSpec(spec) : null;
}

/** Modelo de transcripción de AUDIO (NOVA_AUDIO_MODEL), p. ej. un modelo de voz a texto en la nube. Sin la variable no se escuchan audios. */
export function resolveAudioModel(): string | null {
  return process.env.NOVA_AUDIO_MODEL?.trim() || null;
}

function resolveSpec(spec: string) {

  if (spec.startsWith("ollama/")) {
    const ollama = createOllama({
      baseURL: process.env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_URL,
    });
    const ctxEnv = Number(process.env.NOVA_OLLAMA_NUM_CTX);
    const numCtx = Number.isFinite(ctxEnv) && ctxEnv >= 2048 ? ctxEnv : 8192;
    return ollama.chat(spec.slice("ollama/".length), { options: { num_ctx: numCtx } });
  }

  // Model router de Mastra: string "proveedor/modelo".
  return spec as `${string}/${string}`;
}
