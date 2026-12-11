import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Raíz del proyecto (donde están `pruebas/` y `package.json`).
 * `process.cwd()` NO sirve solo: Next.js corre desde `arm/`, y los scripts desde la raíz.
 */
let cache: string | undefined;

export function raizProyecto(): string {
  if (cache) return cache;
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    if (existsSync(path.join(dir, "package.json")) && existsSync(path.join(dir, "pruebas"))) return (cache = dir);
    const padre = path.dirname(dir);
    if (padre === dir) break;
    dir = padre;
  }
  throw new Error(`No encuentro la raíz del proyecto (carpeta con package.json y pruebas/) desde ${process.cwd()}.`);
}
