/**
 * PRUEBA DE FRONTERA (F0, plan-arquitectura-arm-nova.md §3.1 y §13).
 * Falla si un archivo del lado NOVA importa `db/`, `drizzle-orm` o `datos.ts` fuera del adaptador (src/arm-cliente/).
 * También vigila que el contrato no importe nada del proyecto y que no exista ninguna operación prohibida.
 * Sin base de datos ni modelo: solo lee el código.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const RAIZ = resolve(__dirname, "..");
const SRC = join(RAIZ, "src");
const MASTRA = join(SRC, "mastra");

/** Lado NOVA dentro de src/mastra (carpetas con "/" al final, archivos sin extensión). */
const NOVA = [
  "pipeline", "guardia", "recuperacion", "entrada", "atajos", "intencion", "privacidad", "router", "traza", "busqueda", "carrito",
  "vision", "model", "raiz", "uso", "index", "rubros/", "agents/", "tools/", "media/",
];
/** Excepciones: datos propios de Nova (uso_modelo; la memoria de @mastra/pg no usa db/). */
const EXCEPCIONES = new Set(["src/mastra/uso.ts"]);

const todos = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? todos(p) : p.endsWith(".ts") || p.endsWith(".tsx") ? [p] : [];
  });

const rel = (p: string) => relative(RAIZ, p).split("\\").join("/");
const esNova = (p: string) => {
  const r = relative(MASTRA, p).split("\\").join("/").replace(/\.ts$/, "");
  return NOVA.some((n) => (n.endsWith("/") ? r.startsWith(n) : r === n));
};

/** Módulos que importa un archivo (import, export from, import() y require). */
function importsDe(codigo: string): string[] {
  const sinComentarios = codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const res: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  for (let m; (m = re.exec(sinComentarios)); ) res.push(m[1]);
  return res;
}

function destino(archivo: string, spec: string): string | null {
  if (spec.startsWith("@/")) return resolve(SRC, spec.slice(2));
  if (spec.startsWith(".")) return resolve(dirname(archivo), spec);
  return null;
}

const prohibido = (archivo: string, spec: string): string | null => {
  if (spec === "drizzle-orm" || spec.startsWith("drizzle-orm/")) return "drizzle-orm";
  const d = destino(archivo, spec);
  if (!d) return null;
  if (d === join(SRC, "db") || d.startsWith(join(SRC, "db") + "/")) return "db/";
  if (d === join(MASTRA, "datos")) return "datos.ts";
  return null;
};

let fallos = 0;
const falla = (msg: string) => {
  fallos++;
  console.log(`❌ ${msg}`);
};

// 1) El lado NOVA no toca la base fuera del adaptador.
const nova = todos(MASTRA).filter(esNova).filter((p) => !EXCEPCIONES.has(rel(p)));
for (const archivo of nova) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    const q = prohibido(archivo, spec);
    if (q) falla(`${rel(archivo)} importa ${q} ("${spec}"): debe usar ArmClient (src/arm-cliente)`);
  }
}
if (!fallos) console.log(`✅ ${nova.length} archivos del lado Nova no importan db/, drizzle-orm ni datos.ts`);

// 2) El adaptador SÍ es el único lugar permitido (y existe).
const adaptador = join(SRC, "arm-cliente", "local.ts");
try {
  statSync(adaptador);
  console.log("✅ existe el adaptador src/arm-cliente/local.ts");
} catch {
  falla("falta src/arm-cliente/local.ts");
}

// 3) El contrato no importa nada del proyecto (solo zod).
let antes = fallos;
for (const archivo of todos(join(SRC, "contrato"))) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    if (spec !== "zod" && !(spec.startsWith("./") && !spec.includes(".."))) falla(`${rel(archivo)} importa "${spec}": el contrato solo puede importar zod`);
  }
}
if (fallos === antes) console.log("✅ el contrato no importa nada del proyecto");

// 4) El contrato no tiene operaciones prohibidas (reglas 1, 2 y 8) y tenantId no es argumento de entrada.
antes = fallos;
const contrato = todos(join(SRC, "contrato")).map((p) => readFileSync(p, "utf8")).join("\n");
const sinComentarios = contrato.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
for (const op of ["confirmarPago", "confirmar_pago", "editarPrecio", "editar_precio", "ajustarStock", "ajustar_stock", "aplicarDescuento", "aplicar_descuento"]) {
  if (new RegExp(`\\b${op}\\b`).test(sinComentarios)) falla(`el contrato define la operación prohibida "${op}"`);
}
const entradas = [...sinComentarios.matchAll(/export const Entrada\w+Schema = z\.object\(\{([\s\S]*?)\n\}\);/g)].map((m) => m[1]);
if (entradas.length < 5) falla("no se encontraron los esquemas de entrada del contrato");
if (entradas.some((e) => /\btenantId\b|\btenant_id\b/.test(e))) falla("un esquema de entrada del contrato incluye tenantId (lo pone el servidor, regla 3)");
if (fallos === antes) console.log("✅ el contrato no tiene operaciones prohibidas y tenantId no es argumento de entrada");

// 5) Aviso informativo (no falla): archivos Nova que aún importan módulos de dominio del ARM (no tocan la base directamente).
const DOMINIO = ["negocio", "conocimiento", "estado-pedido", "agenda", "clientes", "pagos", "comprobantes", "inventario", "entregas", "gestion", "catalogo", "importador", "importador-pdf", "almacen", "categorias", "consultas", "configuracion", "configurador"];
const avisos: string[] = [];
for (const archivo of nova) {
  for (const spec of importsDe(readFileSync(archivo, "utf8"))) {
    const d = destino(archivo, spec);
    if (d && dirname(d) === MASTRA && DOMINIO.includes(d.slice(MASTRA.length + 1))) avisos.push(`${rel(archivo)} → ${d.slice(MASTRA.length + 1)}`);
  }
}
if (avisos.length) console.log(`ℹ️  deuda para F1 (importan módulos de dominio del ARM, sin tocar la base): ${avisos.length}\n   ${avisos.join("\n   ")}`);

if (fallos) {
  console.log(`\n${fallos} fallo(s)`);
  process.exit(1);
}
console.log("\nTodo OK");
