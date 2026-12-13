/**
 * PRUEBA DE FRONTERA ARM / AGENTE (docs/plan-integracion-agente-arm.md · Fase 1).
 * Sin base de datos ni modelo:
 * 1. El ARM (`arm/src/`) nunca importa código del agente (`agente/`, `../agente`, etc.).
 * 2. `packages/contrato/` solo importa `zod` (y archivos propios dentro de `packages/contrato/`).
 * 3. `packages/contrato/dist/api-v1.schema.json` existe y contiene las 11 operaciones de v1.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { OPERACIONES_API_V1 } from "../packages/contrato/src";

const RAIZ = resolve(__dirname, "..");
const ARM = join(RAIZ, "arm", "src");
const CONTRATO = join(RAIZ, "packages", "contrato", "src");
const SCHEMA_DIST = join(RAIZ, "packages", "contrato", "dist", "api-v1.schema.json");

const todos = (dir: string): string[] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? todos(p) : p.endsWith(".ts") || p.endsWith(".tsx") ? [p] : [];
  });
};

const rel = (p: string) => relative(RAIZ, p).split("\\").join("/");

function importsDe(codigo: string): string[] {
  const limpio = codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const res: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  for (let m; (m = re.exec(limpio)); ) res.push(m[1]);
  return res;
}

let fallos = 0;

// 1) El ARM no importa nada de `agente` ni de `chat-ui`
for (const archivo of todos(ARM)) {
  const codigo = readFileSync(archivo, "utf8");
  for (const spec of importsDe(codigo)) {
    if (/(^|\/)(agente|mastra)(\/|$)|@nova\/chat-ui/i.test(spec)) {
      fallos++;
      console.log(`❌ ${rel(archivo)} importa "${spec}" (frontera ARM/agente violada)`);
    }
  }
}
if (fallos === 0) console.log("✅ frontera ARM: ningún archivo en arm/src/ importa código del agente");

// 2) `packages/contrato/src` solo importa `zod` o relativos
let fallosContrato = 0;
for (const archivo of todos(CONTRATO)) {
  const codigo = readFileSync(archivo, "utf8");
  for (const spec of importsDe(codigo)) {
    if (spec !== "zod" && !spec.startsWith(".")) {
      fallosContrato++;
      fallos++;
      console.log(`❌ ${rel(archivo)} importa "${spec}" (el contrato solo puede depender de zod)`);
    }
  }
}
if (fallosContrato === 0) console.log("✅ contrato puro: packages/contrato/src solo depende de zod");

// 3) JSON Schema generado al día con las 11 operaciones
if (!existsSync(SCHEMA_DIST)) {
  fallos++;
  console.log("❌ falta packages/contrato/dist/api-v1.schema.json (ejecutar npm run contrato:schema)");
} else {
  const json = JSON.parse(readFileSync(SCHEMA_DIST, "utf8")) as { operaciones?: Record<string, unknown> };
  const esperadas = Object.keys(OPERACIONES_API_V1).sort();
  const presentes = Object.keys(json.operaciones ?? {}).sort();
  if (JSON.stringify(esperadas) !== JSON.stringify(presentes)) {
    fallos++;
    console.log(`❌ api-v1.schema.json desactualizado: esperadas=${esperadas.join(",")} presentes=${presentes.join(",")}`);
  } else {
    console.log(`✅ JSON Schema v1 presente y sincronizado (${presentes.length} operaciones)`);
  }
}

process.exit(fallos === 0 ? 0 : 1);
