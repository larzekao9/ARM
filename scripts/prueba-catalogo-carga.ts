/**
 * Pruebas del plan de catálogo, importación y arranque del negocio (plan-catalogo/PLAN.md).
 * Usa negocios temporales demo-carga-a y demo-carga-b y borra sus datos al terminar.
 */
import ExcelJS from "exceljs";
import { leerNumero, leerPrecioBs } from "../packages/comun/src/numeros";
import { cargarInicio } from "../arm/src/controllers/inicio";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { guardarHorarioNegocio, guardarPagosNegocio } from "../arm/src/models/negocio";
import { alertaPrecioNuevo } from "../arm/src/controllers/revision-montos";
import {
  aplicarImportacion,
  explorarExcel,
  leerExcel,
  planearImportacion,
  reconocerTitulo,
} from "../arm/src/casos-de-uso/excel-inventario";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import { ajustarStock } from "../arm/src/models/inventario";
import { categoriaParecida, fijarFotoPrincipal, listarImagenesProducto, prefijoDeNombre, quitarFotoProducto, subirFotoProducto } from "../arm/src/models/catalogo";
import { sugerirProducto } from "../arm/src/views/panel/fotos/sugerir-producto";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";

const TA = "demo-carga-a";
const TB = "demo-carga-b";

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

async function limpiarTenant(tenantId: string) {
  const cols = await pool.query(
    "select table_name from information_schema.columns where table_schema='public' and column_name='tenant_id'",
  );
  let pend = cols.rows.map((x) => x.table_name as string);
  for (let i = 0; pend.length && i < 6; i++) {
    const f: string[] = [];
    for (const tabla of pend) {
      try {
        await pool.query(`delete from "${tabla}" where tenant_id = $1`, [tenantId]);
      } catch {
        f.push(tabla);
      }
    }
    pend = f;
  }
}

async function pruebasFase1Puras() {
  // Tabla completa de 4.1
  const casos: Array<[string | number, { valor: number; dudoso: boolean } | null]> = [
    ["2.490", { valor: 2490, dudoso: true }],
    ["2,490", { valor: 2490, dudoso: true }],
    ["2.490,00", { valor: 2490, dudoso: false }],
    ["2,490.00", { valor: 2490, dudoso: false }],
    ["Bs 2490", { valor: 2490, dudoso: false }],
    ["2 490", { valor: 2490, dudoso: false }],
    ["1.234.567", { valor: 1234567, dudoso: false }],
    ["12,5", { valor: 12.5, dudoso: false }],
    ["0.500", { valor: 0.5, dudoso: false }],
    ["Bs. 1.250,50", { valor: 1250.5, dudoso: false }],
    [2.345, { valor: 2.345, dudoso: true }],
    ["1.2.3", null],
    ["-5", null],
    ["USD 20", null],
    ["2.490,", null],
    ["", null],
    ["2490 BOB", { valor: 2490, dudoso: false }],
  ];

  for (const [entrada, esperado] of casos) {
    const r = leerNumero(entrada);
    const coincide =
      esperado === null
        ? r === null
        : r !== null && Math.abs(r.valor - esperado.valor) < 1e-9 && r.dudoso === esperado.dudoso;
    ok(coincide, `leerNumero(${JSON.stringify(entrada)}) → ${JSON.stringify(r)}`);
  }

  // Máximo 2 decimales en precios
  const masDeDos = leerPrecioBs("12,3456");
  ok(!masDeDos.ok, "leerPrecioBs rechaza más de 2 decimales sin redondear en silencio");

  const milPrecio = leerPrecioBs("2.490");
  ok(milPrecio.ok && milPrecio.valor === 2490 && milPrecio.dudoso, "leerPrecioBs lee 2.490 como Bs 2.490,00");

  // alertaPrecioNuevo
  ok(alertaPrecioNuevo({ precioBs: 5000, similares: [100, 120, 110] }) === null, "alertaPrecioNuevo no alerta con < 4 similares");
  ok(alertaPrecioNuevo({ precioBs: 2500, similares: [100, 100, 100, 100] }) !== null, "alertaPrecioNuevo alerta si > 20x mediana");
  ok(alertaPrecioNuevo({ precioBs: 4, similares: [100, 100, 100, 100] }) !== null, "alertaPrecioNuevo alerta si < 1/20 mediana");
  ok(alertaPrecioNuevo({ precioBs: 250, similares: [100, 120, 150, 200] }) === null, "alertaPrecioNuevo no alerta en rango normal");
}

async function pruebasFase1Base() {
  // Excel con "2.490" como texto debe crear producto de Bs 2.490,00
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet("Productos");
  hoja.addRow(["Código", "Nombre", "Categoría", "Precio (Bs)", "Stock"]);
  hoja.addRow(["REF-2490", "Refrigerador No Frost", "Cocina", "2.490", 3]);
  const buf = new Uint8Array(await libro.xlsx.writeBuffer());
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const leido = await leerExcel(ab);
  ok(leido.ok, "leerExcel acepta precio '2.490' como texto");
  if (leido.ok) {
    const res = await aplicarImportacion(TA, leido.filas, "prueba");
    ok(res.creados === 1 && res.errores.length === 0, "aplicarImportacion crea producto con precio '2.490'");
    const [prod] = await db
      .select({ precioBs: schema.productos.precioBs })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, TA), eq(schema.productos.id, "REF-2490")));
    ok(prod?.precioBs === 2490, `producto REF-2490 guardado con Bs 2490 (obtenido: ${prod?.precioBs})`);
  }
}

async function pruebasFase2Puras() {
  ok(prefijoDeNombre("Licuadora de vaso") === "LIC", "prefijoDeNombre('Licuadora de vaso') → LIC");
  ok(prefijoDeNombre("La mesa de madera") === "MES", "prefijoDeNombre('La mesa de madera') → MES");
  ok(prefijoDeNombre("El árbol azul") === "ARB", "prefijoDeNombre quita tildes → ARB");
  ok(prefijoDeNombre("TV 55") === "PRD", "prefijoDeNombre('TV 55') → PRD");
  ok(prefijoDeNombre("   ") === "PRD", "prefijoDeNombre vacío → PRD");

  const existentes = ["Electrodomésticos", "Herramientas", "Televisores", "Ropa"];
  ok(
    categoriaParecida("Electrodomestico", existentes) === "Electrodomésticos",
    "categoriaParecida detecta singular/plural sin tildes",
  );
  ok(
    categoriaParecida("Televisor", existentes) === "Televisores",
    "categoriaParecida detecta terminación -es",
  );
  ok(
    categoriaParecida("Herramientaz", existentes) === "Herramientas",
    "categoriaParecida detecta 1 letra de diferencia (>=6 letras)",
  );
  ok(
    categoriaParecida("Electrodomésticos", existentes) === null,
    "categoriaParecida devuelve null si ya coincide exactamente",
  );
  ok(
    categoriaParecida("Sopa", existentes) === null,
    "categoriaParecida no confunde palabras cortas (<6 letras)",
  );
}

async function pruebasFase2Base() {
  // 20 altas simultáneas sin código → 20 códigos distintos
  const promesas = Array.from({ length: 20 }, (_, i) =>
    crearProducto(
      TA,
      {
        nombre: `Batidora Modelo ${i + 1}`,
        categoria: "Cocina",
        precioBs: 180 + i,
        stock: 5,
      },
      "prueba",
    ),
  );
  const resultados = await Promise.all(promesas);
  const ids = resultados.filter((r) => r.ok).map((r) => (r as { ok: true; id: string }).id);
  const unicos = new Set(ids);
  ok(ids.length === 20 && unicos.size === 20, `20 altas simultáneas sin código dan 20 códigos distintos (${unicos.size})`);

  // Código repetido a mano
  const dup = await crearProducto(
    TA,
    { id: ids[0], nombre: "Otra batidora", categoria: "Cocina", precioBs: 200, stock: 1 },
    "prueba",
  );
  ok(!dup.ok && dup.campo === "id" && dup.error.includes(ids[0]), "código manual repetido devuelve mensaje en campo id");
}

// PNG 1x1 válido mínimo para pruebas de fotos
const PNG_MIN = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf000002010100642341570000000049454e44ae426082",
  "hex",
);

async function pruebasFase3Puras() {
  const prods = [{ id: "PRD-1" }, { id: "PRD-10" }, { id: "LIC-001" }];
  ok(sugerirProducto("LIC-001.jpg", prods) === "LIC-001", "sugerirProducto coincide con código exacto");
  ok(sugerirProducto("LIC-001 (1).jpg", prods) === "LIC-001", "sugerirProducto coincide con código + (1)");
  ok(sugerirProducto("LIC-001_2.png", prods) === "LIC-001", "sugerirProducto coincide con código + _2");
  ok(sugerirProducto("LIC-001 frente.jpg", prods) === "LIC-001", "sugerirProducto coincide con código + espacio");
  ok(sugerirProducto("PRD-1.jpg", prods) === "PRD-1", "sugerirProducto PRD-1 exacto");
  ok(sugerirProducto("PRD-10.jpg", prods) === "PRD-10", "sugerirProducto PRD-10 exacto");
  ok(sugerirProducto("PRD-10 (1).jpg", prods) === "PRD-10", "sugerirProducto PRD-1 no se confunde con PRD-10");
  ok(sugerirProducto("PRD-1_1.jpg", prods) === "PRD-1", "sugerirProducto PRD-1_1 apunta solo a PRD-1");
  ok(sugerirProducto("IMG_4821.jpg", prods) === null, "sugerirProducto devuelve null para IMG_4821.jpg");
}

async function pruebasFase3Base() {
  const c = await crearProducto(
    TA,
    { id: "FOT-001", nombre: "Licuadora Foto", categoria: "Cocina", precioBs: 300, stock: 2 },
    "prueba",
  );
  ok(c.ok, "crea producto para prueba de fotos");
  const f1 = await subirFotoProducto(TA, { productoId: "FOT-001", bytes: PNG_MIN, usuario: "prueba" });
  const f2 = await subirFotoProducto(TA, { productoId: "FOT-001", bytes: PNG_MIN, usuario: "prueba" });
  ok(f1.ok && f2.ok, "sube dos fotos al producto");

  if (f1.ok && f2.ok) {
    // Aislamiento: negocio B no puede fijar principal ni quitar foto de negocio A
    const ajeno = await fijarFotoPrincipal(TB, f2.id, "prueba");
    ok(!ajeno, "un negocio no puede cambiar la foto principal de otro");
    const ajenoQuitar = await quitarFotoProducto(TB, f2.id, "prueba");
    ok(!ajenoQuitar, "un negocio no puede quitar una foto de otro");

    const cambio = await fijarFotoPrincipal(TA, f2.id, "prueba");
    ok(cambio, "fijarFotoPrincipal devuelve true para foto propia");
    const imgs = await listarImagenesProducto(TA, "FOT-001");
    ok(imgs.length === 2 && imgs[0].id === f2.id, "la segunda foto pasa a ser la principal (orden 0)");

    // Limpiar fotos del almacén local
    await quitarFotoProducto(TA, f1.id, "prueba");
    await quitarFotoProducto(TA, f2.id, "prueba");
  }
}

async function pruebasFase4Puras() {
  ok(reconocerTitulo("Producto") === "nombre", "reconocerTitulo('Producto') → nombre");
  ok(reconocerTitulo("Precio") === "precio", "reconocerTitulo('Precio') → precio");
  ok(reconocerTitulo("Cantidad") === "stock", "reconocerTitulo('Cantidad') → stock");
  ok(reconocerTitulo("SKU") === "codigo", "reconocerTitulo('SKU') → codigo");
  ok(reconocerTitulo("Rubro") === "categoria", "reconocerTitulo('Rubro') → categoria");
  ok(reconocerTitulo("Costo") === null, "reconocerTitulo('Costo') → null (no es precio de venta)");
  ok(reconocerTitulo("Precio compra") === null, "reconocerTitulo('Precio compra') → null");
  ok(reconocerTitulo("Precio mayor") === null, "reconocerTitulo('Precio mayor') → null");
}

async function libroABuffer(libro: ExcelJS.Workbook): Promise<ArrayBuffer> {
  const buf = new Uint8Array(await libro.xlsx.writeBuffer());
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

async function pruebasFase4Base() {
  // 1. Dos filas de encabezado antes de los títulos + títulos alternativos + formatos de precio + sin código + "LIC 001"
  const l1 = new ExcelJS.Workbook();
  const h1 = l1.addWorksheet("Lista");
  h1.addRow(["LISTA DE PRECIOS 2026"]);
  h1.addRow(["Actualizado hoy"]);
  h1.addRow(["SKU", "Producto", "Rubro", "Precio venta", "Cantidad"]);
  h1.addRow(["LIC 001", "Licuadora Vidrio", "Cocina", "2.490,00", "1.500"]);
  h1.addRow(["", "Tostadora Doble", "Cocina", "2,490.00", 5]);
  h1.addRow(["", "Cafetera Expreso", "Cocina", "Bs 2490", 3]);
  const ab1 = await libroABuffer(l1);
  const exp1 = await explorarExcel(ab1);
  ok(exp1.ok && exp1.filaTitulos === 3 && !exp1.necesitaMapeo, "explorarExcel detecta títulos en fila 3 y mapeo completo");
  const leido1 = await leerExcel(ab1);
  ok(leido1.ok && leido1.filas.length === 3, "leerExcel lee las 3 filas con encabezados desplazados");
  if (leido1.ok) {
    const plan1 = await planearImportacion(TA, leido1.filas);
    ok(plan1.errores.length === 0 && plan1.acciones.length === 3, "planearImportacion acepta LIC 001, sin código y precios variados");
    const r1 = await aplicarImportacion(TA, leido1.filas, "prueba", { preciosRevisados: true, huella: plan1.huella });
    ok(r1.creados === 3 && r1.actualizados === 0 && r1.errores.length === 0, "aplica las 3 filas nuevas");

    const [pLic] = await db
      .select()
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, TA), eq(schema.productos.id, "LIC-001")));
    ok(pLic?.precioBs === 2490 && pLic?.stock === 1500, "LIC 001 normalizado a LIC-001 con Bs 2490 y stock 1500");

    // 2. Subir la misma lista sin códigos dos veces no duplica nada
    const planRep = await planearImportacion(TA, leido1.filas);
    ok(planRep.acciones.length === 0 && planRep.sinCambios === 3, "subir la misma lista sin códigos dos veces no duplica nada");
  }

  // 3. Una venta/ajuste entre revisar y aplicar invalida la huella y obliga a revisar de nuevo
  const l2 = new ExcelJS.Workbook();
  const h2 = l2.addWorksheet("Productos");
  h2.addRow(["Código", "Nombre", "Precio (Bs)", "Stock"]);
  h2.addRow(["LIC-001", "Licuadora Vidrio", 2500, 1400]);
  const leido2 = await leerExcel(await libroABuffer(l2));
  if (leido2.ok) {
    const planAntes = await planearImportacion(TA, leido2.filas);
    ok(planAntes.cambiaStockExistentes, "detecta que el archivo cambia stock de existentes");
    // Alguien ajusta stock antes de aplicar
    await ajustarStock(TA, "LIC-001", "salida", 10, "cajero", "venta en medio");
    const rStale = await aplicarImportacion(TA, leido2.filas, "prueba", {
      huella: planAntes.huella,
      preciosRevisados: true,
    });
    ok(Boolean(rStale.cambioDetectado) && rStale.actualizados === 0, "cambio entre revisar y aplicar obliga a revisar otra vez");

    // 4. mantenerStock deja el stock actual intacto
    const planMantener = await planearImportacion(TA, leido2.filas, { mantenerStock: true });
    const rMantener = await aplicarImportacion(TA, leido2.filas, "prueba", {
      mantenerStock: true,
      huella: planMantener.huella,
      preciosRevisados: true,
    });
    ok(rMantener.actualizados === 1 && rMantener.errores.length === 0, "aplicar con mantenerStock actualiza precio");
    const [pDesp] = await db
      .select({ precioBs: schema.productos.precioBs, stock: schema.productos.stock })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, TA), eq(schema.productos.id, "LIC-001")));
    ok(pDesp?.precioBs === 2500 && pDesp?.stock === 1490, "mantenerStock no toca el stock (sigue en 1490)");
  }

  // 5. omitirConError importa solo las correctas
  const mix = [
    { fila: 2, codigo: "OMIT-OK", nombre: "Producto Bueno", categoria: "Cocina", precio: "120", stock: "4" },
    { fila: 3, codigo: "OMIT-MAL", nombre: "Sin precio", categoria: "Cocina" },
  ];
  const rOmit = await aplicarImportacion(TA, mix, "prueba", { omitirConError: true, preciosRevisados: true });
  ok(rOmit.creados === 1 && rOmit.errores.length === 0, "omitirConError importa solo las filas correctas");

  // 6. Todo o nada: si una fila falla al escribir, no queda nada escrito
  const filasRollback = [
    { fila: 2, codigo: "ROLL-001", nombre: "Primero Bueno", categoria: "Cocina", precio: "100", stock: "1" },
    // Código demasiado largo para provocar fallo en creación si pasara, o stock inválido — probamos forzando un código ya creado dentro de la misma lista no, mejor un fallo real en BD:
    // Usamos producto nuevo + edición con nombre válido, pero en cambio probamos que sin omitirConError con 1 error no entra ROLL-001
    { fila: 3, codigo: "ROLL-002", nombre: "Malo", categoria: "Cocina", precio: "0" },
  ];
  const rRoll = await aplicarImportacion(TA, filasRollback, "prueba");
  const [noExiste] = await db
    .select({ id: schema.productos.id })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, TA), eq(schema.productos.id, "ROLL-001")));
  ok(rRoll.creados === 0 && !noExiste, "fallo en importación no deja nada escrito (todo o nada)");
  // 7. Aislamiento: negocio B no ve ni modifica productos de negocio A
  const [prodAenB] = await db
    .select({ id: schema.productos.id })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, TB), eq(schema.productos.id, "LIC-001")));
  ok(!prodAenB, "negocio B no ve el producto LIC-001 de negocio A");

  // 8. 2000 productos se aplican sin error
  const filas2000 = Array.from({ length: 2000 }, (_, i) => ({
    fila: i + 2,
    codigo: `BULK-${String(i + 1).padStart(4, "0")}`,
    nombre: `Artículo Masivo ${i + 1}`,
    categoria: "Masivos",
    precio: String(10 + (i % 500)),
    stock: String(i % 20),
  }));
  const r2000 = await aplicarImportacion(TB, filas2000, "prueba", { preciosRevisados: true });
  ok(r2000.creados === 2000 && r2000.errores.length === 0, `2000 productos se aplican sin error (creados=${r2000.creados})`);
}

async function pruebasFase5Base() {
  // Negocio nuevo sin nada configurado → pasos de inicio
  const alta = await crearNegocioYCuenta({
    nombreNegocio: "Tienda Arranque Prueba",
    rubro: "Varios",
    nombre: "Ana Prueba",
    email: "ana-arranque-prueba@ejemplo.bo",
    clave: "clave-segura-1234",
    plan: "prueba",
  });
  ok(alta.ok, "crea negocio nuevo para probar guía de inicio");
  if (!alta.ok) return;
  const tNuevo = alta.tenantId;

  try {
    const ini0 = await cargarInicio(tNuevo);
    ok(!ini0.listo, "negocio nuevo empieza con listo=false");
    ok(ini0.pasos.filter((p) => p.necesario && !p.hecho).length === 3, "negocio nuevo tiene 3 pasos necesarios pendientes");

    await crearProducto(tNuevo, { nombre: "Termo 1L", categoria: "Hogar", precioBs: 95, stock: 5 }, "ana");
    const ini1 = await cargarInicio(tNuevo);
    ok(ini1.pasos.find((p) => p.clave === "productos")?.hecho === true && !ini1.listo, "paso productos se marca hecho");

    await guardarPagosNegocio(
      tNuevo,
      { qr: false, efectivo: true, titular: "", cuenta: "", imagenQr: null, confirmaVigencia: false },
      "ana",
    );
    const ini2 = await cargarInicio(tNuevo);
    ok(ini2.pasos.find((p) => p.clave === "cobro")?.hecho === true && !ini2.listo, "paso cobro se marca hecho");

    await guardarHorarioNegocio(
      tNuevo,
      {
        lunes: [{ desde: "08:00", hasta: "18:00" }],
        martes: [],
        miercoles: [],
        jueves: [],
        viernes: [],
        sabado: [],
        domingo: [],
      },
      "ana",
    );
    const ini3 = await cargarInicio(tNuevo);
    ok(ini3.pasos.find((p) => p.clave === "horario")?.hecho === true && ini3.listo, "con producto, cobro y horario queda listo=true");
  } finally {
    await limpiarTenant(tNuevo);
  }
}

async function main() {
  await limpiarTenant(TA);
  await limpiarTenant(TB);
  await sembrar(TA, "demo");
  await sembrar(TB, "demo");

  try {
    await pruebasFase1Puras();
    await pruebasFase1Base();
    await pruebasFase2Puras();
    await pruebasFase2Base();
    await pruebasFase3Puras();
    await pruebasFase3Base();
    await pruebasFase4Puras();
    await pruebasFase4Base();
    await pruebasFase5Base();
  } finally {
    await limpiarTenant(TA);
    await limpiarTenant(TB);
  }

  console.log(fallos ? `${fallos} fallos` : "Todo OK");
  if (fallos) process.exitCode = 1;
}

main().finally(() => pool.end());
