/**
 * Prueba del módulo CATÁLOGO y casos de uso de alta/publicación (Fase 1 · plan-modulos-arm.md).
 * Comprueba:
 *  - Mismas reglas de validación (nombre, precio, categoría, mayoreo) en alta suelta, edición y borrador.
 *  - Carga inicial de stock delegada al inventario (movimiento `carga`; negocio sin stock → SIN_CONTROL_STOCK sin movimientos).
 *  - `descontinuarProducto` y `reactivarProducto` en catálogo.
 *  - Aislamiento estricto: otro negocio no ve, no edita, no descontinúa ni sube fotos sobre productos ajenos.
 */
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import {
  agregarABorrador,
  descontinuarProducto,
  editarProducto,
  fotosDeProductos,
  listarCategorias,
  reactivarProducto,
  subirFotoProducto,
  validarCodigoProducto,
  validarMayoreo,
  validarNombreProducto,
  validarPrecioBs,
} from "../arm/src/models/catalogo";
import { altaProducto, publicarBorrador } from "../arm/src/casos-de-uso/alta-producto";
import { leerCatalogo, SIN_CONTROL_STOCK } from "../arm/src/models/datos";
import { leerMovimientos } from "../arm/src/models/inventario";

const TA = "demo-cat-mod-a";
const TB = "demo-cat-mod-b";
const PNG_VALIDO = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

async function main() {
  // 1) Validaciones puras unificadas
  ok(!validarCodigoProducto("x").ok && validarCodigoProducto(" ab-01 ").ok, "código: exige 2..40 caracteres válidos y normaliza a mayúsculas");
  ok(!validarNombreProducto("A").ok && validarNombreProducto("  Taladro   Percutor ").ok, "nombre: exige mínimo 2 caracteres y limpia espacios");
  ok(!validarPrecioBs(0).ok && !validarPrecioBs(-10).ok && !validarPrecioBs(20_000_000).ok, "precio: rechaza 0, negativos y fuera de tope");
  const pOk = validarPrecioBs(129.996);
  ok(pOk.ok && pOk.valor === 130, "precio: redondea a 2 decimales");
  ok(!validarMayoreo(0).ok && !validarMayoreo(2.5).ok && !validarMayoreo(200_000).ok, "mayoreo: exige entero entre 1 y 100000");

  await sembrar(TA, "demo");
  await sembrar(TB, "demo");

  // 2) Alta suelta: aplica mismas validaciones y delega stock inicial al inventario
  const malNom = await altaProducto(TA, { id: "CM-01", nombre: "X", categoria: "Herramientas", precioBs: 50, stock: 2 }, "dueno@a");
  const malPre = await altaProducto(TA, { id: "CM-01", nombre: "Nivel láser", categoria: "Herramientas", precioBs: 0, stock: 2 }, "dueno@a");
  const malCat = await altaProducto(TA, { id: "CM-01", nombre: "Nivel láser", categoria: "   ", precioBs: 50, stock: 2 }, "dueno@a");
  const malMay = await altaProducto(TA, { id: "CM-01", nombre: "Nivel láser", categoria: "Herramientas", precioBs: 50, stock: 2, mayoreoDesdeUnidades: 0 }, "dueno@a");
  ok(!malNom.ok && !malPre.ok && !malCat.ok && !malMay.ok, "alta suelta rechaza nombre corto, precio 0, categoría vacía y mayoreo 0");

  const rAlta = await altaProducto(
    TA,
    { id: "cm-01", nombre: "Nivel láser 20m", categoria: "Medición", marca: "Bosch", precioBs: 349.99, stock: 8, stockMinimo: 2, mayoreoDesdeUnidades: 5 },
    "dueno@a",
  );
  ok(rAlta.ok && rAlta.id === "CM-01", "alta suelta crea CM-01 con validaciones unificadas");

  const movsAlta = await leerMovimientos(TA, { productoId: "CM-01" });
  ok(movsAlta.length === 1 && movsAlta[0].tipo === "carga" && movsAlta[0].cantidad === 8 && movsAlta[0].stockDespues === 8, "alta suelta registra movimiento inicial 'carga' vía inventario");

  // 3) Borrador aplica las MISMAS validaciones (omite nombre <2, precio <=0 o mayoreo inválido)
  await agregarABorrador(TA, null, [
    { nombre: "X", categoria: "Medición", marca: "", descripcion: "", precioBs: 20, stock: 3, mayoreoDesdeUnidades: 5, avisos: [] },
    { nombre: "Cinta métrica 5m", categoria: "Medición", marca: "Stanley", descripcion: "", precioBs: 45, stock: 12, mayoreoDesdeUnidades: 0, avisos: [] },
    { nombre: "Escuadra metálica 30cm", categoria: "Medición", marca: "Truper", descripcion: "", precioBs: 38.5, stock: 6, mayoreoDesdeUnidades: 4, avisos: [] },
  ]);
  const pub = await publicarBorrador(TA, 200);
  ok(pub.ok && pub.nuevos === 1 && pub.omitidos === 2, `publicarBorrador aplica mismas reglas: 1 válido, 2 omitidos (${JSON.stringify(pub)})`);

  // 4) Editar solo la categoría (antes fallaba por comprobar Object.keys antes de categoriaId)
  const edCat = await editarProducto(TA, "CM-01", { categoria: "Instrumentos Pro" }, "dueno@a");
  ok(edCat.ok && edCat.cambios.includes("categoriaId"), "editarProducto permite cambiar únicamente la categoría");
  const catsA = await listarCategorias(TA);
  ok(catsA.some((c) => c.nombre === "Instrumentos Pro"), "la categoría nueva aparece en listarCategorias de TA");

  // 5) Descontinuar y reactivar desde catálogo
  ok(await descontinuarProducto(TA, "CM-01", "dueno@a"), "descontinuarProducto marca activo=false");
  ok(!(await leerCatalogo(TA)).some((p) => p.id === "CM-01"), "producto descontinuado sale del catálogo activo");
  ok(await reactivarProducto(TA, "CM-01", "dueno@a"), "reactivarProducto devuelve activo=true");
  ok((await leerCatalogo(TA)).some((p) => p.id === "CM-01"), "producto reactivado vuelve al catálogo activo");

  // 6) Negocio sin control de stock: alta suelta pone SIN_CONTROL_STOCK y no crea movimientos
  const [negB] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, TB));
  const cfgSinStock = { ...(negB.config as Record<string, any>), inventario: { controla_stock: false } };
  await db.update(schema.negocios).set({ config: cfgSinStock }).where(eq(schema.negocios.tenantId, TB));
  const rSin = await altaProducto(TB, { id: "SS-01", nombre: "Servicio técnico", categoria: "Servicios", precioBs: 150, stock: 5 }, "dueno@b");
  const [prodSin] = await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TB), eq(schema.productos.id, "SS-01")));
  const movsSin = await leerMovimientos(TB, { productoId: "SS-01" });
  ok(rSin.ok && prodSin.stock === SIN_CONTROL_STOCK && movsSin.length === 0, "negocio sin control de stock: alta guarda SIN_CONTROL_STOCK y 0 movimientos");

  // 7) Aislamiento entre negocios: TB no ve, no edita, no descontinúa ni sube fotos a CM-01 de TA
  ok(!(await leerCatalogo(TB)).some((p) => p.id === "CM-01"), "aislamiento: TB no ve productos de TA");
  ok(!(await editarProducto(TB, "CM-01", { precioBs: 1 }, "dueno@b")).ok, "aislamiento: TB no puede editar CM-01 de TA");
  ok(!(await descontinuarProducto(TB, "CM-01", "dueno@b")), "aislamiento: TB no puede descontinuar CM-01 de TA");
  ok(!(await subirFotoProducto(TB, { productoId: "CM-01", bytes: PNG_VALIDO, usuario: "dueno@b" })).ok, "aislamiento: TB no puede subir foto a CM-01 de TA");
  ok((await fotosDeProductos(TB, ["CM-01"])).size === 0, "aislamiento: TB no ve fotos de productos de TA");

  if (fallos > 0) {
    console.log(`\n${fallos} fallo(s)`);
    process.exit(1);
  }
  console.log("\nTodo OK");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => pool.end());
