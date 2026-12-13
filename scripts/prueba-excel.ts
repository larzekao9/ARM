/**
 * Prueba del Excel de inventario: exportar, plantilla, ida y vuelta sin cambios, importar y errores.
 */
import ExcelJS from "exceljs";
import { pool } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { aplicarImportacion, generarExcel, leerExcel, planearImportacion, type FilaExcel } from "../arm/src/casos-de-uso/excel-inventario";
import { leerInventario } from "../arm/src/models/inventario";

const T = "demo-excel";
let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};
const buffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const leer = async (b: Uint8Array) => {
  const r = await leerExcel(buffer(b));
  if (!r.ok) throw new Error(r.error);
  return r.filas;
};

async function main() {
  await sembrar(T, "demo");
  const antes = await leerInventario(T);

  const filas = await leer(await generarExcel(T));
  ok(filas.length === antes.filter((p) => p.activo).length, "exporta todos los productos activos");
  const igual = await planearImportacion(T, filas);
  ok(igual.acciones.length === 0 && igual.errores.length === 0 && igual.sinCambios === filas.length, "subir lo exportado no cambia nada");

  const vacia = await leerExcel(buffer(await generarExcel(T, { plantilla: true })));
  ok(!vacia.ok, "la plantilla vacía no importa nada");

  const primero = filas.find((f) => f.stock !== undefined)!;
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet("Productos");
  hoja.addRow(["codigo", "NOMBRE", "Categoria", "Precio (Bs)", "Stock", "Mostrar a clientes"]);
  hoja.addRow([primero.codigo, "", "", "12,5", 7, "No"]);
  hoja.addRow(["XL-001", "Producto de Excel", "Pruebas", 30, 4, "sí"]);
  const nuevas = await leer(new Uint8Array(await libro.xlsx.writeBuffer()));
  const r = await aplicarImportacion(T, nuevas, "prueba");
  ok(r.creados === 1 && r.actualizados === 1 && r.errores.length === 0, "crea el nuevo y actualiza el existente");
  const despues = await leerInventario(T);
  const p = despues.find((x) => x.id === primero.codigo)!;
  ok(p.stock === 7 && p.visible === false && p.nombre === primero.nombre, "stock y visibilidad cambian; la celda vacía no borra el nombre");
  ok(despues.find((x) => x.id === "XL-001")?.stock === 4, "el producto nuevo entra con su stock");
  ok(despues.length === antes.length + 1, "no se borra ningún producto");

  const malas: FilaExcel[] = [
    { fila: 2, codigo: "XL-002", nombre: "Bien", categoria: "Pruebas", precio: "10" },
    { fila: 3, codigo: "XL-003", nombre: "Sin precio", categoria: "Pruebas" },
    { fila: 4, codigo: "XL-001", stock: "-3" },
  ];
  const mal = await aplicarImportacion(T, malas, "prueba");
  ok(mal.errores.length === 2 && mal.creados === 0, "con errores no se escribe nada");
  ok((await leerInventario(T)).length === despues.length, "la fila correcta tampoco entra");

  const cols = await pool.query("select table_name from information_schema.columns where table_schema='public' and column_name='tenant_id'");
  let pend = cols.rows.map((x) => x.table_name as string);
  for (let i = 0; pend.length && i < 6; i++) {
    const f: string[] = [];
    for (const tabla of pend) try { await pool.query(`delete from "${tabla}" where tenant_id = $1`, [T]); } catch { f.push(tabla); }
    pend = f;
  }
  console.log(fallos ? `${fallos} fallos` : "Todo OK");
  if (fallos) process.exitCode = 1;
}
main().finally(() => pool.end());
