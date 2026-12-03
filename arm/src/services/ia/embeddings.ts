import { embedMany } from "ai";
import { createOllama } from "ollama-ai-provider-v2";

/**
 * Embeddings (vectores de texto) para buscar políticas por significado. OPCIONAL: sin NOVA_EMBED_MODEL, la búsqueda
 * usa palabras (conocimiento.ts) y todo funciona igual, solo que sin entender sinónimos.
 *
 *  - "ollama/<modelo>" → Ollama local (ej. ollama/nomic-embed-text).
 *  - otro texto        → se pasa tal cual a la AI SDK (ej. un modelo en la nube por el gateway).
 * Como el modelo se elige solo por variable de entorno, cambiarlo nunca requiere tocar código.
 * Si cambia el modelo, los vectores guardados dejan de servir: se vuelven a calcular al republicar la fuente.
 */

function modelo() {
  const spec = process.env.NOVA_EMBED_MODEL?.trim();
  if (!spec) return null;
  if (spec.startsWith("ollama/")) {
    const ollama = createOllama({ baseURL: process.env.OLLAMA_BASE_URL?.trim() || "http://localhost:11434/api" });
    return ollama.embedding(spec.slice("ollama/".length));
  }
  return spec;
}

export const embeddingsActivos = () => modelo() !== null;

/** Vectores de los textos, o null si no hay modelo o falló (nunca bloquea: se busca por palabras). */
export async function embeber(textos: string[]): Promise<number[][] | null> {
  const m = modelo();
  if (!m || textos.length === 0) return null;
  try {
    const { embeddings } = await embedMany({ model: m as never, values: textos });
    return embeddings.length === textos.length ? embeddings : null;
  } catch (e) {
    console.warn(`[embeddings] no se pudo calcular: ${(e as Error).message}`);
    return null;
  }
}

export function similitudCoseno(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let punto = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    punto += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? punto / Math.sqrt(na * nb) : 0;
}
