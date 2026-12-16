import assert from "node:assert/strict";
import { generateResponse, responseText, responsesConfig, type ResponsesConfig } from "../packages/comun/src/responses";

const cfg: ResponsesConfig = {
  baseUrl: "https://router.example.test",
  apiKey: "test-only",
  model: "model-test",
  timeoutMs: 1500,
};
const completed = (text: string) => ({
  status: "completed",
  output: [
    { type: "reasoning", summary: [] },
    { type: "message", status: "completed", content: [{ type: "output_text", text }] },
  ],
});
async function main() {
  assert.equal(
  responsesConfig({ NODE_ENV: "test" }),
  null
);

assert.equal(
  responsesConfig({
    NODE_ENV: "test",
    ARM_AI_ENABLED: "0",
    HOSTED_API_KEY: "key",
    HOSTED_MODEL: "m",
  }),
  null
);

assert.equal(
  responsesConfig({
    NODE_ENV: "test",
    ARM_AI_ENABLED: "1",
    HOSTED_MODEL: "m",
  }),
  null
);

assert.equal(
  responsesConfig({
    NODE_ENV: "test",
    ARM_AI_ENABLED: "1",
    HOSTED_API_KEY: "key",
    HOSTED_MODEL: "m",
  })?.model,
  "m"
);
  let calls = 0;
  const mocked: typeof fetch = async (input, init) => {
    calls++;
    assert.equal(input, "https://router.example.test/responses");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-only");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "model-test");
    assert.equal(body.store, false);
    assert.equal(body.stream, false);
    assert.equal(body.tools, undefined);
    assert.deepEqual(body.input, [{ role: "system", content: "Solo lectura" }, { role: "user", content: "Prueba" }]);
    return Response.json(completed("NOVA_OK"));
  };
  assert.equal(await generateResponse(cfg, "Solo lectura", "Prueba", mocked), "NOVA_OK");
  assert.equal(calls, 1);
  for (const status of [401, 404, 429, 503]) {
    await assert.rejects(
      generateResponse(cfg, "s", "p", async () => new Response("test-only private data", { status })),
      { message: "Proveedor HTTP " + status },
    );
  }
  await assert.rejects(generateResponse(cfg, "s", "p", async () => { throw new Error("test-only"); }),
    { message: "Fallo de transporte del proveedor" });
  for (const baseUrl of ["http://router.test", "https://a:b@router.test", "https://a.test?q=x"]) {
    await assert.rejects(generateResponse({ ...cfg, baseUrl }, "s", "p", mocked), /URL del proveedor inválida/);
  }
  assert.equal(calls, 1);
  assert.throws(() => responseText({ status: "incomplete", output: [] }));
  assert.throws(() => responseText(completed(" ")));
  assert.throws(() => responseText({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }));
  console.log("OK: contrato Responses ARM, configuración opt-in y errores seguros (sin red ni BD).");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
