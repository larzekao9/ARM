/**
 * PRUEBA DE ACCIONES DEL SERVIDOR (5.4).
 * Recorre con el compilador de TypeScript todos los archivos `"use server"` de `arm/src/`
 * y falla si una función exportada no llama a una protección de sesión/escritura o a `exigirAdmin`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

const RAIZ = resolve(__dirname, "..");
const ARM = join(RAIZ, "arm", "src");

const EXCEPCIONES = new Set([
  "entrar",
  "salir",
  "salirSoporte",
  "registrar",
  "usarEnlace",
  "entrarAdmin",
  "cambiarClavePrimerAcceso",
  "verificarSegundoPasoAdmin",
  "salirAdmin",
  // Lecturas de servidor exportadas en módulos que también tienen acciones
  "cargarBandeja",
  "cargarDetalleConversacion",
  "obtenerMediaBandeja",
  "cargarPanelOfertas",
  "consultarEstadoAgentePanel",
]);

const PROTECCIONES = new Set([
  "personaConSesion",
  "persona",
  "sesionConfig",
  "sesionBandeja",
  "sesionOfertas",
  "sesionConPermiso",
  "puedeEscribir",
  "exigirEscritura",
  "exigirAdmin",
  "sesionAgenteEscritura",
]);

function todos(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? todos(p) : p.endsWith(".ts") || p.endsWith(".tsx") ? [p] : [];
  });
}

function esUseServer(sf: ts.SourceFile): boolean {
  for (const st of sf.statements) {
    if (ts.isExpressionStatement(st) && ts.isStringLiteral(st.expression)) {
      if (st.expression.text === "use server") return true;
    } else {
      break;
    }
  }
  return false;
}

function tieneLlamadaProteccion(node: ts.Node): boolean {
  let hallada = false;
  function visitar(n: ts.Node) {
    if (hallada) return;
    if (ts.isCallExpression(n)) {
      const expr = n.expression;
      const nombre = ts.isIdentifier(expr)
        ? expr.text
        : ts.isPropertyAccessExpression(expr)
          ? expr.name.text
          : "";
      if (PROTECCIONES.has(nombre) || nombre.endsWith("ConPermiso")) {
        hallada = true;
        return;
      }
    }
    ts.forEachChild(n, visitar);
  }
  visitar(node);
  return hallada;
}

let fallos = 0;
let revisadas = 0;

for (const archivo of todos(ARM)) {
  const codigo = readFileSync(archivo, "utf8");
  const sf = ts.createSourceFile(archivo, codigo, ts.ScriptTarget.Latest, true);
  if (!esUseServer(sf)) continue;
  const rel = relative(RAIZ, archivo).split("\\").join("/");

  for (const st of sf.statements) {
    const esExport =
      ts.canHaveModifiers(st) &&
      (ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false);
    if (!esExport) continue;

    if (ts.isFunctionDeclaration(st) && st.name) {
      const nombre = st.name.text;
      revisadas++;
      if (EXCEPCIONES.has(nombre)) continue;
      if (!tieneLlamadaProteccion(st)) {
        fallos++;
        console.log(`❌ ${rel}: acción exportada "${nombre}" no llama a ninguna protección de sesión/escritura`);
      }
    } else if (ts.isVariableStatement(st)) {
      for (const decl of st.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        if (!ts.isArrowFunction(decl.initializer) && !ts.isFunctionExpression(decl.initializer)) continue;
        const nombre = decl.name.text;
        revisadas++;
        if (EXCEPCIONES.has(nombre)) continue;
        if (!tieneLlamadaProteccion(decl.initializer)) {
          fallos++;
          console.log(`❌ ${rel}: acción exportada "${nombre}" no llama a ninguna protección de sesión/escritura`);
        }
      }
    }
  }
}

if (fallos === 0) {
  console.log(`✅ prueba:acciones: ${revisadas} acciones "use server" verificadas y protegidas`);
  process.exit(0);
}
console.log(`\n❌ ${fallos} acción(es) sin protección`);
process.exit(1);
