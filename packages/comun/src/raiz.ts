import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Raíz del proyecto (donde están `pruebas/` y `package.json`).
 * `process.cwd()` NO sirve solo: `mastra dev` corre desde src/mastra/public, y Next.js desde la raíz.
 * Se puede forzar con NOVA_ROOT.
 */
let cache: string | undefined;

export function raizProyecto(): string {
  if (cache) return cache;
  const forzada = process.env.NOVA_ROOT?.trim();
  if (forzada) return (cache = forzada);

  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    if (existsSync(path.join(dir, "package.json")) && existsSync(path.join(dir, "pruebas"))) return (cache = dir);
    const padre = path.dirname(dir);
    if (padre === dir) break;
    dir = padre;
  }
  throw new Error(`No encuentro la raíz del proyecto (carpeta con package.json y pruebas/) desde ${process.cwd()}. Define NOVA_ROOT.`);
}
