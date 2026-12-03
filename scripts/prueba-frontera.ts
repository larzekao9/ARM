/**
 * PRUEBA DE FRONTERA (F0 a F1.4, docs/plan-arquitectura-arm-nova.md §3.1 y §13). Sin base de datos ni modelo: solo lee el código.
 * Estructura: arm (el negocio) · agente (el agente) · packages/contrato · packages/comun · packages/chat-ui.
 * Flecha permitida: nova → contrato ← arm, y ambos → comun. Reglas:
 *  1. agente no importa NADA de arm, ni la base del ARM, y solo usa drizzle-orm para SU base (src/mastra/db y uso.ts).
 *  2. arm no importa NADA de agente.
 *  3. packages/comun solo importa el contrato y librerías.
 *  4. packages/contrato solo importa zod y archivos propios; no tiene operaciones prohibidas y tenantId no es argumento de entrada.
 *  5. packages/chat-ui solo importa comun y librerías (no las aplicaciones).
 *  6. Nova no incluye el adaptador local del ARM: su cliente es solo HTTP.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const RAIZ = resolve(__dirname, "..");
const NOVA = join(RAIZ, "agente", "src");
const ARM = join(RAIZ, "arm", "src");
const CONTRATO = join(RAIZ, "packages", "contrato", "src");
const COMUN = join(RAIZ, "packages", "comun", "src");
const CHAT_UI = join(RAIZ, "packages", "chat-ui", "src");

const todos = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? todos(p) : p.endsWith(".ts") || p.endsWith(".tsx") ? [p] : [];
  });

const rel = (p: string) => relative(RAIZ, p).split("\\").join("/");
const dentroDe = (dir: string, p: string) => p === dir || p.startsWith(dir + "/");

/** Módulos que importa un archivo (import, export from, import() y require). */
function importsDe(codigo: string): string[] {
  const sinComentarios = codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const res: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  for (let m; (m = re.exec(sinComentarios)); ) res.push(m[1]);
  return res;
}

/** Ruta absoluta a la que apunta un import (null si es una librería). Resuelve ./relativos, @/ (la app del archivo) y @nova/*. */
function destino(archivo: string, spec: string): string | null {
  if (spec === "@nova/contrato" || spec.startsWith("@nova/contrato/")) return join(CONTRATO, spec.slice("@nova/contrato".length));
  if (spec.startsWith("@nova/comun/")) return join(COMUN, spec.slice("@nova/comun".length));
  if (spec === "@nova/chat-ui") return join(CHAT_UI, "conversacion");
  if (spec.startsWith("@/")) {
    const app = dentroDe(NOVA, archivo) ? NOVA : dentroDe(ARM, archivo) ? ARM : null;
    return app ? resolve(app, spec.slice(2)) : null;
  }
  if (spec.startsWith(".")) return resolve(dirname(archivo), spec);
  return null;
}

let fallos = 0;
const falla = (msg: string) => {
  fallos++;
  console.log(`❌ ${msg}`);
};
let antes = 0;
const resumen = (ok: string) => {
  if (fallos === antes) console.log(`✅ ${ok}`);
  antes = fallos;
};

// 1) Nova no importa nada del ARM ni su base, y solo usa drizzle-orm para su propia base.
const usaSuBase = (a: string) => rel(a).startsWith("agente/src/mastra/db/") || rel(a) === "agente/src/mastra/uso.ts";
const nova = todos(NOVA);
for (const archivo of nova) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    if ((spec === "drizzle-orm" || spec.startsWith("drizzle-orm/")) && !usaSuBase(archivo)) falla(`${rel(archivo)} usa drizzle-orm fuera de la base propia de Nova ("${spec}")`);
    const d = destino(archivo, spec);
    if (d && dentroDe(ARM, d)) falla(`${rel(archivo)} importa "${spec}", que es del ARM: debe pasar por ArmClient (HTTP) o por packages/comun`);
  }
}
resumen(`${nova.length} archivos de agente no importan nada del ARM ni usan drizzle-orm fuera de su base`);

// 2) El ARM no importa nada de Nova.
const arm = todos(ARM);
for (const archivo of arm) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    const d = destino(archivo, spec);
    if (d && dentroDe(NOVA, d)) falla(`${rel(archivo)} importa "${spec}", que es de Nova: el ARM no puede depender de Nova`);
  }
}
resumen(`${arm.length} archivos de arm no importan nada de Nova`);

// 3) comun solo importa el contrato y librerías.
const comun = todos(COMUN);
for (const archivo of comun) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    const d = destino(archivo, spec);
    if (d && !dentroDe(COMUN, d) && !dentroDe(CONTRATO, d)) falla(`${rel(archivo)} importa "${spec}": packages/comun solo puede importar el contrato y su propio código`);
  }
}
resumen(`${comun.length} archivos de packages/comun solo importan el contrato y librerías`);

// 4) El contrato: solo zod; sin operaciones prohibidas (reglas 1, 2 y 8); tenantId no es argumento de entrada.
const archivosContrato = todos(CONTRATO);
for (const archivo of archivosContrato) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    if (spec !== "zod" && !(spec.startsWith("./") && !spec.includes(".."))) falla(`${rel(archivo)} importa "${spec}": el contrato solo puede importar zod`);
  }
}
const contrato = archivosContrato.map((p) => readFileSync(p, "utf8")).join("\n");
const sinComentarios = contrato.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
for (const op of ["confirmarPago", "confirmar_pago", "editarPrecio", "editar_precio", "ajustarStock", "ajustar_stock", "aplicarDescuento", "aplicar_descuento"]) {
  if (new RegExp(`\\b${op}\\b`).test(sinComentarios)) falla(`el contrato define la operación prohibida "${op}"`);
}
const entradas = [...sinComentarios.matchAll(/export const Entrada\w+Schema = z\.object\(\{([\s\S]*?)\n\}\);/g)].map((m) => m[1]);
if (entradas.length < 5) falla("no se encontraron los esquemas de entrada del contrato");
if (entradas.some((e) => /\btenantId\b|\btenant_id\b/.test(e))) falla("un esquema de entrada del contrato incluye tenantId (lo pone el servidor, regla 3)");
resumen("el contrato solo importa zod, no tiene operaciones prohibidas y tenantId no es argumento de entrada");

// 5) chat-ui solo importa comun y librerías.
const chatUi = todos(CHAT_UI);
for (const archivo of chatUi) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    const d = destino(archivo, spec);
    if (d && !dentroDe(COMUN, d) && !dentroDe(CHAT_UI, d)) falla(`${rel(archivo)} importa "${spec}": packages/chat-ui solo puede importar comun`);
  }
}
resumen(`${chatUi.length} archivos de packages/chat-ui solo importan comun y librerías`);

// 6) Nova no incluye el adaptador local del ARM: su cliente es solo HTTP.
try {
  statSync(join(NOVA, "arm-cliente", "local.ts"));
  falla("agente/src/arm-cliente/local.ts existe: Nova no debe incluir código del ARM");
} catch {
  /* bien: no existe */
}
try {
  statSync(join(ARM, "controllers", "adaptador-local.ts"));
} catch {
  falla("falta arm/src/controllers/adaptador-local.ts (la implementación del contrato del lado del ARM)");
}
resumen("Nova solo tiene el cliente HTTP; el adaptador del contrato vive en el ARM");

if (fallos) {
  console.log(`\n${fallos} fallo(s)`);
  process.exit(1);
}
console.log("\nTodo OK");
