// Pruebas del lector de catálogos Excel/CSV (sin base de datos ni modelo). Uso: npm run prueba:importador
import ExcelJS from "exceljs";
import { MAX_FILAS, detectarTipo, filasABorrador, importarArchivo, leerNumero, mapearColumnas } from "../arm/src/services/ia/importador";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

async function main() {
  // --- números ---
  const casos: Array<[unknown, number | null]> = [
    ["Bs 1.450,50", 1450.5], ["1,450.50", 1450.5], ["12,5", 12.5], ["12.50", 12.5], ["1.450", 1450], ["1,450", 1450], ["$ 99", 99],
    ["1.234.567", 1234567], ["45 Bs.", 45], [38, 38], ["abc", null], ["", null], [-5, null], ["12abc", null], ["1e5", null], [null, null],
  ];
  for (const [entrada, esperado] of casos) ok(leerNumero(entrada) === esperado, `leerNumero(${JSON.stringify(entrada)}) = ${esperado}`);

  // --- columnas ---
  const m = mapearColumnas(["PRODUCTO", "Precio de Venta", "Existencias", "Categoría", "Marca", "Observaciones", "Código interno"]);
  ok(m.mapeo.nombre === 0 && m.mapeo.precio === 1 && m.mapeo.stock === 2 && m.mapeo.categoria === 3 && m.mapeo.marca === 4 && m.mapeo.descripcion === 5, "reconoce títulos en español, con mayúsculas y tildes");
  ok(m.sinReconocer.join() === "Código interno", "avisa de las columnas que no reconoce");
  const m2 = mapearColumnas(["Descripción", "Precio", "Cantidad"]);
  ok(m2.mapeo.nombre === 0 && m2.mapeo.descripcion === undefined, "sin columna de nombre, usa «Descripción» como nombre");

  // --- filas ---
  const tabla: unknown[][] = [
    ["Producto", "Precio", "Stock", "Categoría"],
    ["Licuadora Oster 600W", "Bs 450,00", 12, "Cocina"],
    ["Refrigerador 300L", "3.299", "5", "Línea blanca"],
    ["Plancha a vapor", "", 8, "Hogar"],
    ["Ventilador de pie", "consultar", 3, "Hogar"],
    ["licuadora oster 600w", 450, 2, "Cocina"],
    ["", "", "", ""],
    ["TV 50 pulgadas", 2999, "mucho", "TV"],
  ];
  const r = filasABorrador(tabla);
  ok(r.items.length === 6, `lee 6 productos y salta la fila vacía (leyó ${r.items.length})`);
  ok(r.items[0].precioBs === 450 && r.items[0].stock === 12 && r.items[0].avisos.length === 0, "producto completo: sin avisos");
  ok(r.items[1].precioBs === 3299, "precio «3.299» → 3299 (miles, no decimales)");
  ok(r.items[2].precioBs === null && r.items[2].avisos.includes("sin_precio"), "sin precio → vacío y marcado 'sin_precio' (nunca inventado)");
  ok(r.items[3].precioBs === null && r.items[3].avisos.includes("precio_ilegible"), "«consultar» → 'precio_ilegible'");
  ok(r.items[4].avisos.includes("duplicado"), "nombre repetido (sin importar mayúsculas) → 'duplicado'");
  ok(r.items[5].stock === null && r.items[5].avisos.includes("stock_ilegible"), "stock «mucho» → 'stock_ilegible'");

  // --- errores de archivo ---
  ok(filasABorrador([["Precio", "Stock"], [10, 2]]).errores.length > 0, "sin columna de nombre → explica qué falta");
  ok(filasABorrador([["Producto"]]).errores.length > 0, "solo títulos, sin productos → error claro");
  ok(filasABorrador([["Producto", "Precio"], ...Array.from({ length: MAX_FILAS + 50 }, (_, i) => [`P${i}`, 1])]).items.length === MAX_FILAS, `más de ${MAX_FILAS} filas → se corta en ${MAX_FILAS} y avisa`);

  // --- CSV real: punto y coma, comillas, tildes, BOM ---
  const csv = Buffer.from("﻿Nombre;Precio;Stock;Marca\n\"Cafetera, 12 tazas\";Bs 289,90;4;Philips\nSandwichera;159;10;Oster\n", "utf-8");
  ok(detectarTipo(csv, "lista.csv") === "csv", "detecta CSV");
  const rc = await importarArchivo(csv, "csv");
  ok(rc.items.length === 2 && rc.items[0].nombre === "Cafetera, 12 tazas" && rc.items[0].precioBs === 289.9 && rc.items[1].marca === "Oster", "CSV con ';', comillas y BOM → bien leído");

  // --- XLSX real (generado aquí), con fórmula ---
  const wb = new ExcelJS.Workbook();
  const hoja = wb.addWorksheet("Catálogo");
  hoja.addRow(["Producto", "Precio", "Stock", "Categoría"]);
  hoja.addRow(["Microondas 20L", 899, 6, "Cocina"]);
  hoja.addRow(["Aire acondicionado", { formula: "1500*2", result: 3000 }, 2, "Climatización"]);
  hoja.addRow(["=cmd|' /C calc'!A0", 10, 1, "x"]);
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
  ok(detectarTipo(xlsx, "catalogo.xlsx") === "xlsx", "detecta XLSX por sus bytes");
  const rx = await importarArchivo(xlsx, "xlsx");
  ok(rx.items.length === 3 && rx.items[0].precioBs === 899, "XLSX: lee productos y precios");
  ok(rx.items[1].precioBs === 3000, "XLSX: una fórmula se lee por su valor calculado (3000)");
  ok(rx.items[2].nombre.startsWith("=cmd"), "texto sospechoso se guarda como TEXTO inofensivo (nunca se ejecuta)");

  // --- archivos disfrazados ---
  ok(detectarTipo(Buffer.from("%PDF-1.4 ..."), "falso.csv") === "pdf", "un PDF con extensión .csv se detecta como PDF (por sus bytes)");
  ok(detectarTipo(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]), "virus.csv") === null, "un ejecutable disfrazado de .csv → rechazado");
  ok(detectarTipo(Buffer.from("texto"), "datos.exe") === null, "extensión no permitida → rechazada");
  ok(detectarTipo(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]), "archivo.zip") === null, "un .zip no es un Excel → rechazado");

  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch((e) => { console.error("FALLÓ", e); process.exit(1); });
