// Resumen de uso del modelo por negocio (RF-09). Uso: npm run uso -- <tenantId> [dias]
import { pool } from "../arm/src/models/db";
import { resumenDeUso } from "../agente/src/mastra/uso";

async function main() {
  const tenant = process.argv[2];
  const dias = Number(process.argv[3] ?? 30);
  if (!tenant) {
    console.log("Uso: npm run uso -- <tenantId> [dias]");
    return;
  }
  const r = await resumenDeUso(tenant, dias);
  console.log(`Negocio ${tenant} · últimos ${dias} días`);
  console.log(`  Mensajes atendidos:        ${r.mensajes}`);
  console.log(`  Respondidos sin modelo:    ${r.atajos}  (atajos y respuestas del código)`);
  console.log(`  Con modelo:                ${r.conModelo}  (promedio ${r.msPromedio} ms)`);
  console.log(`  Tokens (entrada / salida): ${r.tokensEntrada} / ${r.tokensSalida}`);
  console.log(`  Respuestas cortadas por la guardia: ${r.cortadas}`);
  console.log(`  Fallos del modelo:         ${r.fallidos}`);
}
main().then(() => pool.end());
