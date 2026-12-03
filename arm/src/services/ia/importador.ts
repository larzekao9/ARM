import ExcelJS from "exceljs";
import Papa from "papaparse";
import { limpiarTexto } from "../../models/configuracion";

/**
 * Lectura de catálogos desde Excel y CSV. Se hace por CÓDIGO (sin IA): es lo más confiable.
 * Todo lo que sale de aquí es un BORRADOR: el dueño lo revisa antes de publicarlo. Un precio ilegible queda
 * vacío y marcado, nunca inventado. El contenido del archivo es DATO: se limpia y se acota, jamás se obedece.
 */

export const MAX_FILAS = 2000;
export const MAX_BYTES_ARCHIVO = 8 * 1024 * 1024;

export type ItemBorrador = {
  nombre: string;
  categoria: string;
  marca: string;
  descripcion: string;
  precioBs: number | null;
  stock: number | null;
  mayoreoDesdeUnidades: number | null;
  avisos: string[];
};

const norm = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

type Campo = "nombre" | "precio" | "stock" | "categoria" | "marca" | "descripcion" | "mayoreo";

/** Nombres de columna que se reconocen, en orden de preferencia. */
const SINONIMOS: Record<Campo, string[]> = {
  nombre: ["nombre", "producto", "articulo", "item", "titulo", "name", "nombre del producto", "nombre producto"],
  precio: ["precio", "precio bs", "precio de venta", "precio venta", "pvp", "price", "valor", "precio unitario", "bs"],
  stock: ["stock", "existencia", "existencias", "cantidad", "inventario", "unidades", "disponible", "qty"],
  categoria: ["categoria", "rubro", "linea", "familia", "tipo", "category", "seccion"],
  marca: ["marca", "brand", "fabricante"],
  descripcion: ["descripcion", "detalle", "detalles", "caracteristicas", "observaciones", "description", "especificaciones"],
  mayoreo: ["mayoreo", "mayoreo desde", "cantidad mayoreo", "min mayoreo", "minimo mayoreo", "mayorista desde"],
};

export type Mapeo = Partial<Record<Campo, number>>;

export function mapearColumnas(encabezados: string[]): { mapeo: Mapeo; sinReconocer: string[] } {
  const hs = encabezados.map(norm);
  const mapeo: Mapeo = {};
  const usadas = new Set<number>();
  for (const campo of Object.keys(SINONIMOS) as Campo[]) {
    for (const sin of SINONIMOS[campo]) {
      const i = hs.findIndex((h, idx) => h === sin && !usadas.has(idx));
      if (i >= 0) { mapeo[campo] = i; usadas.add(i); break; }
    }
  }
  // Sin columna de nombre, pero con "descripción": en muchas hojas ahí va el nombre del producto.
  if (mapeo.nombre === undefined && mapeo.descripcion !== undefined) {
    mapeo.nombre = mapeo.descripcion;
    delete mapeo.descripcion;
  }
  const sinReconocer = encabezados.filter((_, i) => !usadas.has(i) && !(mapeo.nombre === i)).filter((h) => String(h ?? "").trim() !== "");
  return { mapeo, sinReconocer };
}

/** "Bs 1.450,50" → 1450.5 · "1,450.50" → 1450.5 · "12,5" → 12.5 · "1.450" → 1450 · "abc" → null */
export function leerNumero(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  let s = String(v ?? "").toLowerCase().replace(/bs\.?|\$|usd|\s/g, "");
  if (!s || !/^\d[\d.,]*$/.test(s)) return null;
  const punto = s.lastIndexOf(".");
  const coma = s.lastIndexOf(",");
  if (punto >= 0 && coma >= 0) {
    // El último separador es el decimal.
    const dec = Math.max(punto, coma);
    s = s.slice(0, dec).replace(/[.,]/g, "") + "." + s.slice(dec + 1);
  } else if (coma >= 0 || punto >= 0) {
    const sep = coma >= 0 ? coma : punto;
    const resto = s.slice(sep + 1);
    const repetido = (s.match(/[.,]/g) ?? []).length > 1;
    // "1.450" o "1,450" (3 dígitos) o varios separadores → miles; "12,5" o "12.50" → decimal.
    s = repetido || resto.length === 3 ? s.replace(/[.,]/g, "") : s.slice(0, sep) + "." + resto;
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n < 10_000_000 ? Math.round(n * 100) / 100 : null;
}

export type ResultadoImportacion = {
  items: ItemBorrador[];
  mapeo: Mapeo;
  sinReconocer: string[];
  filasLeidas: number;
  errores: string[];
};

export function filasABorrador(tabla: unknown[][]): ResultadoImportacion {
  const errores: string[] = [];
  if (tabla.length < 2) return { items: [], mapeo: {}, sinReconocer: [], filasLeidas: 0, errores: ["El archivo no tiene filas de datos (solo debe traer una fila de títulos y los productos debajo)."] };

  const encabezados = (tabla[0] as unknown[]).map((h) => String(h ?? ""));
  const { mapeo, sinReconocer } = mapearColumnas(encabezados);
  if (mapeo.nombre === undefined) return { items: [], mapeo, sinReconocer, filasLeidas: 0, errores: ["No encontré la columna del nombre del producto. Use un título como «Nombre» o «Producto»."] };

  const items: ItemBorrador[] = [];
  const vistos = new Map<string, number>();
  const cuerpo = tabla.slice(1, MAX_FILAS + 1);
  if (tabla.length - 1 > MAX_FILAS) errores.push(`Solo se leyeron las primeras ${MAX_FILAS} filas.`);

  for (const fila of cuerpo) {
    const celda = (campo: Campo) => (mapeo[campo] === undefined ? undefined : (fila as unknown[])[mapeo[campo]!]);
    const nombre = limpiarTexto(celda("nombre"), 120);
    if (!nombre) continue; // fila vacía
    const avisos: string[] = [];

    const precioCrudo = celda("precio");
    let precioBs = precioCrudo === undefined ? null : leerNumero(precioCrudo);
    if (precioBs === null) avisos.push(precioCrudo === undefined || String(precioCrudo ?? "").trim() === "" ? "sin_precio" : "precio_ilegible");
    else if (precioBs === 0) { avisos.push("precio_cero"); }

    const stockCrudo = celda("stock");
    let stock: number | null = null;
    if (stockCrudo !== undefined && String(stockCrudo ?? "").trim() !== "") {
      const n = leerNumero(stockCrudo);
      if (n === null || !Number.isInteger(n)) avisos.push("stock_ilegible");
      else stock = n;
    }

    const mayCrudo = celda("mayoreo");
    const mayoreo = mayCrudo === undefined || String(mayCrudo ?? "").trim() === "" ? null : leerNumero(mayCrudo);

    const clave = norm(nombre);
    if (vistos.has(clave)) avisos.push("duplicado");
    vistos.set(clave, (vistos.get(clave) ?? 0) + 1);

    items.push({
      nombre,
      categoria: limpiarTexto(celda("categoria"), 60) || "general",
      marca: limpiarTexto(celda("marca"), 60),
      descripcion: limpiarTexto(celda("descripcion"), 400),
      precioBs,
      stock,
      mayoreoDesdeUnidades: mayoreo !== null && Number.isInteger(mayoreo) && mayoreo > 0 ? mayoreo : null,
      avisos,
    });
  }
  if (items.length === 0) errores.push("No encontré productos con nombre en el archivo.");
  return { items, mapeo, sinReconocer, filasLeidas: cuerpo.length, errores };
}

// ---------- lectura de archivos ----------

export type TipoArchivo = "csv" | "xlsx" | "pdf";

/** El tipo se decide por los primeros bytes (no por lo que diga la extensión). */
export function detectarTipo(bytes: Buffer, nombre: string): TipoArchivo | null {
  if (bytes.length > 4 && bytes.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return /\.xlsx$/i.test(nombre) ? "xlsx" : null;
  if (/\.(csv|txt)$/i.test(nombre)) {
    // Un CSV es texto: sin bytes nulos.
    return bytes.subarray(0, 2048).includes(0) ? null : "csv";
  }
  return null;
}

export function leerCsv(bytes: Buffer): unknown[][] {
  let texto = bytes.toString("utf-8").replace(/^﻿/, "");
  const r = Papa.parse<string[]>(texto, { skipEmptyLines: "greedy", delimitersToGuess: [",", ";", "\t", "|"] });
  return r.data as unknown[][];
}

export async function leerXlsx(bytes: Buffer): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const hoja = wb.worksheets[0];
  if (!hoja) return [];
  const filas: unknown[][] = [];
  hoja.eachRow({ includeEmpty: false }, (row) => {
    const valores = (row.values as unknown[]).slice(1).map((v) => {
      if (v && typeof v === "object") {
        const o = v as { result?: unknown; text?: unknown; richText?: Array<{ text: string }> };
        if (o.richText) return o.richText.map((t) => t.text).join("");
        if (o.result !== undefined) return o.result; // fórmulas: se toma el valor calculado
        if (o.text !== undefined) return o.text;
        return "";
      }
      return v;
    });
    filas.push(valores);
  });
  return filas;
}

export async function importarArchivo(bytes: Buffer, tipo: "csv" | "xlsx"): Promise<ResultadoImportacion> {
  const tabla = tipo === "csv" ? leerCsv(bytes) : await leerXlsx(bytes);
  return filasABorrador(tabla);
}
