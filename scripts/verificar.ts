// Verificación completa antes de dar un cambio por bueno (RF-10). Uso:
//   npm run verificar            → tipos + pruebas sin modelo + evals con el modelo real
//   npm run verificar:rapido     → solo tipos y pruebas sin modelo (no necesita Ollama ni claves)
// Sale con código 1 si algo falla: sirve de «gate» en un hook o en CI.
import { spawnSync } from "node:child_process";

const rapido = process.argv.includes("--rapido");
const intentos = Math.max(1, Number(process.env.EVAL_INTENTOS ?? 1));

type Paso = { nombre: string; cmd: string; args: string[]; env?: Record<string, string> };
const pasos: Paso[] = [
  { nombre: "Tipos (TypeScript)", cmd: "npx", args: ["tsc", "--noEmit"] },
  { nombre: "Pruebas sin modelo", cmd: "npm", args: ["run", "-s", "pruebas"] },
  ...(rapido ? [] : [{ nombre: `Evals con el modelo real (${intentos} intento${intentos > 1 ? "s" : ""} por caso)`, cmd: "npm", args: ["run", "-s", "evals"], env: { EVAL_INTENTOS: String(intentos) } }]),
];

const resultados: Array<{ nombre: string; ok: boolean; seg: number }> = [];
for (const p of pasos) {
  console.log(`\n━━ ${p.nombre} ━━`);
  const t0 = Date.now();
  const r = spawnSync(p.cmd, p.args, { stdio: "inherit", env: { ...process.env, ...p.env } });
  resultados.push({ nombre: p.nombre, ok: r.status === 0, seg: Math.round((Date.now() - t0) / 1000) });
  if (r.status !== 0) break; // si falla uno, no tiene sentido gastar modelo en el siguiente
}

console.log("\n━━ Resumen ━━");
for (const r of resultados) console.log(`${r.ok ? "✅" : "❌"} ${r.nombre} (${r.seg}s)`);
const omitidos = pasos.length - resultados.length;
if (omitidos > 0) console.log(`⏭  ${omitidos} paso(s) sin correr por el fallo anterior`);
if (rapido) console.log("ℹ️  Modo rápido: no se corrieron las evals con el modelo (npm run verificar las incluye).");
const todoOk = resultados.every((r) => r.ok) && omitidos === 0;
console.log(todoOk ? "\nTODO OK: el cambio puede seguir." : "\nHAY FALLOS: no dar el cambio por bueno.");
process.exit(todoOk ? 0 : 1);
