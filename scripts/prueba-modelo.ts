// Prueba rápida: ¿responde el modelo y llama herramientas? Uso: npx tsx --env-file=.env.local scripts/prueba-modelo.ts
import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { resolveModel } from "../src/mastra/model";

const sumar = createTool({
  id: "sumar",
  description: "Suma dos números exactos.",
  inputSchema: z.object({ a: z.number(), b: z.number() }),
  execute: async ({ a, b }) => ({ resultado: a + b }),
});

const agent = new Agent({
  id: "prueba",
  name: "prueba",
  instructions: "Responde en español, breve. Usa la herramienta sumar para cualquier suma.",
  model: resolveModel(),
  tools: { sumar },
});

async function main() {
  console.log("Modelo:", process.env.NOVA_MODEL);
  const t0 = Date.now();
  const res = await agent.generate("¿Cuánto es 1234 + 4321?");
  console.log("Respuesta:", res.text);
  console.log("Herramientas llamadas:", res.toolCalls?.map((c) => c.payload?.toolName ?? c));
  console.log(`Tiempo: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((e) => {
  console.error("FALLÓ:", e);
  process.exit(1);
});
