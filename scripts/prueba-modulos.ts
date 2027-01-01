/**
 * PRUEBA DE MÓDULOS DEL ARM (docs/plan-modulos-arm.md §3.1 y Fase 0).
 * Sin base de datos ni modelo: inspecciona las importaciones y escrituras en `arm/src/`.
 *
 * Grafo permitido (nunca al revés, nunca ciclos):
 *   ventas ──► pedidos ──► inventario ──► catalogo
 *                 │
 *                 └──► pagos, clientes (apoyo)
 *
 * Progresión por fases: al inicio (F0) las reglas de escritor único y vistas solo informan la deuda actual;
 * conforme cierra cada fase se cambia su bandera en `ESTRICTA` a `true`.
 *   npm run prueba:modulos              → modo normal (según fase activa)
 *   npm run prueba:modulos -- --estricto → exige todas las reglas (vista previa de F5)
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const RAIZ = resolve(__dirname, "..");
const ARM = join(RAIZ, "arm", "src");
const MODELS = join(ARM, "models");
const APP = join(ARM, "app");
const VIEWS = join(ARM, "views");

const FORZAR_ESTRICTO = process.argv.includes("--estricto");

/** Banderas que se activan fase a fase al cerrar cada módulo del plan. */
const ESTRICTA = {
  dependencias: true,       // F0: dirección de flechas y cero ciclos entre módulos
  puertaUnica: true,        // F0: desde fuera de un módulo solo se importa su index.ts
  escritorCatalogo: true,   // F1: solo models/catalogo/ escribe catálogo (salvo stock en inventario)
  escritorInventario: true, // F2: solo models/inventario/ escribe stock y movimientos
  escritorOfertas: true,    // Ofertas: solo models/ofertas/ escribe ofertas y sus enlaces
  escritorPlataforma: true, // Plataforma: solo models/plataforma/ escribe tablas de plataforma
  escritorPedidos: true,    // F3: solo models/pedidos/ escribe tablas de pedidos
  escritorVentas: true,     // F4: solo models/ventas/ escribe ventas y venta_items
  vistasSinBd: true,        // F5: app/ y views/ no consultan la BD directamente
};

const MODULOS = ["catalogo", "inventario", "ofertas", "pedidos", "ventas", "plataforma"] as const;
type Modulo = (typeof MODULOS)[number];

/** Qué módulos puede importar cada módulo (sección 3.1). */
const PROHIBIDOS: Record<Modulo, Modulo[]> = {
  catalogo: ["inventario", "ofertas", "pedidos", "ventas"],
  inventario: ["ofertas", "pedidos", "ventas", "plataforma"],
  ofertas: ["inventario", "pedidos", "ventas", "plataforma"],
  pedidos: ["ventas", "plataforma"],
  ventas: ["plataforma"],
  plataforma: ["catalogo", "inventario", "ofertas", "pedidos", "ventas"],
};

const todos = (dir: string): string[] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? todos(p) : p.endsWith(".ts") || p.endsWith(".tsx") ? [p] : [];
  });
};

const rel = (p: string) => relative(RAIZ, p).split("\\").join("/");
const dentroDe = (dir: string, p: string) => p === dir || p.startsWith(dir + "/");

function limpiarComentarios(codigo: string): string {
  return codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function importsDe(codigo: string): string[] {
  const limpio = limpiarComentarios(codigo);
  const res: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  for (let m; (m = re.exec(limpio)); ) res.push(m[1]);
  return res;
}

function resolverImport(archivo: string, spec: string): string | null {
  let base: string | null = null;
  if (spec.startsWith("@/")) base = resolve(ARM, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(archivo), spec);
  else return null;

  for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return base;
}

function moduloDe(archivo: string): Modulo | null {
  for (const m of MODULOS) {
    if (dentroDe(join(MODELS, m), archivo)) return m;
  }
  return null;
}

/** Detecta escrituras Drizzle (`insert(schema.X)`, `update(schema.X)`, `delete(schema.X)`). */
function escribeTabla(codigo: string, tablas: string[]): string[] {
  const limpio = limpiarComentarios(codigo);
  const halladas = new Set<string>();
  for (const t of tablas) {
    const re = new RegExp(`\\.(?:insert|update|delete)\\(\\s*(?:schema\\.)?${t}\\b`);
    if (re.test(limpio)) halladas.add(t);
  }
  return [...halladas];
}

/** Detecta si un archivo actualiza `stock` o `stockMinimo` dentro de `.update(schema.productos).set(...)`. */
function escribeStockEnProductos(codigo: string): boolean {
  const limpio = limpiarComentarios(codigo);
  for (const m of limpio.matchAll(/\.update\(\s*(?:schema\.)?productos\s*\)\s*\.set\(\s*([\s\S]*?)\)\s*\.where\(/g)) {
    if (/\bstock\s*:|\bstockMinimo\s*:|\bcambios\b/.test(m[1])) return true;
  }
  return false;
}

let fallos = 0;
let avisos = 0;

function reportar(reglaEstricta: boolean, fase: string, mensaje: string) {
  if (reglaEstricta || FORZAR_ESTRICTO) {
    fallos++;
    console.log(`❌ ${mensaje}`);
  } else {
    avisos++;
    console.log(`ℹ️  [aviso · estricta en ${fase}] ${mensaje}`);
  }
}

const archivosArm = todos(ARM);
const archivosModels = todos(MODELS).filter((f) => rel(f) !== "arm/src/models/db/seed.ts");

// 1) Dirección de dependencias entre módulos y puerta única (index.ts)
let fallosDeps = 0;
let fallosPuerta = 0;
for (const archivo of archivosArm) {
  const origenMod = moduloDe(archivo);
  const codigo = readFileSync(archivo, "utf8");
  for (const spec of importsDe(codigo)) {
    const dest = resolverImport(archivo, spec);
    if (!dest) continue;
    const destMod = moduloDe(dest);
    if (!destMod) continue;

    // 1a) Flechas prohibidas entre módulos
    if (origenMod && origenMod !== destMod && PROHIBIDOS[origenMod].includes(destMod)) {
      fallosDeps++;
      reportar(
        ESTRICTA.dependencias,
        "F0",
        `${rel(archivo)} (${origenMod}) importa "${spec}" (${destMod}): dirección prohibida por §3.1`,
      );
    }

    // 1b) Puerta única: desde fuera del módulo solo se importa index.ts
    if (origenMod !== destMod && rel(dest) !== `arm/src/models/${destMod}/index.ts`) {
      fallosPuerta++;
      reportar(
        ESTRICTA.puertaUnica,
        "F0",
        `${rel(archivo)} salta la puerta única de "${destMod}" al importar "${spec}" (usar models/${destMod})`,
      );
    }
  }
}
if (fallosDeps === 0) console.log("✅ dependencias entre módulos: sin flechas invertidas ni ciclos");
if (fallosPuerta === 0) console.log("✅ puerta única: ningún archivo salta index.ts de un módulo");

// 2) Un solo escritor de catálogo (F1)
const TABLAS_CATALOGO = ["productos", "categorias", "variantes", "imagenesProducto", "catalogoBorrador", "documentos"];
let hallazgosCat = 0;
for (const archivo of archivosArm.filter((f) => rel(f) !== "arm/src/models/db/seed.ts")) {
  if (moduloDe(archivo) === "catalogo") continue;
  const codigo = readFileSync(archivo, "utf8");
  const escritas = escribeTabla(codigo, TABLAS_CATALOGO).filter((t) => {
    // Hasta F2, actualizar solo stock en productos se reporta en la regla de inventario.
    if (t === "productos" && escribeStockEnProductos(codigo) && !/\.insert\(\s*(?:schema\.)?productos\b/.test(limpiarComentarios(codigo))) {
      return false;
    }
    return true;
  });
  if (escritas.length > 0) {
    hallazgosCat++;
    reportar(
      ESTRICTA.escritorCatalogo,
      "F1",
      `${rel(archivo)} escribe tablas de catálogo (${escritas.join(", ")}) fuera de models/catalogo/`,
    );
  }
}
if (hallazgosCat === 0) console.log("✅ escritor de catálogo: solo models/catalogo/ escribe catálogo");

// 3) Un solo escritor de inventario / stock (F2)
let hallazgosInv = 0;
for (const archivo of archivosModels) {
  if (moduloDe(archivo) === "inventario") continue;
  const codigo = readFileSync(archivo, "utf8");
  const movs = escribeTabla(codigo, ["movimientosStock"]);
  const tocaStock = escribeStockEnProductos(codigo);
  if (movs.length > 0 || tocaStock) {
    hallazgosInv++;
    const detalle = [...movs, ...(tocaStock ? ["productos.stock"] : [])].join(", ");
    reportar(
      ESTRICTA.escritorInventario,
      "F2",
      `${rel(archivo)} escribe stock (${detalle}) fuera de models/inventario/`,
    );
  }
}
if (hallazgosInv === 0) console.log("✅ escritor de inventario: solo models/inventario/ escribe stock y movimientos");

// 4) Un solo escritor de pedidos (F3)
const TABLAS_PEDIDOS = [
  "pedidos",
  "pedidoItems",
  "contadoresPedido",
  "cotizacionesEnvio",
  "cotizacionesCarrito",
  "cotizacionLineas",
  "envios",
  "envioLineas",
  "devoluciones",
  "devolucionLineas",
  "reembolsos",
];
let hallazgosPed = 0;
for (const archivo of archivosModels) {
  if (moduloDe(archivo) === "pedidos") continue;
  const codigo = readFileSync(archivo, "utf8");
  const escritas = escribeTabla(codigo, TABLAS_PEDIDOS);
  if (escritas.length > 0) {
    hallazgosPed++;
    reportar(
      ESTRICTA.escritorPedidos,
      "F3",
      `${rel(archivo)} escribe tablas de pedidos (${escritas.join(", ")}) fuera de models/pedidos/`,
    );
  }
}
if (hallazgosPed === 0) console.log("✅ escritor de pedidos: solo models/pedidos/ escribe pedidos");

// 5) Un solo escritor de ventas (F4)
let hallazgosVen = 0;
for (const archivo of archivosModels) {
  if (moduloDe(archivo) === "ventas") continue;
  const codigo = readFileSync(archivo, "utf8");
  const escritas = escribeTabla(codigo, ["ventas", "ventaItems"]);
  if (escritas.length > 0) {
    hallazgosVen++;
    reportar(
      ESTRICTA.escritorVentas,
      "F4",
      `${rel(archivo)} escribe tablas de ventas (${escritas.join(", ")}) fuera de models/ventas/`,
    );
  }
}
if (hallazgosVen === 0) console.log("✅ escritor de ventas: solo models/ventas/ escribe ventas");

// 5b) Un solo escritor de ofertas
const TABLAS_OFERTAS = ["ofertas", "ofertaProductos", "ofertaCategorias"];
let hallazgosOfe = 0;
for (const archivo of archivosModels) {
  if (moduloDe(archivo) === "ofertas") continue;
  const codigo = readFileSync(archivo, "utf8");
  const escritas = escribeTabla(codigo, TABLAS_OFERTAS);
  if (escritas.length > 0) {
    hallazgosOfe++;
    reportar(
      ESTRICTA.escritorOfertas,
      "Ofertas",
      `${rel(archivo)} escribe tablas de ofertas (${escritas.join(", ")}) fuera de models/ofertas/`,
    );
  }
}
if (hallazgosOfe === 0) console.log("✅ escritor de ofertas: solo models/ofertas/ escribe ofertas");

// 5c) Un solo escritor de plataforma
const TABLAS_PLATAFORMA = [
  "planes",
  "suscripciones",
  "agenteConfig",
  "cuentasAdmin",
  "cobrosPlataforma",
  "accesosSoporte",
  "enlacesUnUso",
  "auditoriaPlataforma",
  "intentosAcceso",
];
let hallazgosPlt = 0;
for (const archivo of archivosModels) {
  if (moduloDe(archivo) === "plataforma") continue;
  const codigo = readFileSync(archivo, "utf8");
  const escritas = escribeTabla(codigo, TABLAS_PLATAFORMA);
  if (escritas.length > 0) {
    hallazgosPlt++;
    reportar(
      ESTRICTA.escritorPlataforma,
      "Plataforma",
      `${rel(archivo)} escribe tablas de plataforma (${escritas.join(", ")}) fuera de models/plataforma/`,
    );
  }
}
if (hallazgosPlt === 0) console.log("✅ escritor de plataforma: solo models/plataforma/ escribe tablas de plataforma");

// 6) Páginas y vistas no consultan la base directamente (F5)
let hallazgosVistas = 0;
for (const archivo of [...todos(APP), ...todos(VIEWS)]) {
  const codigo = readFileSync(archivo, "utf8");
  const tocaDb = importsDe(codigo).some((spec) => {
    if (spec === "drizzle-orm" || spec.startsWith("drizzle-orm/")) return true;
    const dest = resolverImport(archivo, spec);
    return !!dest && dentroDe(join(MODELS, "db"), dest);
  });
  if (tocaDb) {
    hallazgosVistas++;
    reportar(
      ESTRICTA.vistasSinBd,
      "F5",
      `${rel(archivo)} consulta la base directamente (debe pasar por controllers/)`,
    );
  }
}
if (hallazgosVistas === 0) console.log("✅ presentación sin BD: app/ y views/ pasan por controllers/");

console.log(
  `\nResumen prueba:modulos → ${fallos} fallo(s), ${avisos} aviso(s) pendientes de fases futuras${FORZAR_ESTRICTO ? " (modo --estricto)" : ""}`,
);
if (fallos > 0) process.exit(1);
console.log("Todo OK");
