import "./_arm-local";
import { RequestContext } from "@mastra/core/request-context";
import { mastra } from "../agente/src/mastra";
import { sembrar } from "../arm/src/models/db/seed";
import { pool } from "../arm/src/models/db";
import { prepararContexto } from "../agente/src/mastra/recuperacion";
const preguntas = process.argv.slice(2);
async function main() {
  const T = process.env.TENANT ?? "demo-evals";
  if (!process.env.TENANT) await sembrar("demo-evals", "demo");
  for (const q of preguntas) {
    const rc = new RequestContext(); rc.set("tenantId", T); await prepararContexto(rc, T, q);
    const r: any = await mastra.getAgent("nova").generate(q, { memory: { thread: "m"+Math.random(), resource: `${T}:m` }, requestContext: rc });
    console.log("P:", q, "\nTOOLS:", r.steps.flatMap((s:any)=>s.toolResults.map((t:any)=>t.payload.toolName)).join(","), "\nR:", r.text, "\n");
  }
  await pool.end();
}
main();
