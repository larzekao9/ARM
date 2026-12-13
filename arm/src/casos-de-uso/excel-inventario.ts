import { and, asc, eq, getTableColumns } from "drizzle-orm";
import ExcelJS from "exceljs";
import { db, schema } from "../models/db";
import {
  editarProducto,
  fijarVisibleClientes,
  validarCategoriaProducto,
  validarCodigoProducto,
  validarMayoreo,
  validarNombreProducto,
  validarPrecioBs,
  type CambiosProducto,
} from "../models/catalogo";
import { ajustarStock, fijarStockMinimo } from "../models/inventario";
import { hayControlDeStock } from "../models/datos";
import { crearProducto } from "./alta-producto";

/**
 * Inventario en Excel: el mismo formato sirve para exportar, como plantilla y para importar.
 * Importar nunca borra: los productos que no están en el archivo no se tocan, y una celda vacía no cambia el dato.
 */

export const COLUMNAS = [
  { clave: "codigo", titulo: "Código", ancho: 14, ayuda: "Obligatorio. Letras, números, - o _. Identifica el producto: si ya existe, se actualiza." },
  { clave: "nombre", titulo: "Nombre", ancho: 40, ayuda: "Obligatorio para productos nuevos." },
  { clave: "categoria", titulo: "Categoría", ancho: 22, ayuda: "Obligatoria para productos nuevos." },
  { clave: "marca", titulo: "Marca", ancho: 16, ayuda: "Opcional." },
  { clave: "descripcion", titulo: "Descripción", ancho: 45, ayuda: "Opcional." },
  { clave: "precio", titulo: "Precio (Bs)", ancho: 12, ayuda: "Obligatorio para productos nuevos. Mayor que 0." },
  { clave: "stock", titulo: "Stock", ancho: 9, ayuda: "Cuántas unidades hay HOY. Reemplaza la cantidad anterior (es un conteo)." },
  { clave: "stockMinimo", titulo: "Stock mínimo", ancho: 14, ayuda: "Avisar cuando queden esta cantidad o menos." },
  { clave: "mayoreo", titulo: "Mayoreo desde", ancho: 15, ayuda: "Unidades desde las que es venta por mayor." },
  { clave: "visible", titulo: "Mostrar a clientes", ancho: 18, ayuda: "sí o no. Con «no» queda solo en su inventario." },
] as const;

type Clave = (typeof COLUMNAS)[number]["clave"];
export type FilaExcel = { fila: number } & Partial<Record<Clave, string>>;
export const MAX_FILAS = 2000;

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
  hoja.columns = COLUMNAS.map((c) => ({ header: c.titulo, key: c.clave, width: c.ancho }));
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
  for (const c of COLUMNAS) ayuda.addRow([c.titulo, c.ayuda]);
  ayuda.addRow([]);
  ayuda.addRow(["Importante", "Escriba los productos en la hoja «Productos», uno por fila, sin cambiar los títulos. Una celda vacía no cambia ese dato."]);
  ayuda.addRow(["Ejemplo", "TAL-001 | Taladro 750W | Herramientas | Bosch | Con maletín | 450 | 8 | 2 | 10 | sí"]);

  return new Uint8Array(await libro.xlsx.writeBuffer());
}

const sinAcentos = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

function textoDeCelda(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("").trim();
    if ("result" in v) return String(v.result ?? "").trim();
    if ("text" in v) return String(v.text ?? "").trim();
    return "";
  }
  return String(v).trim();
}

export async function leerExcel(bytes: ArrayBuffer): Promise<{ ok: true; filas: FilaExcel[] } | { ok: false; error: string }> {
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(bytes);
  } catch {
    return { ok: false, error: "No se pudo abrir el archivo. Debe ser un Excel (.xlsx)." };
  }
  const hoja = libro.getWorksheet("Productos") ?? libro.worksheets[0];
  if (!hoja) return { ok: false, error: "El archivo no tiene hojas." };

  const columnas = new Map<number, Clave>();
  hoja.getRow(1).eachCell((celda, n) => {
    const c = COLUMNAS.find((x) => sinAcentos(x.titulo) === sinAcentos(textoDeCelda(celda.value)));
    if (c) columnas.set(n, c.clave);
  });
  if (![...columnas.values()].includes("codigo")) return { ok: false, error: "La primera fila debe tener los títulos de la plantilla (falta la columna «Código»)." };
  if (hoja.rowCount > MAX_FILAS + 1) return { ok: false, error: `El archivo tiene demasiadas filas (máximo ${MAX_FILAS}).` };

  const filas: FilaExcel[] = [];
  hoja.eachRow((row, n) => {
    if (n === 1) return;
    const f: FilaExcel = { fila: n };
    for (const [col, clave] of columnas) {
      const t = textoDeCelda(row.getCell(col).value);
      if (t) f[clave] = t;
    }
    if (Object.keys(f).length > 1) filas.push(f);
  });
  if (filas.length === 0) return { ok: false, error: "El archivo no tiene productos." };
  return { ok: true, filas };
}

type Accion = {
  fila: number;
  id: string;
  nombre: string;
  nuevo?: { categoria: string; marca: string; descripcion: string; precioBs: number; stock: number; stockMinimo: number; mayoreo: number; visible: boolean };
  catalogo?: CambiosProducto;
  stock?: number;
  stockMinimo?: number;
  visible?: boolean;
  resumen: string[];
};

export type PlanImportacion = { acciones: Accion[]; errores: string[]; sinCambios: number };

const numero = (t: string) => Number(t.replace(/\s/g, "").replace(",", "."));

/** Compara el archivo con lo guardado y dice qué cambiaría. No escribe nada. */
export async function planearImportacion(tenantId: string, filas: FilaExcel[]): Promise<PlanImportacion> {
  const actuales = new Map((await productosDelNegocio(tenantId)).map((p) => [p.id.toUpperCase(), p]));
  const vistos = new Set<string>();
  const plan: PlanImportacion = { acciones: [], errores: [], sinCambios: 0 };

  for (const f of filas) {
    const fallos: string[] = [];
    const codigo = validarCodigoProducto(f.codigo ?? "");
    if (!codigo.ok) {
      plan.errores.push(`Fila ${f.fila}: ${codigo.error}`);
      continue;
    }
    if (vistos.has(codigo.valor)) {
      plan.errores.push(`Fila ${f.fila}: el código ${codigo.valor} está repetido en el archivo.`);
      continue;
    }
    vistos.add(codigo.valor);
    const p = actuales.get(codigo.valor);

    const entero = (t: string | undefined, nombre: string, min: number) => {
      if (t === undefined) return undefined;
      const n = numero(t);
      if (Number.isInteger(n) && n >= min && n <= 1_000_000) return n;
      fallos.push(`${nombre} debe ser un número entero desde ${min}.`);
      return undefined;
    };
    const validado = <T,>(r: { ok: true; valor: T } | { ok: false; error: string } | undefined): T | undefined => {
      if (!r) return undefined;
      if (r.ok) return r.valor;
      fallos.push(r.error);
      return undefined;
    };

    const nombre = validado(f.nombre !== undefined ? validarNombreProducto(f.nombre) : undefined);
    const categoria = validado(f.categoria !== undefined ? validarCategoriaProducto(f.categoria) : undefined);
    const precio = validado(f.precio !== undefined ? validarPrecioBs(numero(f.precio)) : undefined);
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
      if (f.categoria === undefined) fallos.push("Falta la categoría (producto nuevo).");
      if (f.precio === undefined) fallos.push("Falta el precio (producto nuevo).");
    }
    if (fallos.length) {
      plan.errores.push(`Fila ${f.fila} (${codigo.valor}): ${fallos.join(" ")}`);
      continue;
    }

    if (!p) {
      plan.acciones.push({
        fila: f.fila,
        id: codigo.valor,
        nombre: nombre!,
        nuevo: {
          categoria: categoria!,
          marca: f.marca ?? "",
          descripcion: f.descripcion ?? "",
          precioBs: precio!,
          stock: stock ?? 0,
          stockMinimo: stockMinimo ?? 0,
          mayoreo: mayoreo ?? 10,
          visible: visible ?? true,
        },
        resumen: [`Producto nuevo: ${precio} Bs, ${stock ?? 0} unidades`],
      });
      continue;
    }

    const a: Accion = { fila: f.fila, id: p.id, nombre: p.nombre, resumen: [] };
    const cambios: CambiosProducto = {};
    if (nombre !== undefined && nombre !== p.nombre) (cambios.nombre = nombre), a.resumen.push(`Nombre → ${nombre}`);
    if (categoria !== undefined && categoria.toLowerCase() !== p.categoria.toLowerCase()) (cambios.categoria = categoria), a.resumen.push(`Categoría ${p.categoria} → ${categoria}`);
    if (f.marca !== undefined && f.marca !== p.marca) (cambios.marca = f.marca), a.resumen.push(`Marca → ${f.marca}`);
    if (f.descripcion !== undefined && f.descripcion !== p.descripcion.trim()) (cambios.descripcion = f.descripcion), a.resumen.push("Descripción");
    if (precio !== undefined && precio !== p.precioBs) (cambios.precioBs = precio), a.resumen.push(`Precio ${p.precioBs} → ${precio} Bs`);
    if (mayoreo !== undefined && mayoreo !== p.mayoreoDesdeUnidades) (cambios.mayoreoDesdeUnidades = mayoreo), a.resumen.push(`Mayoreo ${p.mayoreoDesdeUnidades} → ${mayoreo}`);
    if (Object.keys(cambios).length) a.catalogo = cambios;
    if (stock !== undefined && hayControlDeStock(p.stock) && stock !== p.stock) (a.stock = stock), a.resumen.push(`Stock ${p.stock} → ${stock}`);
    if (stockMinimo !== undefined && stockMinimo !== p.stockMinimo) (a.stockMinimo = stockMinimo), a.resumen.push(`Stock mínimo ${p.stockMinimo} → ${stockMinimo}`);
    if (visible !== undefined && visible !== p.visibleClientes) (a.visible = visible), a.resumen.push(visible ? "Se mostrará a clientes" : "Se ocultará a clientes");

    if (a.resumen.length) plan.acciones.push(a);
    else plan.sinCambios++;
  }
  return plan;
}

/** Aplica el archivo. Se vuelve a comparar aquí; con un solo error no se escribe nada. */
export async function aplicarImportacion(tenantId: string, filas: FilaExcel[], usuario: string): Promise<{ creados: number; actualizados: number; errores: string[] }> {
  const plan = await planearImportacion(tenantId, filas);
  if (plan.errores.length) return { creados: 0, actualizados: 0, errores: plan.errores };
  let creados = 0;
  let actualizados = 0;
  const errores: string[] = [];
  for (const a of plan.acciones) {
    const falla = (m: string) => errores.push(`Fila ${a.fila} (${a.id}): ${m}`);
    if (a.nuevo) {
      const n = a.nuevo;
      const r = await crearProducto(
        tenantId,
        { id: a.id, nombre: a.nombre, categoria: n.categoria, marca: n.marca, descripcion: n.descripcion, precioBs: n.precioBs, stock: n.stock, stockMinimo: n.stockMinimo, mayoreoDesdeUnidades: n.mayoreo, visibleClientes: n.visible },
        usuario,
      );
      if (r.ok) creados++;
      else falla(r.error);
      continue;
    }
    if (a.catalogo) {
      const r = await editarProducto(tenantId, a.id, a.catalogo, usuario);
      if (!r.ok) {
        falla(r.error);
        continue;
      }
    }
    if (a.stock !== undefined) {
      const r = await ajustarStock(tenantId, a.id, "ajuste", a.stock, usuario, "Importado desde Excel");
      if (!r.ok) falla(r.mensaje);
    }
    if (a.stockMinimo !== undefined) await fijarStockMinimo(tenantId, a.id, a.stockMinimo, usuario);
    if (a.visible !== undefined) await fijarVisibleClientes(tenantId, a.id, a.visible, usuario);
    actualizados++;
  }
  return { creados, actualizados, errores };
}
