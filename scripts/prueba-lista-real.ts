/**
 * El camino completo del importador: archivo → entender → confirmar → leer otra vez → plan.
 * Nova falso con la receta de cada lista; comprueba también CSV, dólares, grupos, filas vacías y avisos del plan.
 */
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { eq } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { readFileSync } from "node:fs";
import { MONEDAS, formatearMonto } from "../packages/comun/src/moneda";
import { normalizarTelefono } from "../packages/comun/src/telefono";
import { guardarDatosNegocio, guardarPaisNegocio } from "../arm/src/models/negocio";
import { hayControlDeStock, localDelNegocio } from "../arm/src/models/datos";
import { avisoDelServicio, revisarTopeProductos } from "../arm/src/models/plataforma";
import { entenderLista, leerConReceta, schemaReceta } from "../arm/src/casos-de-uso/entender-lista";
import { aLibroXlsx, aplicarImportacion, generarExcel, planearImportacion } from "../arm/src/casos-de-uso/excel-inventario";
import type { Celda, Receta } from "../arm/src/casos-de-uso/receta-lista";
import { emparejarPorCodigo, tarjetasDePagina } from "../arm/src/casos-de-uso/fotos-web";
import { LISTAS } from "./fixtures/listas";

let mal = 0;
async function caso(nombre: string, fn: () => unknown) {
  try {
    await fn();
    console.log(`✅ ${nombre}`);
  } catch (e) {
    mal++;
    console.log(`❌ ${nombre}:`, e instanceof Error ? e.message : e);
  }
}
async function libro(filas: Celda[][], formato?: string): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const h = wb.addWorksheet("Lista");
  filas.forEach((f) => h.addRow(f));
  if (formato) h.eachRow((r) => r.eachCell((c) => { if (typeof c.value === "number") c.numFmt = formato; }));
  return (await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer;
}
let llamadas = 0;
const nova = (r: Receta | null) => ({
  agenteUrl: "http://nova.local",
  agenteSecreto: "secreto-de-prueba-de-32-caracteres!!",
  fetchFn: (async () => {
    llamadas++;
    if (!r) return new Response("caído", { status: 500 });
    return new Response(JSON.stringify({ titulo_desde: r.tituloDesde, titulo_hasta: r.tituloHasta, primera_fila: r.primeraFila, columnas: r.columnas, filas_de_categoria: r.filasDeCategoria, moneda: r.moneda }));
  }) as typeof fetch,
});

async function main() {
  const a = await crearNegocioYCuenta({ nombreNegocio: `Lista ${Date.now()}`, rubro: "Tienda", nombre: "Ana", email: `lista_${Date.now()}@ejemplo.bo`, clave: "clave-prueba-12345", plan: "pro" });
  assert.ok(a.ok);
  const t = (a as { tenantId: string }).tenantId;

  for (const l of LISTAS) {
    await caso(`«${l.nombre}» entra completa por el camino de la pantalla`, async () => {
      const bytes = await libro(l.filas);
      const e = await entenderLista(t, bytes, { nova: nova(l.receta) });
      assert.ok(e.ok);
      let filas;
      if (e.directo) filas = e.filas;
      else {
        assert.ok(schemaReceta.safeParse(e.lista.receta).success, "la pantalla debe poder devolver la receta");
        const r = await leerConReceta(bytes, e.lista.hojaActiva, e.lista.receta, l.cambio ?? null);
        assert.ok(r.ok, r.ok ? "" : r.error);
        filas = r.filas;
      }
      assert.equal(filas.length, l.esperado.productos);
      assert.equal(Math.round(filas.reduce((s, f) => s + Number(f.precio), 0) * 100) / 100, l.esperado.suma);
      for (const [k, v] of Object.entries(l.esperado.primero)) assert.equal(filas[0][k as "nombre"], v);
      assert.equal((await planearImportacion(t, filas.slice(0, 50))).filasConError.length, 0);
    });
  }

  await caso("la plantilla propia entra directo, sin gastar en IA", async () => {
    const antes = llamadas;
    const bytes = await libro([["Código", "Nombre", "Precio (Bs)", "Stock", "Mostrar a clientes"], ["A-1", "Taladro", 250, 5, "no"]]);
    const e = await entenderLista(t, bytes, { nova: nova(null) });
    assert.ok(e.ok && e.directo);
    assert.equal(e.filas[0].visible, "no");
    assert.equal(llamadas, antes);
    assert.ok((await generarExcel(t, { plantilla: true })).length > 0);
  });
  await caso("dólares en el título o en el formato: nunca pasan como bolivianos", async () => {
    for (const [filas, formato] of [[[["Nombre", "Precio"], ["Taladro $us", 45]], undefined], [[["Nombre", "Precio"], ["Taladro", 45]], '[$$-409]#,##0.00'], [[["LISTA EN DOLARES"], ["Nombre", "Precio"], ["Taladro", 45]], undefined]] as Array<[Celda[][], string | undefined]>) {
      const bytes = await libro(filas, formato);
      for (const r of [nova(null), nova({ tituloDesde: filas.length - 1, tituloHasta: filas.length - 1, primeraFila: filas.length, columnas: [{ indice: 1, campo: "nombre", variante: null }, { indice: 2, campo: "precio", variante: null }], filasDeCategoria: false, moneda: "BOB" })]) {
        const e = await entenderLista(t, bytes, { nova: r });
        assert.ok(e.ok && !e.directo, "debe pedir confirmación");
        assert.equal(e.lista.receta.moneda, "desconocida");
        const sin = await leerConReceta(bytes, "Lista", e.lista.receta, null);
        assert.ok(!sin.ok && sin.error.includes("moneda"), "sin elegir moneda no sigue");
        const usd = await leerConReceta(bytes, "Lista", { ...e.lista.receta, moneda: "USD" }, null);
        assert.ok(!usd.ok, "en dólares exige el cambio");
        const ok = await leerConReceta(bytes, "Lista", { ...e.lista.receta, moneda: "USD" }, 10);
        assert.ok(ok.ok && ok.filas[0].precio === "450.00");
      }
    }
  });
  await caso("precios escritos «$us 45» se leen con su cambio", async () => {
    const bytes = await libro([["Nombre", "Precio"], ["Taladro", "$us 45"], ["Sierra", "USD 12,50"]]);
    const e = await entenderLista(t, bytes, { nova: nova(null) });
    assert.ok(e.ok && !e.directo);
    const r = await leerConReceta(bytes, "Lista", { ...e.lista.receta, moneda: "USD" }, 7);
    assert.ok(r.ok);
    assert.deepEqual(r.filas.map((f) => f.precio), ["315.00", "87.50"]);
  });
  await caso("sin IA, los grupos no se vuelven productos y la persona puede completar", async () => {
    const l = LISTAS[0];
    const bytes = await libro(l.filas);
    const e = await entenderLista(t, bytes, { nova: nova(null) });
    assert.ok(e.ok && !e.directo && e.lista.aviso);
    const receta = { ...e.lista.receta, columnas: e.lista.receta.columnas.map((c) => (c.indice === 6 ? { ...c, campo: "stock" as const } : c)) };
    const r = await leerConReceta(bytes, "Lista", receta, null);
    assert.ok(r.ok);
    assert.equal(r.filas.length, 3);
    assert.equal(r.filas[0].stock, "12");
    assert.equal(r.filas[0].categoria, "HERRAMIENTAS");
  });
  await caso("dos precios: conserva lo entendido y pide elegir", async () => {
    const filas: Celda[][] = [["Producto", "Precio A", "Precio B"], ["Filtro", 25, 35]];
    const bytes = await libro(filas);
    const receta: Receta = { tituloDesde: 1, tituloHasta: 1, primeraFila: 2, columnas: [{ indice: 1, campo: "nombre", variante: null }, { indice: 2, campo: "precio", variante: null }, { indice: 3, campo: "precio", variante: null }], filasDeCategoria: false, moneda: "BOB" };
    const e = await entenderLista(t, bytes, { nova: nova(receta) });
    assert.ok(e.ok && !e.directo && e.lista.aviso?.includes("más de un precio"));
    assert.equal(e.lista.receta.columnas.filter((c) => c.campo === "precio").length, 2);
    assert.ok(!(await leerConReceta(bytes, "Lista", e.lista.receta, null)).ok);
  });
  await caso("con filas vacías, el número de fila es el de Excel y la IA apunta bien", async () => {
    const filas: Celda[][] = [["Mi tienda"], [], [], ["Art", "Pventa"], [], ["Martillo", 65], [], ["Alicate", "abc"]];
    const bytes = await libro(filas);
    // La IA solo ve 4 filas con datos: títulos en la 2 y productos desde la 3.
    const e = await entenderLista(t, bytes, { nova: nova({ tituloDesde: 2, tituloHasta: 2, primeraFila: 3, columnas: [{ indice: 1, campo: "nombre", variante: null }, { indice: 2, campo: "precio", variante: null }], filasDeCategoria: false, moneda: "BOB" }) });
    assert.ok(e.ok && !e.directo);
    assert.equal(e.lista.receta.tituloDesde, 4);
    const r = await leerConReceta(bytes, "Lista", e.lista.receta, null);
    assert.ok(r.ok);
    assert.deepEqual(r.filas.map((f) => f.fila), [6, 8]);
    assert.equal((await planearImportacion(t, r.filas)).filasConError[0].fila, 8);
  });
  await caso("si la IA cuenta mal las filas, la hoja la corrige", async () => {
    const l = LISTAS[0];
    const bytes = await libro(l.filas);
    for (const cambio of [{ tituloDesde: 2, tituloHasta: 2, primeraFila: 3 }, { primeraFila: 6 }, { filasDeCategoria: false }, { tituloDesde: 0, tituloHasta: 0, primeraFila: 3 }]) {
      const e = await entenderLista(t, bytes, { nova: nova({ ...l.receta, ...cambio }) });
      assert.ok(e.ok && !e.directo);
      const r = await leerConReceta(bytes, "Lista", e.lista.receta, null);
      assert.ok(r.ok, JSON.stringify(cambio));
      assert.deepEqual(r.filas.map((f) => [f.nombre, f.precio, f.categoria]), [["Martillo 16 oz", "65", "HERRAMIENTAS"], ['Alicate 8"', "48.5", "HERRAMIENTAS"], ['Codo PVC 1/2"', "3", "PLOMERÍA"]], JSON.stringify(cambio));
    }
  });
  await caso("ITEM 1, 2, 3 no se usa como código; un código de verdad sí", async () => {
    for (const [titulo, queda] of [["ITEM", undefined], ["Código", "1"]] as const) {
      const bytes = await libro([[titulo, "Producto", "Precio"], [1, "Licuadora", 520], [2, "Plancha", 265], [3, "Horno", 900]]);
      const e = await entenderLista(t, bytes, { nova: nova(null) });
      assert.ok(e.ok);
      const filas = e.directo ? e.filas : await leerConReceta(bytes, "Lista", e.lista.receta, null).then((r) => (r.ok ? r.filas : []));
      assert.equal(filas.length, 3);
      assert.equal(filas[0].codigo, queda);
    }
  });
  await caso("exportación de otro sistema: columnas repetidas, pesos, sin cantidades y códigos duplicados", async () => {
    await db.delete(schema.intentosAcceso); // el tope diario de lecturas con IA ya se gastó arriba
    const cab: Celda[] = ["ALMACEN", "PR_LLAVE", "CODIGO BARRAS", "DESCRIPCION", "COLOR", "PRECIO_LISTA_1", "PRECIO_PAGINA_W", "CLASIFICACION", "ACTIVO EN WEB SI/NO"];
    const f = (c: string, n: string, pr: number, web = "SI"): Celda[] => ["W1", c, c, n, null, pr, pr, "Cocina", web];
    const bytes = await libro([cab, f("Q1", "Sartén", 99000), f("Q2", "Olla", 58000, "Si"), f("Q3", "Jarra", 20000, "NO"), f("Q3", "jarra ", 20000), f("Q1", "Filtro", 42000), f("Q 5", "Tabla", 15000)]);
    const campos = ["ignorar", "codigo", "codigo", "nombre", "ignorar", "precio", "precio", "categoria", "ignorar"] as const;
    const e = await entenderLista(t, bytes, { nova: nova({ tituloDesde: 1, tituloHasta: 1, primeraFila: 2, columnas: campos.map((campo, i) => ({ indice: i + 1, campo, variante: null })), filasDeCategoria: false, moneda: "BOB" }) });
    assert.ok(e.ok && !e.directo);
    assert.equal(e.lista.aviso, null, "dos precios iguales no son una duda");
    assert.deepEqual(e.lista.receta.columnas.map((c) => c.campo), ["ignorar", "codigo", "ignorar", "nombre", "precio", "ignorar", "categoria", "visible"], "la columna vacía no se muestra");
    assert.equal(e.lista.receta.moneda, "desconocida");
    assert.ok(e.lista.rango?.parecenOtraMoneda);
    assert.ok(!(await leerConReceta(bytes, "Lista", e.lista.receta, null)).ok, "sin elegir moneda no sigue");
    const r = await leerConReceta(bytes, "Lista", { ...e.lista.receta, moneda: "COP" }, 500);
    assert.ok(r.ok && r.filas[0].precio === "198.00");
    const plan = await planearImportacion(t, r.filas, { sinStock: "disponible" });
    assert.equal(plan.acciones.length, 4);
    assert.equal(plan.repetidasIguales, 1);
    assert.equal(plan.nuevosSinStock, 4);
    assert.equal(plan.filasConError.length, 1);
    assert.ok(plan.filasConError[0].mensaje.includes("«Sartén» en la fila 2"));
    assert.equal(plan.acciones[3].id, "Q-5");
    assert.equal(plan.acciones[2].nuevo?.visible, false);
    const g = await aplicarImportacion(t, r.filas, "ana", { omitirConError: true, sinStock: "disponible", huella: plan.huella });
    assert.equal(g.creados, 4);
    const prods = await db.select().from(schema.productos).where(eq(schema.productos.tenantId, t));
    assert.ok(prods.every((x) => !hayControlDeStock(x.stock)), "deben quedar disponibles");
    assert.equal((await db.select().from(schema.movimientosStock).where(eq(schema.movimientosStock.tenantId, t))).length, 0, "sin contar unidades no hay movimiento");
    assert.ok((await planearImportacion(t, r.filas)).acciones.every((a) => !a.nuevo && a.stock === undefined), "volver a subirla no los deja en cero");
  });
  await caso("en Colombia la misma lista entra en pesos, sin convertir, y en todo el panel", async () => {
    const a = await crearNegocioYCuenta({ nombreNegocio: "Multi", rubro: "Tienda", nombre: "Ana", email: `co_${Date.now()}@ejemplo.bo`, clave: "clave-prueba-12345", plan: "pro", pais: "CO" });
    assert.ok(a.ok);
    const co = (a as { tenantId: string }).tenantId;
    assert.deepEqual(await localDelNegocio(co), { moneda: "COP", zona: "America/Bogota" });
    const bytes = await libro([["Código", "Nombre", "Precio"], ...[99000, 58000, 20000, 42000, 15000].map((p, i): Celda[] => [`C-${i}`, `Producto ${i}`, p])]);
    const e = await entenderLista(co, bytes, { nova: nova(null) });
    assert.ok(e.ok && e.directo, "en pesos esos precios son normales");
    const plan = await planearImportacion(co, e.filas, { sinStock: "disponible" });
    assert.ok(plan.acciones[0].resumen[0].includes("$ 99.000"), plan.acciones[0].resumen[0]);
    const raros = await entenderLista(co, await libro([["Código", "Nombre", "Precio"], ...[9, 12, 25, 4.5, 30].map((p, i): Celda[] => [`D-${i}`, `P ${i}`, p])]), { nova: nova(null) });
    assert.ok(raros.ok && !raros.directo && raros.lista.receta.moneda === "desconocida", "precios de 9 a 30 no son pesos");
    const usd = await leerConReceta(await libro([["Nombre", "Precio"], ["Taladro", 45.5]]), "Lista", { tituloDesde: 1, tituloHasta: 1, primeraFila: 2, columnas: [{ indice: 1, campo: "nombre", variante: null }, { indice: 2, campo: "precio", variante: null }], filasDeCategoria: false, moneda: "USD" }, 4001, "COP");
    assert.ok(usd.ok && usd.filas[0].precio === "182046", "de dólares a pesos, sin centavos");
    await guardarPaisNegocio(co, { pais: "EC", moneda: "USD" }, "ana");
    await guardarDatosNegocio(co, { nombre: "Multi", rubro: "Tienda" }, "ana");
    assert.deepEqual(await localDelNegocio(co), { moneda: "USD", zona: "America/Guayaquil" }, "guardar el nombre no vuelve a bolivianos");
    assert.ok(!(await guardarPaisNegocio(co, { pais: "XX", moneda: "USD" }, "ana")).ok);
  });
  await caso("cada moneda se escribe como en su país y Nova usa la misma tabla", () => {
    const ver = { Bs: "Bs 1.450,50", COP: "$ 1.450,50", PEN: "S/ 1,450.50", USD: "US$ 1,450.50", PYG: "₲ 1.450,50" };
    for (const [m, v] of Object.entries(ver)) assert.equal(formatearMonto(1450.5, m), v);
    assert.equal(formatearMonto(99000, "COP"), "$ 99.000");
    assert.equal(formatearMonto(1234567, "Bs"), "Bs 1.234.567,00");
    const py = readFileSync("../agente-fusion/src/nova/agente/moneda.py", "utf8");
    for (const m of MONEDAS) assert.ok(py.includes(`"${m.codigo}": Moneda("${m.simbolo}"`), m.codigo);
    assert.equal(normalizarTelefono("320 292 0237", "CO"), "573202920237");
    assert.equal(normalizarTelefono("71234567"), "59171234567");
  });
  await caso("fotos de la web: solo por código exacto y del mismo sitio", () => {
    const html = `<a class="card" href="/productos/licuadora-a785-dxga785"><img src="/f/dxga785-1.jpg"></a><a href="/productos/olla-q-12"><img src="/f/q12.png"></a><a href="/productos/otra-dxga7851"><img src="/f/no.jpg"></a><a href="/productos/x-dxga786"><img src="https://otro.com/x.jpg"></a><a href="/p/envios">Envíos</a>`;
    const t = tarjetasDePagina(html, "https://sitio.com/tienda?pagina=");
    assert.equal(t.length, 3, "sin imágenes de otros sitios");
    assert.deepEqual([...emparejarPorCodigo(t, ["DXGA785", "DXGA786", "Q-12", "12"])], [["DXGA785", "https://sitio.com/f/dxga785-1.jpg"], ["Q-12", "https://sitio.com/f/q12.png"]]);
  });
  await caso("el tope del plan se avisa antes de confirmar", async () => {
    assert.equal((await revisarTopeProductos(t, 10)).ok, true);
    const r = await revisarTopeProductos(t, 50_000);
    assert.ok(!r.ok && r.error.includes("permite 5000"));
  });
  await caso("un CSV se abre, también con punto y coma y tildes antiguas", async () => {
    const csv = Buffer.from("Nombre;Precio;Stock\nCa\u00f1er\u00eda;15,50;4\n", "latin1");
    const bytes = await aLibroXlsx(csv.buffer.slice(csv.byteOffset, csv.byteOffset + csv.byteLength) as ArrayBuffer, "lista.CSV");
    const e = await entenderLista(t, bytes, { nova: nova(null) });
    assert.ok(e.ok && e.directo);
    assert.deepEqual([e.filas[0].nombre, e.filas[0].precio, e.filas[0].stock], ["Cañería", "15.5", "4"]);
  });
  await caso("el aviso del plan aparece a tiempo", () => {
    const d = (s: string) => new Date(`${s}T12:00:00-04:00`);
    const ver = (hoy: string, servicio: "activo" | "suspendido" = "activo", venceEn: string | null = "2027-03-10") => avisoDelServicio({ servicio, venceEn }, d(hoy));
    assert.equal(ver("2027-03-02"), null);
    assert.equal(ver("2027-03-03")?.nivel, "discreto");
    assert.equal(ver("2027-03-10")?.nivel, "visible");
    assert.ok(ver("2027-03-12")?.texto.includes("15/03/2027"));
    assert.ok(ver("2027-03-12", "suspendido")?.texto.includes("suspendido"));
    assert.equal(ver("2027-03-12", "activo", null), null);
  });
  process.exit(mal ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
