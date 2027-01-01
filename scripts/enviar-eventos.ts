/**
 * Proceso de envío de la cola de eventos del ARM (outbox). Entrega los pendientes cada pocos segundos.
 * Uso: npm run eventos:enviar            (queda corriendo)
 *      npm run eventos:enviar -- --una-vez (una pasada y termina; útil para cron)
 */
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { enviarPendientes } from "../arm/src/models/eventos-salida";
import { liberarReservasDeTodos } from "../arm/src/models/pedidos";
import { revisarVencimientos } from "../arm/src/models/plataforma";
import { sincronizarNegocios } from "../arm/src/casos-de-uso/sincronizar-agente";

const UNA_VEZ = process.argv.includes("--una-vez");
const CADA_MS = 3_000;
const CADA_RESERVAS_MS = 60_000;
const CADA_VENCIMIENTOS_MS = 60 * 60 * 1000;
const CADA_RESPALDO_MS = 24 * 60 * 60 * 1000;
const REINTENTO_RESPALDO_MS = 60 * 60 * 1000;

let respaldoEnCurso = false;
let ultimoIntentoRespaldo = 0;

function edadUltimoRespaldoMs(dir: string): number {
  try {
    const dirs = readdirSync(dir)
      .filter((n) => /^auto-\d{8}-\d{6}$/.test(n))
      .sort()
      .reverse();
    if (dirs.length === 0) return Infinity;
    const st = statSync(resolve(dir, dirs[0]));
    return Date.now() - st.mtimeMs;
  } catch {
    return Infinity;
  }
}

function lanzarRespaldoSiHaceFalta() {
  if (process.env.RESPALDO_AUTOMATICO === "0") return;
  if (respaldoEnCurso) return;
  const ahora = Date.now();
  if (ahora - ultimoIntentoRespaldo < REINTENTO_RESPALDO_MS) return;

  const dir = process.env.RESPALDO_DIR?.trim() || resolve(process.cwd(), "local/backups");
  if (edadUltimoRespaldoMs(dir) < CADA_RESPALDO_MS) return;

  respaldoEnCurso = true;
  ultimoIntentoRespaldo = ahora;
  const hijo = spawn("bash", [resolve(process.cwd(), "scripts/respaldar.sh")], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  hijo.stderr.on("data", (d) => {
    stderr += String(d);
  });
  hijo.on("close", (code) => {
    respaldoEnCurso = false;
    if (code !== 0) {
      console.error(`${new Date().toISOString()} error en respaldo automático (código ${code}): ${stderr.trim()}`);
    }
  });
  hijo.on("error", (err) => {
    respaldoEnCurso = false;
    console.error(`${new Date().toISOString()} no se pudo lanzar respaldo automático:`, err.message);
  });
}

function registrarLatidoTrabajos() {
  try {
    const dir = process.env.RESPALDO_DIR?.trim() || resolve(process.cwd(), "local/backups");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, ".trabajos-ok"), `${new Date().toISOString()}\n`);
  } catch {
    // No detener el ciclo por un fallo de disco en el archivo de latido
  }
}

async function pasada() {
  const r = await enviarPendientes({});
  if (r.entregados + r.reintentos + r.fallidos > 0) {
    console.log(`${new Date().toISOString()} entregados=${r.entregados} reintentos=${r.reintentos} fallidos=${r.fallidos}`);
  }
}

async function revisarReservas() {
  const n = await liberarReservasDeTodos();
  if (n > 0) {
    console.log(`${new Date().toISOString()} reservas_liberadas=${n}`);
  }
}

async function main() {
  if (UNA_VEZ) {
    try {
      await pasada();
    } catch (e) {
      console.error("error en la pasada de avisos:", e instanceof Error ? e.message : e);
    }
    try {
      const s = await sincronizarNegocios();
      if (s.enviados + s.errores > 0) {
        console.log(`${new Date().toISOString()} sync_enviados=${s.enviados} sync_errores=${s.errores}`);
      }
    } catch (e) {
      console.error("error al sincronizar negocios:", e instanceof Error ? e.message : e);
    }
    try {
      await revisarReservas();
    } catch (e) {
      console.error("error al liberar reservas:", e instanceof Error ? e.message : e);
    }
    process.exit(0);
  }
  console.log(`Enviando eventos del ARM cada ${CADA_MS / 1000} s. Ctrl+C para parar.`);
  let ultimaReserva = 0;
  let ultimoVencimiento = 0;
  for (;;) {
    try {
      await pasada();
      registrarLatidoTrabajos();
    } catch (e) {
      console.error("error en la pasada:", e instanceof Error ? e.message : e);
    }
    try {
      const s = await sincronizarNegocios();
      if (s.enviados + s.errores > 0) {
        console.log(`${new Date().toISOString()} sync_enviados=${s.enviados} sync_errores=${s.errores}`);
      }
    } catch (e) {
      console.error("error al sincronizar negocios:", e instanceof Error ? e.message : e);
    }
    const ahora = Date.now();
    if (ahora - ultimaReserva >= CADA_RESERVAS_MS) {
      ultimaReserva = ahora;
      try {
        await revisarReservas();
      } catch (e) {
        console.error("error al liberar reservas:", e instanceof Error ? e.message : e);
      }
      lanzarRespaldoSiHaceFalta();
    }
    if (ahora - ultimoVencimiento >= CADA_VENCIMIENTOS_MS) {
      ultimoVencimiento = ahora;
      try {
        const susp = await revisarVencimientos();
        if (susp.length > 0) {
          console.log(`${new Date().toISOString()} suspendidos_vencimiento=${susp.join(",")}`);
        }
      } catch (e) {
        console.error("error al revisar vencimientos:", e instanceof Error ? e.message : e);
      }
    }
    await new Promise((r) => setTimeout(r, CADA_MS));
  }
}

main();
