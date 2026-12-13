/**
 * Configura a dónde manda el ARM los eventos firmados de un negocio (el receptor del agente).
 * Uso: npx tsx --env-file=.env.local scripts/crear-destino-eventos.ts <tenantId> <url> [secreto]
 * Sin secreto, genera uno nuevo y lo imprime UNA vez (el agente debe usar el mismo en ARM_EVENTS_SECRET).
 */
import { randomBytes } from "node:crypto";
import { configurarDestino } from "../arm/src/models/eventos-salida";

async function main() {
  const [tenantId, url, secretoArg] = process.argv.slice(2).map((a) => a?.trim());
  if (!tenantId || !url) {
    console.error("Uso: tsx --env-file=.env.local scripts/crear-destino-eventos.ts <tenantId> <url> [secreto]");
    process.exit(1);
  }
  const secreto = secretoArg || randomBytes(32).toString("hex");
  await configurarDestino(tenantId, { url, secreto });
  console.log(JSON.stringify({ tenantId, url, secreto }));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
