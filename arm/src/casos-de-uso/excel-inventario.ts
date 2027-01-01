import { createHash } from "node:crypto";
import { and, asc, eq, getTableColumns } from "drizzle-orm";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { z } from "zod";
import { esMoneda, formatearMonto, monedaDe } from "@nova/comun/moneda";
import { leerNumero, leerPrecioBs } from "@nova/comun/numeros";
import { db, schema, transaccionApi } from "../models/db";
import {
  contarIntentosAcceso,
  existenTablasPlataforma,
  registrarIntentoAcceso,
  verificarTopeProductosTx,
} from "../models/plataforma";
import { llamarPlataformaNova, type OpcionesLlamadaNova } from "../services/plataforma-nova";
import {
  CAMPOS_RECETA,
  ajustarReceta,
  revisarReceta,
  type Celda,
  type FilaLeida,
  type Receta,
} from "./receta-lista";
import {
  categoriaParecida,
  editarProducto,
  fijarVisibleClientes,
  normNombreProducto,
  normalizarCodigoManual,
  slugCategoria,
  validarCategoriaProducto,
  validarCodigoProducto,
  validarMayoreo,
  validarNombreProducto,
  validarPrecioBs,
  type CambiosProducto,
} from "../models/catalogo";
import { ajustarStock, fijarStockMinimo } from "../models/inventario";
import { SIN_CONTROL_STOCK, hayControlDeStock, localDelNegocio } from "../models/datos";
import { alertaPrecio, alertaPrecioNuevo } from "@nova/comun/revision-montos";
import { crearProducto } from "./alta-producto";

/**
 * Inventario en Excel: el mismo formato sirve para exportar, como plantilla y para importar.
 * Importar nunca borra: los productos que no están en el archivo no se tocan, y una celda vacía no cambia el dato.
 */

export const COLUMNAS = [
  { clave: "codigo", titulo: "Código", ancho: 14, ayuda: "Opcional para nuevos (se genera solo). Letras, números, - o _. Si ya existe, se actualiza." },
  { clave: "nombre", titulo: "Nombre", ancho: 40, ayuda: "Obligatorio para productos nuevos." },
  { clave: "categoria", titulo: "Categoría", ancho: 22, ayuda: "Opcional (si falta en nuevos, entra como General)." },
  { clave: "marca", titulo: "Marca", ancho: 16, ayuda: "Opcional." },
  { clave: "descripcion", titulo: "Descripción", ancho: 45, ayuda: "Opcional." },
  { clave: "precio", titulo: "Precio (Bs)", ancho: 12, ayuda: "Obligatorio para productos nuevos. Mayor que 0." },
  { clave: "stock", titulo: "Stock", ancho: 9, ayuda: "Cuántas unidades hay HOY. Reemplaza la cantidad anterior (es un conteo)." },
  { clave: "stockMinimo", titulo: "Stock mínimo", ancho: 14, ayuda: "Avisar cuando queden esta cantidad o menos." },
  { clave: "mayoreo", titulo: "Mayoreo desde", ancho: 15, ayuda: "Unidades desde las que es venta por mayor." },
  { clave: "visible", titulo: "Mostrar a clientes", ancho: 18, ayuda: "sí o no. Con «no» queda solo en su inventario." },
] as const;

export type ClaveColumna = (typeof COLUMNAS)[number]["clave"];
export type DudaExcel = { campo: "precio"; original: string; leido: number };
export type FilaExcel = { fila: number; dudas?: DudaExcel[] } & Partial<Record<ClaveColumna, string>>;

export const MAX_FILAS = 5000;
export const MAX_COLUMNAS = 60;
export const MAX_BYTES_EXCEL = 5 * 1024 * 1024;
const FILAS_BUSQUEDA_TITULOS = 15;

const sinAcentos = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const ALIAS_TITULOS: Record<ClaveColumna, string[]> = {
  codigo: ["codigo", "cod", "cod.", "sku", "referencia", "ref", "ref.", "item"],
  nombre: ["nombre", "producto", "articulo", "detalle", "descripcion del producto"],
  categoria: ["categoria", "rubro", "familia", "linea", "grupo"],
  marca: ["marca"],
  descripcion: ["descripcion"],
  precio: ["precio (bs)", "precio", "precio venta", "precio de venta", "precio unitario", "pvp", "p. venta", "precio bs"],
  stock: ["stock", "cantidad", "existencia", "existencias", "unidades", "saldo"],
  stockMinimo: ["stock minimo", "minimo", "aviso stock"],
  mayoreo: ["mayoreo desde", "mayoreo"],
  visible: ["mostrar a clientes", "visible", "visible a clientes"],
};

const TITULOS_NO_PRECIO = new Set([
  "costo",
  "precio costo",
  "precio de costo",
  "precio compra",
  "precio de compra",
  "precio mayor",
  "precio por mayor",
  "precio mayoreo",
  "precio mayorista",
]);

/** Reconoce el campo que corresponde a un título de columna de Excel (sin tildes ni mayúsculas). */
export function reconocerTitulo(titulo: string): ClaveColumna | null {
  // «Precio ($)», «Precio (S/)»: la plantilla lleva el símbolo del negocio.
  const norm = sinAcentos(titulo).replace(/^(precio(?: de venta)?) \([^a-z]{1,4}\)$/, "$1");
  if (!norm) return null;
  if (TITULOS_NO_PRECIO.has(norm)) return null;
  for (const [clave, lista] of Object.entries(ALIAS_TITULOS) as Array<[ClaveColumna, string[]]>) {
    if (lista.includes(norm)) return clave;
  }
  return null;
}

function letraColumna(indice: number): string {
  let n = indice;
  let res = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    res = String.fromCharCode(65 + r) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res || "A";
}

function valorBrutoCelda(v: ExcelJS.CellValue): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? "sí" : "no";
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("").trim() || null;
    if ("result" in v) {
      const r = v.result;
      if (typeof r === "number") return r;
      if (typeof r === "string") return r.trim() || null;
      return r != null ? String(r).trim() || null : null;
    }
    if ("text" in v) return String(v.text ?? "").trim() || null;
    return null;
  }
  return String(v).trim() || null;
}

function textoDeCelda(v: ExcelJS.CellValue): string {
  const b = valorBrutoCelda(v);
  return b === null ? "" : String(b).trim();
}

function analizarFilaTitulos(hoja: ExcelJS.Worksheet, numFila: number, maxCol: number) {
  const candidatos = new Map<ClaveColumna, number[]>();
  const row = hoja.getRow(numFila);
  for (let c = 1; c <= maxCol; c++) {
    const txt = textoDeCelda(row.getCell(c).value);
    if (!txt) continue;
    const clave = reconocerTitulo(txt);
    if (clave) {
      candidatos.set(clave, [...(candidatos.get(clave) ?? []), c]);
    }
  }
  const mapa: Record<number, ClaveColumna> = {};
  const ambiguedades: Partial<Record<ClaveColumna, number[]>> = {};
  for (const [clave, cols] of candidatos.entries()) {
    if (cols.length === 1) {
      mapa[cols[0]] = clave;
    } else {
      ambiguedades[clave] = cols;
    }
  }
  return { mapa, ambiguedades, puntaje: candidatos.size };
}

function detectarFilaTitulos(hoja: ExcelJS.Worksheet, maxCol: number): number {
  const tope = Math.min(hoja.rowCount, FILAS_BUSQUEDA_TITULOS);
  let mejorFila = 1;
  let mejorPuntaje = -1;
  for (let r = 1; r <= tope; r++) {
    const { puntaje } = analizarFilaTitulos(hoja, r, maxCol);
    if (puntaje > mejorPuntaje) {
      mejorPuntaje = puntaje;
      mejorFila = r;
    }
  }
  return mejorFila;
}

async function abrirLibro(bytes: ArrayBuffer): Promise<{ ok: true; libro: ExcelJS.Workbook } | { ok: false; error: string }> {
  if (bytes.byteLength > MAX_BYTES_EXCEL) {
    return { ok: false, error: "El archivo pesa más de 5 MB." };
  }
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(bytes);
  } catch {
    return { ok: false, error: "No se pudo abrir el archivo. Ábralo en Excel y guárdelo como .xlsx." };
  }
  return { ok: true, libro };
}

function hojasConDatos(libro: ExcelJS.Workbook): ExcelJS.Worksheet[] {
  return libro.worksheets.filter((h) => h.rowCount > 0 && h.columnCount > 0);
}

export type ColumnaExplorada = {
  indice: number;
  letra: string;
  titulo: string;
  ejemplos: string[];
  sugerida: ClaveColumna | null;
};

export type ExploracionExcel = {
  ok: true;
  hojas: string[];
  hojaActiva: string;
  filaTitulos: number;
  columnas: ColumnaExplorada[];
  mapaSugerido: Record<number, ClaveColumna>;
  ambiguedades: Partial<Record<ClaveColumna, number[]>>;
  necesitaMapeo: boolean;
  muestra: Array<Record<number, string>>;
};

export async function explorarExcel(
  bytes: ArrayBuffer,
  opciones?: { hoja?: string; filaTitulos?: number },
): Promise<ExploracionExcel | { ok: false; error: string }> {
  const abierto = await abrirLibro(bytes);
  if (!abierto.ok) return abierto;

  const conDatos = hojasConDatos(abierto.libro);
  if (conDatos.length === 0) return { ok: false, error: "El archivo no tiene hojas con datos." };

  const hoja =
    (opciones?.hoja ? conDatos.find((h) => h.name === opciones.hoja) : undefined) ??
    conDatos.find((h) => sinAcentos(h.name) === "productos") ??
    conDatos[0];

  const maxCol = Math.min(hoja.columnCount, MAX_COLUMNAS);
  if (hoja.columnCount > MAX_COLUMNAS) {
    return { ok: false, error: `El archivo tiene demasiadas columnas (máximo ${MAX_COLUMNAS}).` };
  }

  const filaTitulos =
    opciones?.filaTitulos && opciones.filaTitulos >= 1 && opciones.filaTitulos <= Math.min(hoja.rowCount, FILAS_BUSQUEDA_TITULOS)
      ? opciones.filaTitulos
      : detectarFilaTitulos(hoja, maxCol);

  const { mapa, ambiguedades } = analizarFilaTitulos(hoja, filaTitulos, maxCol);
  const muestra: Array<Record<number, string>> = [];
  for (let r = filaTitulos + 1; r <= hoja.rowCount && muestra.length < 5; r++) {
    const filaObj: Record<number, string> = {};
    let tieneAlgo = false;
    const row = hoja.getRow(r);
    for (let c = 1; c <= maxCol; c++) {
      const txt = textoDeCelda(row.getCell(c).value);
      if (txt) {
        filaObj[c] = txt;
        tieneAlgo = true;
      }
    }
    if (tieneAlgo) muestra.push(filaObj);
  }

  const headerRow = hoja.getRow(filaTitulos);
  const columnas: ColumnaExplorada[] = [];
  for (let c = 1; c <= maxCol; c++) {
    const titulo = textoDeCelda(headerRow.getCell(c).value);
    const ejemplos = muestra.map((m) => m[c]).filter((v): v is string => Boolean(v)).slice(0, 3);
    if (!titulo && ejemplos.length === 0) continue;
    columnas.push({
      indice: c,
      letra: letraColumna(c),
      titulo: titulo || `Columna ${letraColumna(c)}`,
      ejemplos,
      sugerida: mapa[c] ?? null,
    });
  }

  const clavesAsignadas = new Set(Object.values(mapa));
  const tieneAmbiguedad = Object.keys(ambiguedades).length > 0;
  const faltaBasico = !clavesAsignadas.has("nombre") || !clavesAsignadas.has("precio");
  const necesitaMapeo = tieneAmbiguedad || faltaBasico;

  return {
    ok: true,
    hojas: conDatos.map((h) => h.name),
    hojaActiva: hoja.name,
    filaTitulos,
    columnas,
    mapaSugerido: mapa,
    ambiguedades,
    necesitaMapeo,
    muestra,
  };
}

async function productosDelNegocio(tenantId: string) {
  return db
    .select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(and(eq(schema.productos.tenantId, tenantId)))
    .orderBy(asc(schema.categorias.nombre), asc(schema.productos.nombre));
}

/** `plantilla`: solo los encabezados; si no, además los productos que se venden hoy. */
export async function generarExcel(tenantId: string, opciones: { plantilla?: boolean } = {}): Promise<Uint8Array> {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet("Productos", { views: [{ state: "frozen", ySplit: 1 }] });
  const { moneda } = await localDelNegocio(tenantId);
  const titulo = (c: (typeof COLUMNAS)[number]) => (c.clave === "precio" ? `Precio (${monedaDe(moneda).simbolo})` : c.titulo);
  hoja.columns = COLUMNAS.map((c) => ({ header: titulo(c), key: c.clave, width: c.ancho }));
  hoja.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  hoja.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B5D4B" } };
  hoja.getColumn("codigo").numFmt = "@";

  if (!opciones.plantilla) {
    for (const p of await productosDelNegocio(tenantId)) {
      if (!p.activo) continue;
      hoja.addRow({
        codigo: p.id,
        nombre: p.nombre,
        categoria: p.categoria,
        marca: p.marca,
        descripcion: p.descripcion,
        precio: p.precioBs,
        stock: hayControlDeStock(p.stock) ? p.stock : null,
        stockMinimo: p.stockMinimo,
        mayoreo: p.mayoreoDesdeUnidades,
        visible: p.visibleClientes ? "sí" : "no",
      });
    }
  }

  const ayuda = libro.addWorksheet("Instrucciones");
  ayuda.columns = [{ width: 22 }, { width: 90 }];
  ayuda.addRow(["Columna", "Qué poner"]).font = { bold: true };
  for (const c of COLUMNAS) ayuda.addRow([titulo(c), c.ayuda]);
  ayuda.addRow([]);
  ayuda.addRow(["Importante", "Escriba los productos en la hoja «Productos», uno por fila, sin cambiar los títulos. Una celda vacía no cambia ese dato."]);
  ayuda.addRow(["Ejemplo", "TAL-001 | Taladro 750W | Herramientas | Bosch | Con maletín | 450 | 8 | 2 | 10 | sí"]);

  return new Uint8Array(await libro.xlsx.writeBuffer());
}

export async function leerExcel(
  bytes: ArrayBuffer,
  opciones?: { hoja?: string; filaTitulos?: number; mapa?: Record<number, ClaveColumna> },
): Promise<{ ok: true; filas: FilaExcel[] } | { ok: false; error: string }> {
  const abierto = await abrirLibro(bytes);
  if (!abierto.ok) return abierto;

  const conDatos = hojasConDatos(abierto.libro);
  const hoja =
    (opciones?.hoja ? conDatos.find((h) => h.name === opciones.hoja) : undefined) ??
    conDatos.find((h) => sinAcentos(h.name) === "productos") ??
    conDatos[0];
  if (!hoja) return { ok: false, error: "El archivo no tiene hojas." };
  if (hoja.columnCount > MAX_COLUMNAS) {
    return { ok: false, error: `El archivo tiene demasiadas columnas (máximo ${MAX_COLUMNAS}).` };
  }

  const maxCol = Math.min(hoja.columnCount, MAX_COLUMNAS);
  const filaTitulos = opciones?.filaTitulos ?? detectarFilaTitulos(hoja, maxCol);

  const columnas = new Map<number, ClaveColumna>();
  if (opciones?.mapa) {
    for (const [k, v] of Object.entries(opciones.mapa)) {
      const col = Number(k);
      if (Number.isInteger(col) && col >= 1 && col <= maxCol) columnas.set(col, v);
    }
  } else {
    const { mapa } = analizarFilaTitulos(hoja, filaTitulos, maxCol);
    for (const [k, v] of Object.entries(mapa)) columnas.set(Number(k), v);
  }

  const claves = new Set(columnas.values());
  if (!claves.has("codigo") && !claves.has("nombre")) {
    return { ok: false, error: "No se encontraron las columnas de productos (falta «Nombre» o «Código»)." };
  }

  const filas: FilaExcel[] = [];
  for (let n = filaTitulos + 1; n <= hoja.rowCount; n++) {
    const row = hoja.getRow(n);
    const f: FilaExcel = { fila: n };
    const dudas: DudaExcel[] = [];
    let tieneDatos = false;

    for (const [col, clave] of columnas) {
      const bruto = valorBrutoCelda(row.getCell(col).value);
      if (bruto === null) continue;
      tieneDatos = true;

      if (clave === "precio") {
        const leido = leerNumero(bruto);
        if (typeof bruto === "number" && leido?.dudoso) {
          // Un número de Excel con 3 decimales (ej. 33.333) no debe interpretarse como miles:
          // guardarlo con 4 decimales hace que `leerPrecioBs` lo rechace con el aviso claro.
          f.precio = bruto.toFixed(4);
          dudas.push({ campo: "precio", original: String(bruto), leido: leido.valor });
        } else if (leido) {
          f.precio = String(leido.valor);
          if (leido.dudoso) {
            dudas.push({ campo: "precio", original: String(bruto), leido: leido.valor });
          }
        } else {
          f.precio = String(bruto).trim();
        }
      } else if (clave === "stock" || clave === "stockMinimo" || clave === "mayoreo") {
        if (typeof bruto === "number" && !Number.isInteger(bruto)) {
          f[clave] = bruto.toFixed(4);
        } else {
          const leido = leerNumero(bruto);
          f[clave] = leido ? String(leido.valor) : String(bruto).trim();
        }
      } else {
        const txt = String(bruto).trim();
        if (txt) f[clave] = txt;
      }
    }

    if (dudas.length > 0) f.dudas = dudas;
    if (tieneDatos) {
      if (filas.length >= MAX_FILAS) {
        return { ok: false, error: `El archivo tiene demasiadas filas (máximo ${MAX_FILAS}).` };
      }
      filas.push(f);
    }
  }

  if (filas.length === 0) return { ok: false, error: "El archivo no tiene productos." };
  return { ok: true, filas };
}

export type AccionImportacion = {
  fila: number;
  id: string;
  nombre: string;
  nuevo?: {
    categoria: string;
    marca: string;
    descripcion: string;
    precioBs: number;
    stock: number;
    stockMinimo: number;
    mayoreo: number;
    visible: boolean;
  };
  catalogo?: CambiosProducto;
  stock?: number;
  stockMinimo?: number;
  visible?: boolean;
  resumen: string[];
};

export type PrecioRevisar = {
  fila: number;
  producto: string;
  motivo: string;
};

export type CategoriaNuevaPlan = {
  nombre: string;
  parecida: string | null;
};

export type FilaErrorPlan = {
  fila: number;
  producto: string;
  mensaje: string;
};

/** `disponible`: se vende sin contar unidades. `cero`: agotado hasta que se cuente. */
export type SinStock = "disponible" | "cero";

export type PlanImportacion = {
  acciones: AccionImportacion[];
  errores: string[];
  filasConError: FilaErrorPlan[];
  sinCambios: number;
  preciosRevisar: PrecioRevisar[];
  categoriasNuevas: CategoriaNuevaPlan[];
  cambiaStockExistentes: boolean;
  /** Productos nuevos cuya lista no dice cuántos hay: una persona decide cómo entran. */
  nuevosSinStock: number;
  /** Filas idénticas a otra (mismo código, nombre y precio): entran una sola vez. */
  repetidasIguales: number;
  huella: string;
};

const numero = (t: string) => leerNumero(t)?.valor ?? Number.NaN;

function calcularHuella(plan: {
  acciones: AccionImportacion[];
  errores: string[];
  sinCambios: number;
  preciosRevisar: PrecioRevisar[];
  estadoActual: Array<{ id: string; precioBs: number; stock: number }>;
}): string {
  const payload = JSON.stringify({
    acciones: plan.acciones.map((a) => ({
      fila: a.fila,
      id: a.id,
      nombre: a.nombre,
      nuevo: a.nuevo ?? null,
      catalogo: a.catalogo ?? null,
      stock: a.stock ?? null,
      stockMinimo: a.stockMinimo ?? null,
      visible: a.visible ?? null,
      resumen: a.resumen,
    })),
    errores: plan.errores,
    sinCambios: plan.sinCambios,
    preciosRevisar: plan.preciosRevisar,
    estadoActual: plan.estadoActual,
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

/** Compara el archivo con lo guardado y dice qué cambiaría. No escribe nada. */
export async function planearImportacion(
  tenantId: string,
  filas: FilaExcel[],
  opciones: { categorias?: Record<string, string>; mantenerStock?: boolean; sinStock?: SinStock } = {},
): Promise<PlanImportacion> {
  const { moneda } = await localDelNegocio(tenantId);
  const escribir = (n: number) => formatearMonto(n, moneda);
  const productos = await productosDelNegocio(tenantId);
  const actualesPorCodigo = new Map(productos.map((p) => [p.id.toUpperCase(), p]));
  const categoriasExistentes = [...new Set(productos.map((p) => p.categoria))];
  const slugsExistentes = new Set(categoriasExistentes.map((c) => slugCategoria(c)));
  const preciosPorCatSlug = new Map<string, number[]>();
  for (const p of productos) {
    if (!p.activo) continue;
    const sc = slugCategoria(p.categoria);
    preciosPorCatSlug.set(sc, [...(preciosPorCatSlug.get(sc) ?? []), p.precioBs]);
  }

  const vistosCodigo = new Set<string>();
  const primeraConCodigo = new Map<string, FilaExcel>();
  const vistosSinCodigo = new Set<string>();
  const mapaCats = opciones.categorias ?? {};
  const catsNuevasMap = new Map<string, CategoriaNuevaPlan>();
  const estadoActual: Array<{ id: string; precioBs: number; stock: number }> = [];

  const plan: Omit<PlanImportacion, "huella"> = {
    acciones: [],
    errores: [],
    filasConError: [],
    sinCambios: 0,
    preciosRevisar: [],
    categoriasNuevas: [],
    cambiaStockExistentes: false,
    nuevosSinStock: 0,
    repetidasIguales: 0,
  };

  const registrarError = (fila: number, producto: string, mensaje: string) => {
    plan.errores.push(`Fila ${fila}${producto ? ` (${producto})` : ""}: ${mensaje}`);
    plan.filasConError.push({ fila, producto: producto || `Fila ${fila}`, mensaje });
  };

  for (const f of filas) {
    const fallos: string[] = [];
    const etiqueta = f.nombre?.trim() || f.codigo?.trim() || "";
    const tieneCodigo = Boolean(f.codigo?.trim());

    let p: (typeof productos)[number] | undefined;
    let codigoFinal = "";

    if (tieneCodigo) {
      const codNorm = normalizarCodigoManual(f.codigo!);
      const codigo = validarCodigoProducto(codNorm);
      if (!codigo.ok) {
        registrarError(f.fila, f.codigo!.trim(), codigo.error);
        continue;
      }
      if (vistosCodigo.has(codigo.valor)) {
        const otra = primeraConCodigo.get(codigo.valor);
        if (otra && otra.precio === f.precio && normNombreProducto(otra.nombre ?? "") === normNombreProducto(f.nombre ?? "")) {
          plan.repetidasIguales++;
          continue;
        }
        registrarError(f.fila, f.nombre?.trim() || codigo.valor, `el código ${codigo.valor} está repetido en el archivo: ya lo usa «${otra?.nombre ?? codigo.valor}» en la fila ${otra?.fila ?? "anterior"}.`);
        continue;
      }
      vistosCodigo.add(codigo.valor);
      primeraConCodigo.set(codigo.valor, f);
      codigoFinal = codigo.valor;
      p = actualesPorCodigo.get(codigo.valor);
    } else {
      // Sin código: buscar por nombre y marca (sin tildes ni mayúsculas)
      const nomRaw = f.nombre?.trim() ?? "";
      if (!nomRaw) {
        registrarError(f.fila, "", "Falta el nombre del producto.");
        continue;
      }
      const normNom = normNombreProducto(nomRaw);
      const marcaRaw = f.marca?.trim();
      const normMar = marcaRaw ? normNombreProducto(marcaRaw) : null;

      const coincidencias = productos.filter((prod) => {
        if (normNombreProducto(prod.nombre) !== normNom) return false;
        if (normMar !== null) return normNombreProducto(prod.marca || "Genérico") === normMar;
        return true;
      });

      if (coincidencias.length > 1) {
        registrarError(f.fila, nomRaw, `Hay ${coincidencias.length} productos con ese nombre: escriba el código.`);
        continue;
      }

      if (coincidencias.length === 1) {
        p = coincidencias[0];
        codigoFinal = p.id;
        if (vistosCodigo.has(p.id.toUpperCase())) {
          registrarError(f.fila, nomRaw, `El producto «${p.nombre}» (${p.id}) aparece repetido en el archivo.`);
          continue;
        }
        vistosCodigo.add(p.id.toUpperCase());
      } else {
        const claveSinCod = `${normNom}|${normMar ?? ""}`;
        if (vistosSinCodigo.has(claveSinCod)) {
          registrarError(f.fila, nomRaw, `El producto «${nomRaw}» está repetido en el archivo.`);
          continue;
        }
        vistosSinCodigo.add(claveSinCod);
      }
    }

    const entero = (t: string | undefined, nombreCampo: string, min: number) => {
      if (t === undefined) return undefined;
      const n = numero(t);
      if (Number.isInteger(n) && n >= min && n <= 1_000_000) return n;
      fallos.push(`${nombreCampo} debe ser un número entero desde ${min}.`);
      return undefined;
    };
    const validado = <T,>(r: { ok: true; valor: T } | { ok: false; error: string } | undefined): T | undefined => {
      if (!r) return undefined;
      if (r.ok) return r.valor;
      fallos.push(r.error);
      return undefined;
    };

    const nombre = validado(f.nombre !== undefined ? validarNombreProducto(f.nombre) : undefined);
    const catEntrada = f.categoria !== undefined ? (mapaCats[f.categoria] ?? f.categoria) : undefined;
    const categoria = validado(catEntrada !== undefined ? validarCategoriaProducto(catEntrada) : undefined);

    const dudaPrecio = f.dudas?.find((d) => d.campo === "precio");
    const precio = validado(
      f.precio !== undefined
        ? (() => {
            const pr = leerPrecioBs(f.precio);
            if (!pr.ok) {
              if (dudaPrecio) {
                const origComa = dudaPrecio.original.replace(".", ",");
                const num = Number(dudaPrecio.original);
                const conDos = Number.isFinite(num) ? num.toFixed(2).replace(".", ",") : origComa;
                const miles = dudaPrecio.original.replace(/[.,]/g, "");
                return {
                  ok: false as const,
                  error: `El precio ${origComa} tiene 3 decimales. Déjelo con 2 (${conDos}) o, si quiso escribir miles, escriba ${miles}.`,
                };
              }
              return pr;
            }
            return validarPrecioBs(pr.valor);
          })()
        : undefined,
    );

    const stock = entero(f.stock, "Stock", 0);
    const stockMinimo = entero(f.stockMinimo, "Stock mínimo", 0);
    const mayoreo = validado(f.mayoreo !== undefined ? validarMayoreo(numero(f.mayoreo), 10) : undefined);

    let visible: boolean | undefined;
    if (f.visible !== undefined) {
      const v = sinAcentos(f.visible);
      if (v === "si") visible = true;
      else if (v === "no") visible = false;
      else fallos.push("«Mostrar a clientes» debe ser sí o no.");
    }

    if (!p) {
      if (f.nombre === undefined) fallos.push("Falta el nombre (producto nuevo).");
      if (f.precio === undefined) fallos.push("Falta el precio (producto nuevo).");
    }

    if (fallos.length) {
      registrarError(f.fila, etiqueta || codigoFinal, fallos.join(" "));
      continue;
    }

    const catEfectiva = categoria ?? (!p ? "General" : undefined);
    if (catEfectiva) {
      const slug = slugCategoria(catEfectiva);
      if (!slugsExistentes.has(slug) && !catsNuevasMap.has(slug)) {
        catsNuevasMap.set(slug, {
          nombre: catEfectiva,
          parecida: categoriaParecida(catEfectiva, categoriasExistentes),
        });
      }
    }

    if (dudaPrecio && precio !== undefined) {
      plan.preciosRevisar.push({
        fila: f.fila,
        producto: nombre ?? p?.nombre ?? etiqueta,
        motivo: `«${dudaPrecio.original}» se leyó como ${escribir(precio)}.`,
      });
    }

    if (!p) {
      const catFinal = catEfectiva ?? "General";
      const similares = preciosPorCatSlug.get(slugCategoria(catFinal)) ?? [];
      const alerta = alertaPrecioNuevo({ precioBs: precio!, similares }, moneda);
      if (alerta) {
        plan.preciosRevisar.push({
          fila: f.fila,
          producto: nombre!,
          motivo: alerta,
        });
      }

      if (stock === undefined) plan.nuevosSinStock++;
      const stockNuevo = stock ?? (opciones.sinStock === "disponible" ? SIN_CONTROL_STOCK : 0);
      plan.acciones.push({
        fila: f.fila,
        id: codigoFinal,
        nombre: nombre!,
        nuevo: {
          categoria: catFinal,
          marca: f.marca ?? "",
          descripcion: f.descripcion ?? "",
          precioBs: precio!,
          stock: stockNuevo,
          stockMinimo: stockMinimo ?? 0,
          mayoreo: mayoreo ?? 10,
          visible: visible ?? true,
        },
        resumen: [`Producto nuevo: ${escribir(precio!)}, ${hayControlDeStock(stockNuevo) ? `${stockNuevo} unidades` : "disponible, sin contar unidades"}${codigoFinal ? "" : " (código automático)"}`],
      });
      continue;
    }

    if (precio !== undefined && precio !== p.precioBs) {
      const alerta = alertaPrecio({ antesBs: p.precioBs, despuesBs: precio }, moneda);
      if (alerta) {
        plan.preciosRevisar.push({
          fila: f.fila,
          producto: p.nombre,
          motivo: alerta,
        });
      }
    }

    estadoActual.push({ id: p.id, precioBs: p.precioBs, stock: p.stock });

    const a: AccionImportacion = { fila: f.fila, id: p.id, nombre: p.nombre, resumen: [] };
    const cambios: CambiosProducto = {};
    if (nombre !== undefined && nombre !== p.nombre) (cambios.nombre = nombre), a.resumen.push(`Nombre → ${nombre}`);
    if (categoria !== undefined && slugCategoria(categoria) !== slugCategoria(p.categoria)) {
      (cambios.categoria = categoria), a.resumen.push(`Categoría ${p.categoria} → ${categoria}`);
    }
    if (f.marca !== undefined && f.marca !== p.marca) (cambios.marca = f.marca), a.resumen.push(`Marca → ${f.marca}`);
    if (f.descripcion !== undefined && f.descripcion !== p.descripcion.trim()) {
      (cambios.descripcion = f.descripcion), a.resumen.push("Descripción");
    }
    if (precio !== undefined && precio !== p.precioBs) {
      (cambios.precioBs = precio), a.resumen.push(`Precio ${escribir(p.precioBs)} → ${escribir(precio)}`);
    }
    if (mayoreo !== undefined && mayoreo !== p.mayoreoDesdeUnidades) {
      (cambios.mayoreoDesdeUnidades = mayoreo), a.resumen.push(`Mayoreo ${p.mayoreoDesdeUnidades} → ${mayoreo}`);
    }
    if (Object.keys(cambios).length) a.catalogo = cambios;

    if (stock !== undefined && hayControlDeStock(p.stock) && stock !== p.stock) {
      plan.cambiaStockExistentes = true;
      if (!opciones.mantenerStock) {
        a.stock = stock;
        a.resumen.push(`Stock ${p.stock} → ${stock}`);
      }
    }
    if (stockMinimo !== undefined && stockMinimo !== p.stockMinimo) {
      (a.stockMinimo = stockMinimo), a.resumen.push(`Stock mínimo ${p.stockMinimo} → ${stockMinimo}`);
    }
    if (visible !== undefined && visible !== p.visibleClientes) {
      (a.visible = visible), a.resumen.push(visible ? "Se mostrará a clientes" : "Se ocultará a clientes");
    }

    if (a.resumen.length) plan.acciones.push(a);
    else plan.sinCambios++;
  }

  plan.categoriasNuevas = [...catsNuevasMap.values()];
  return { ...plan, huella: calcularHuella({ ...plan, estadoActual }) };
}

export type OpcionesAplicarImportacion = {
  sinStock?: SinStock;
  omitirConError?: boolean;
  mantenerStock?: boolean;
  categorias?: Record<string, string>;
  huella?: string;
  preciosRevisados?: boolean;
};

export type ResultadoAplicarImportacion = {
  creados: number;
  actualizados: number;
  errores: string[];
  cambioDetectado?: boolean;
};

class RollbackImportacion extends Error {
  constructor(public readonly errores: string[]) {
    super(errores[0] ?? "Error al aplicar importación");
  }
}

/**
 * Aplica el archivo de forma atómica (todo o nada).
 * Sin `opciones` mantiene el comportamiento estricto: con un solo error no se escribe nada.
 */
export async function aplicarImportacion(
  tenantId: string,
  filas: FilaExcel[],
  usuario: string,
  opciones?: OpcionesAplicarImportacion,
): Promise<ResultadoAplicarImportacion> {
  const plan = await planearImportacion(tenantId, filas, {
    categorias: opciones?.categorias,
    mantenerStock: opciones?.mantenerStock,
    sinStock: opciones?.sinStock,
  });

  if (opciones?.huella && plan.huella !== opciones.huella) {
    return {
      creados: 0,
      actualizados: 0,
      errores: ["Los datos del catálogo cambiaron desde que revisó el archivo. Revise nuevamente antes de aplicar."],
      cambioDetectado: true,
    };
  }

  if (opciones && plan.preciosRevisar.length > 0 && !opciones.preciosRevisados) {
    return {
      creados: 0,
      actualizados: 0,
      errores: ["Marque que revisó los precios con alerta antes de aplicar."],
    };
  }

  if (plan.errores.length > 0 && !opciones?.omitirConError) {
    return { creados: 0, actualizados: 0, errores: plan.errores };
  }

  // Ordenar por código para evitar bloqueos cruzados entre transacciones concurrentes.
  const accionesOrdenadas = [...plan.acciones].sort((a, b) => (a.id || a.nombre).localeCompare(b.id || b.nombre, "es"));
  const totalNuevos = accionesOrdenadas.filter((a) => Boolean(a.nuevo)).length;
  const conPlataforma = await existenTablasPlataforma();

  try {
    return await transaccionApi(async (tx) => {
      if (conPlataforma && totalNuevos > 0) {
        const tope = await verificarTopeProductosTx(tx, tenantId, totalNuevos);
        if (!tope.ok) throw new RollbackImportacion([tope.error]);
      }
      let creados = 0;
      let actualizados = 0;
      for (const a of accionesOrdenadas) {
        const falla = (m: string) => {
          throw new RollbackImportacion([`Fila ${a.fila}${a.id ? ` (${a.id})` : ""}: ${m}`]);
        };
        if (a.nuevo) {
          const n = a.nuevo;
          const r = await crearProducto(
            tenantId,
            {
              id: a.id || undefined,
              nombre: a.nombre,
              categoria: n.categoria,
              marca: n.marca,
              descripcion: n.descripcion,
              precioBs: n.precioBs,
              stock: n.stock,
              stockMinimo: n.stockMinimo,
              mayoreoDesdeUnidades: n.mayoreo,
              visibleClientes: n.visible,
            },
            usuario,
          );
          if (!r.ok) falla(r.error);
          creados++;
          continue;
        }
        if (a.catalogo) {
          const r = await editarProducto(tenantId, a.id, a.catalogo, usuario);
          if (!r.ok) falla(r.error);
        }
        if (a.stock !== undefined) {
          const r = await ajustarStock(tenantId, a.id, "ajuste", a.stock, usuario, "Importado desde Excel");
          if (!r.ok) falla(r.mensaje);
        }
        if (a.stockMinimo !== undefined) await fijarStockMinimo(tenantId, a.id, a.stockMinimo, usuario);
        if (a.visible !== undefined) await fijarVisibleClientes(tenantId, a.id, a.visible, usuario);
        actualizados++;
      }
      return { creados, actualizados, errores: [] };
    });
  } catch (err) {
    if (err instanceof RollbackImportacion) {
      return { creados: 0, actualizados: 0, errores: err.errores };
    }
    throw err;
  }
}


// ---------- Importador universal con CSV y receta asistida por IA (Fase 6) ----------

/** Extrae todas las celdas de una hoja Excel; en celdas combinadas solo la principal lleva valor. */
export function matrizDeHoja(hoja: ExcelJS.Worksheet): Celda[][] {
  const filas: Celda[][] = [];
  const maxR = Math.min(hoja.rowCount, MAX_FILAS + 50);
  const maxC = Math.min(hoja.columnCount || MAX_COLUMNAS, MAX_COLUMNAS);
  for (let r = 1; r <= maxR; r++) {
    const row = hoja.getRow(r);
    const salida: Celda[] = [];
    let tieneAlgo = false;
    for (let c = 1; c <= maxC; c++) {
      const cell = row.getCell(c);
      if (cell.isMerged && cell.master !== cell) {
        salida.push(null);
        continue;
      }
      const val = valorBrutoCelda(cell.value);
      if (val !== null) tieneAlgo = true;
      salida.push(val);
    }
    // Las filas vacías se conservan: así la posición es el número de fila que la persona ve en Excel.
    while (salida.length > 0 && salida[salida.length - 1] === null) salida.pop();
    filas.push(tieneAlgo ? salida : []);
  }
  while (filas.length > 0 && filas[filas.length - 1].length === 0) filas.pop();
  return filas;
}

function leerCsv(buffer: Buffer, saltarVacias: boolean): string[][] {
  let texto = new TextDecoder("utf-8").decode(buffer);
  if (texto.includes("\uFFFD")) texto = new TextDecoder("windows-1252").decode(buffer);
  return Papa.parse<string[]>(texto, {
    header: false,
    skipEmptyLines: saltarVacias,
    delimitersToGuess: [",", ";", "\t", "|"],
  }).data;
}

/** Todo el importador trabaja con un libro de Excel: un `.csv` se convierte a uno de una sola hoja. */
export async function aLibroXlsx(bytes: ArrayBuffer, nombreArchivo: string): Promise<ArrayBuffer> {
  if (!nombreArchivo.toLowerCase().endsWith(".csv")) return bytes;
  const wb = new ExcelJS.Workbook();
  const hoja = wb.addWorksheet("Lista");
  for (const fila of leerCsv(Buffer.from(bytes), false)) hoja.addRow(fila.map((c) => String(c ?? "").trim() || null));
  return (await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer;
}

/** Lee un archivo `.xlsx` o `.csv` (UTF-8 con respaldo Windows-1252) como matriz de celdas. */
export async function leerMatrizArchivo(buffer: Buffer, nombreArchivo: string): Promise<Celda[][]> {
  const lower = nombreArchivo.toLowerCase();
  if (lower.endsWith(".xls")) {
    throw new Error("Ábralo en Excel y guárdelo como .xlsx.");
  }
  if (lower.endsWith(".csv")) {
    return leerCsv(buffer, true).slice(0, MAX_FILAS + 50).map((fila) =>
      fila.slice(0, MAX_COLUMNAS).map((c) => {
        const t = String(c ?? "").trim();
        return t === "" ? null : t;
      }),
    );
  }
  const wb = new ExcelJS.Workbook();
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  await wb.xlsx.load(ab);
  const hoja = wb.worksheets[0];
  if (!hoja) return [];
  return matrizDeHoja(hoja);
}

export function filaLeidaAFilaExcel(f: FilaLeida): FilaExcel {
  return {
    fila: f.fila,
    ...(f.codigo ? { codigo: f.codigo } : {}),
    ...(f.nombre ? { nombre: f.nombre } : {}),
    ...(f.categoria ? { categoria: f.categoria } : {}),
    ...(f.marca ? { marca: f.marca } : {}),
    ...(f.descripcion ? { descripcion: f.descripcion } : {}),
    ...(f.precio ? { precio: f.precio } : {}),
    ...(f.stock ? { stock: f.stock } : {}),
    ...(f.stockMinimo ? { stockMinimo: f.stockMinimo } : {}),
    ...(f.mayoreo ? { mayoreo: f.mayoreo } : {}),
    ...(f.visible ? { visible: f.visible } : {}),
    ...(f.dudas ? { dudas: f.dudas } : {}),
  };
}

const schemaRecetaSnake = z.object({
  titulo_desde: z.number().int().min(0),
  titulo_hasta: z.number().int().min(0),
  primera_fila: z.number().int().min(1),
  columnas: z.array(
    z.object({
      indice: z.number().int().min(1),
      campo: z.enum(CAMPOS_RECETA),
      variante: z.string().nullable().optional(),
    }),
  ),
  filas_de_categoria: z.boolean(),
  moneda: z.string().transform((m) => (m === "BOB" || esMoneda(m) ? m : "desconocida")),
});

/** Pide a Nova la receta de columnas (máx 20/día, 40 filas, 30 cols, 60 letras/celda, plazo 60 s). */
export async function solicitarRecetaNova(
  tenantId: string,
  matriz: Celda[][],
  opciones: OpcionesLlamadaNova = {},
): Promise<{ ok: true; receta: Receta } | { ok: false; error: string; receta?: Receta }> {
  const clave = `receta_ia:${tenantId}`;
  const usados = await contarIntentosAcceso(clave, 24 * 3_600_000);
  if (usados >= 20) {
    return { ok: false, error: "No pudimos reconocer su lista. Díganos qué hay en cada columna." };
  }
  await registrarIntentoAcceso(clave);

  // La IA ve 40 filas con datos; `reales` devuelve cada una a su lugar en la hoja.
  const reales = matriz.flatMap((f, i) => (f.some((c) => c !== null && String(c).trim() !== "") ? [i + 1] : [])).slice(0, 40);
  const fila = (n: number) => (n < 1 ? 0 : (reales[n - 1] ?? matriz.length + 1));
  const muestra = reales
    .map((n) => matriz[n - 1])
    .map((f) => f.slice(0, 30).map((c) => (c === null ? null : typeof c === "number" ? c : String(c).slice(0, 60))));

  const res = await llamarPlataformaNova<unknown>(
    tenantId,
    "/receta",
    { filas: muestra },
    { timeoutMs: 60_000, ...opciones },
  );
  if (!res.ok) {
    return { ok: false, error: "No pudimos reconocer su lista. Díganos qué hay en cada columna." };
  }
  const parsed = schemaRecetaSnake.safeParse(res.datos);
  if (!parsed.success) {
    return { ok: false, error: "No pudimos reconocer su lista. Díganos qué hay en cada columna." };
  }
  const receta: Receta = ajustarReceta({
    tituloDesde: fila(parsed.data.titulo_desde),
    tituloHasta: fila(parsed.data.titulo_hasta),
    primeraFila: fila(parsed.data.primera_fila),
    columnas: parsed.data.columnas.map((c) => ({
      indice: c.indice,
      campo: c.campo,
      variante: c.variante ?? null,
    })),
    filasDeCategoria: parsed.data.filas_de_categoria,
    moneda: parsed.data.moneda,
  }, matriz);
  const motivo = revisarReceta(receta, matriz);
  if (motivo) {
    // Una duda que la persona puede resolver (dos precios, por ejemplo) conserva lo entendido.
    const sirve = !/^Una columna|dónde empiezan/.test(motivo);
    return { ok: false, error: motivo, ...(sirve ? { receta } : {}) };
  }
  return { ok: true, receta };
}
