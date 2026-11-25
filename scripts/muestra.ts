import { RequestContext } from "@mastra/core/request-context";
import { mastra } from "../src/mastra";
import { sembrar } from "../src/db/seed";
import { pool } from "../src/db";
const preguntas = process.argv.slice(2);
async function main() {
  await sembrar("demo-evals", "demo");
  for (const q of preguntas) {
    const rc = new RequestContext(); rc.set("tenantId", "demo-evals");
    const r: any = await mastra.getAgent("nova").generate(q, { memory: { thread: "m"+Math.random(), resource: "demo-evals:m" }, requestContext: rc });
    console.log("P:", q, "\nTOOLS:", r.steps.flatMap((s:any)=>s.toolResults.map((t:any)=>t.payload.toolName)).join(","), "\nR:", r.text, "\n");
  }
  await pool.end();
}
main();
