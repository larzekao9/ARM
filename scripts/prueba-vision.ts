// Comprueba que la lectura por visión NUNCA rompe el flujo, haya o no modelo. Uso: npm run prueba:vision
import "./_arm-local";
import { extraerConVision } from "../agente/src/mastra/vision";
import { procesarImagenDePago } from "../arm/src/models/comprobantes";
import { sembrar } from "../arm/src/models/db/seed";
import { pool } from "../arm/src/models/db";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
async function main() {
  await sembrar("demo-vision", "demo");
  delete process.env.NOVA_VISION_MODEL;
  console.log("sin NOVA_VISION_MODEL →", await extraerConVision(PNG, "image/png"), "(esperado: null)");
  process.env.NOVA_VISION_MODEL = "ollama/modelo-que-no-existe:1b";
  const r = await procesarImagenDePago({ tenantId: "demo-vision", resourceId: "x", bytes: PNG, extraer: extraerConVision });
  console.log("con un modelo inexistente, el flujo no se rompe →", r.respuesta.slice(0, 80));
}
main().finally(() => pool.end());
