// Prueba de memoria: dos mensajes en la MISMA conversación, y uno en otra. Uso: npx tsx --env-file=.env.local scripts/prueba-memoria.ts
import { mastra } from "../src/mastra";

async function main() {
  const nova = mastra.getAgent("nova");
  const hilo = `prueba-${Date.now()}`;
  const mem = { thread: hilo, resource: "demo:cliente-prueba" };

  const a = await nova.generate("Hola, quiero 2 llaves de paso de bola de 1/2 pulgada.", { memory: mem });
  console.log("1 →", a.text, "\n");
  const b = await nova.generate("¿Cuántas llaves dije que quería y de qué medida?", { memory: mem });
  console.log("2 (mismo hilo) →", b.text, "\n");
  const c = await nova.generate("¿Cuántas llaves dije que quería?", { memory: { thread: `otro-${Date.now()}`, resource: "demo:otro-cliente" } });
  console.log("3 (otro cliente) →", c.text);
}
main().catch((e) => { console.error("FALLÓ", e); process.exit(1); });
