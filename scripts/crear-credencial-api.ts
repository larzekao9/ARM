/**
 * Emite una credencial de servicio para la API HTTP v1 del ARM (`/api/arm/v1/*`).
 * Uso: npx tsx --env-file=.env.local scripts/crear-credencial-api.ts <tenantId> [nombre]
 */
import { crearCredencialApi } from "../arm/src/models/api-arm";

async function main() {
  const tenantId = process.argv[2]?.trim();
  const nombre = process.argv[3]?.trim() || "Agente WhatsApp";
  if (!tenantId) {
    console.error("Uso: tsx --env-file=.env.local scripts/crear-credencial-api.ts <tenantId> [nombre]");
    process.exit(1);
  }
  const cred = await crearCredencialApi(tenantId, { nombre });
  console.log(JSON.stringify({ id: cred.id, tenantId: cred.tenantId, prefijo: cred.prefijo, clave: cred.clave }));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
