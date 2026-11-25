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

export function resolveModel() {
  return resolveSpec(process.env.NOVA_MODEL?.trim() || DEFAULT_MODEL);
}

/** Modelo con VISIÓN para leer comprobantes (NOVA_VISION_MODEL). Sin la variable, no hay lectura automática. */
export function resolveVisionModel() {
  const spec = process.env.NOVA_VISION_MODEL?.trim();
  return spec ? resolveSpec(spec) : null;
}

function resolveSpec(spec: string) {

  if (spec.startsWith("ollama/")) {
    const ollama = createOllama({
      baseURL: process.env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_URL,
    });
    return ollama(spec.slice("ollama/".length));
  }

  // Model router de Mastra: string "proveedor/modelo".
  return spec as `${string}/${string}`;
}
