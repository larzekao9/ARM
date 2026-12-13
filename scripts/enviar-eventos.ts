/**
 * Proceso de envío de la cola de eventos del ARM (outbox). Entrega los pendientes cada pocos segundos.
 * Uso: npm run eventos:enviar            (queda corriendo)
 *      npm run eventos:enviar -- --una-vez (una pasada y termina; útil para cron)
 */
import { enviarPendientes } from "../arm/src/models/eventos-salida";

const UNA_VEZ = process.argv.includes("--una-vez");
const CADA_MS = 3_000;

async function pasada() {
  const r = await enviarPendientes({});
  if (r.entregados + r.reintentos + r.fallidos > 0) {
    console.log(`${new Date().toISOString()} entregados=${r.entregados} reintentos=${r.reintentos} fallidos=${r.fallidos}`);
  }
}

async function main() {
  if (UNA_VEZ) {
    await pasada();
    process.exit(0);
  }
  console.log(`Enviando eventos del ARM cada ${CADA_MS / 1000} s. Ctrl+C para parar.`);
  for (;;) {
    try {
      await pasada();
    } catch (e) {
      console.error("error en la pasada:", e instanceof Error ? e.message : e);
    }
    await new Promise((r) => setTimeout(r, CADA_MS));
  }
}

main();
