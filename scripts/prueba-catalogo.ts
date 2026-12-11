// Pruebas de borrador y publicación del catálogo (con base de datos). Uso: npm run prueba:catalogo
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { SIN_CONTROL_STOCK } from "../arm/src/models/datos";
import { actualizarBorrador, agregarABorrador, contarBorrador, descartarTodoElBorrador, listarBorrador } from "../arm/src/models/catalogo";
import { publicarBorrador } from "../arm/src/casos-de-uso/alta-producto";
import { importarArchivo } from "../arm/src/services/ia/importador";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

const csv = (filas: string[]) => Buffer.from(["Producto;Precio;Stock;Categoría", ...filas].join("\n"), "utf-8");
const productos = (t: string) => db.select().from(schema.productos).where(eq(schema.productos.tenantId, t)).orderBy(schema.productos.id);

async function limpiar(t: string) {
  for (const tabla of [schema.catalogoBorrador, schema.documentos, schema.productos, schema.auditoria, schema.cuentas, schema.contadoresPedido] as const) {
    await db.delete(tabla).where(eq((tabla as typeof schema.productos).tenantId, t));
  }
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, t));
}

async function main() {
  const mk = async (n: string) => {
    const r = await crearNegocioYCuenta({ nombreNegocio: n, rubro: "electrodomésticos", nombre: "Ana", email: `${n.replace(/\W/g, "")}-${Date.now()}@ejemplo.test`, clave: "clave-larga-123", plan: "prueba" });
    if (!r.ok) throw new Error(r.error);
    return r.tenantId;
  };
  const A = await mk("Tienda Uno");
  const B = await mk("Tienda Dos");

  try {
    // --- borrador ---
    const r = await importarArchivo(csv(["Licuadora;450;12;Cocina", "Refrigerador;3299;5;Línea blanca", "Plancha;;8;Hogar", "Ventilador;consultar;3;Hogar"]), "csv");
    ok((await agregarABorrador(A, null, r.items)) === 4 && (await contarBorrador(A)) === 4, "4 productos entran al borrador (nada llega aún a Nova)");
    ok((await productos(A)).length === 0, "antes de publicar, la tabla de productos sigue vacía");

    // --- publicar: omite los que no tienen precio ---
    const p1 = await publicarBorrador(A, 100);
    ok(p1.ok && p1.nuevos === 2 && p1.omitidos === 2, `publica 2 con precio y omite 2 sin precio (${JSON.stringify(p1)})`);
    const ps = await productos(A);
    ok(ps.map((p) => p.id).join() === "P-0001,P-0002", `ids correlativos: ${ps.map((p) => p.id).join()}`);
    ok(ps[0].stock === 12 && ps[0].precioBs === 450, "precio y stock del archivo llegan a productos");
    ok(ps[0].mayoreoDesdeUnidades === 5, "sin umbral de mayoreo en el archivo → usa el del negocio (5)");

    // --- las filas sin precio siguen pendientes y se corrigen ---
    const pend = await listarBorrador(A);
    ok(pend.length === 2 && pend.every((p) => (p.avisos as string[]).length > 0), "quedan 2 pendientes, con aviso (sin_precio / precio_ilegible)");
    const plancha = pend.find((p) => p.nombre === "Plancha")!;
    const ventilador = pend.find((p) => p.nombre === "Ventilador")!;
    const n = await actualizarBorrador(A, [
      { id: plancha.id, nombre: "Plancha a vapor", categoria: "Hogar", precio: "129,90", stock: "8", descartar: false },
      { id: ventilador.id, nombre: "Ventilador", categoria: "Hogar", precio: "abc", stock: "3", descartar: false },
    ]);
    ok(n === 2, "el dueño corrige filas en pantalla");
    const tras = await listarBorrador(A);
    ok(tras.find((p) => p.nombre === "Plancha a vapor")?.precioBs === 129.9, "«129,90» → 129.9");
    ok(tras.find((p) => p.nombre === "Ventilador")?.precioBs === null && (tras.find((p) => p.nombre === "Ventilador")!.avisos as string[]).includes("sin_precio"), "un precio inválido («abc») no se acepta: queda vacío y marcado");

    // --- aislamiento: el negocio B no puede tocar las filas de A ---
    ok((await actualizarBorrador(B, [{ id: plancha.id, nombre: "HACKEADO", categoria: "x", precio: "1", stock: "1", descartar: false }])) === 1, "(B intenta editar una fila de A…)");
    ok((await listarBorrador(A)).some((p) => p.nombre === "Plancha a vapor") && !(await listarBorrador(A)).some((p) => p.nombre === "HACKEADO"), "…pero la fila de A no cambió: cada negocio solo toca lo suyo");
    ok((await contarBorrador(B)) === 0, "el borrador de B sigue vacío");

    // --- reimportar el mismo producto actualiza, no duplica ---
    const r2 = await importarArchivo(csv(["licuadora ;520;20;Cocina", "Cafetera;289,90;4;Cocina", "Cafetera;299;4;Cocina"]), "csv");
    await descartarTodoElBorrador(A);
    await agregarABorrador(A, null, r2.items);
    const p2 = await publicarBorrador(A, 100);
    ok(p2.ok && p2.actualizados === 1 && p2.nuevos === 1, `reimportar: actualiza la licuadora y crea la cafetera (${JSON.stringify(p2)})`);
    const ps2 = await productos(A);
    ok(ps2.length === 3 && ps2.find((p) => p.nombre.startsWith("Licuadora"))?.precioBs === 520, "no hay duplicados y el precio nuevo (520) reemplazó al viejo");
    ok(ps2.find((p) => p.nombre === "Cafetera")?.precioBs === 299, "un producto repetido en el mismo archivo → queda el último precio (299)");

    // --- límite del plan ---
    const r3 = await importarArchivo(csv(["A1;1;1;x", "A2;2;1;x", "A3;3;1;x"]), "csv");
    await agregarABorrador(A, null, r3.items);
    const p3 = await publicarBorrador(A, 4);
    ok(!p3.ok && /plan permite/.test((p3 as { error: string }).error), "pasar el límite del plan → error claro");
    ok((await productos(A)).length === 3, "y no se publicó nada a medias");
    await descartarTodoElBorrador(A);

    // --- sin control de stock ---
    await db.update(schema.negocios).set({ config: { ...(((await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, B)))[0].config) as object), inventario: { controla_stock: false } } }).where(eq(schema.negocios.tenantId, B));
    await agregarABorrador(B, null, (await importarArchivo(csv(["Radio;80;7;Audio", "Parlante;120;;Audio"]), "csv")).items);
    const pb = await publicarBorrador(B, 100);
    const psb = await productos(B);
    ok(pb.ok && psb.every((p) => p.stock === SIN_CONTROL_STOCK), "negocio que no lleva stock → se publica sin cantidades (no se dirá 'hay 7')");
    ok((await productos(A)).every((p) => p.stock < SIN_CONTROL_STOCK), "el otro negocio sigue llevando su stock real");
  } finally {
    await limpiar(A);
    await limpiar(B);
  }
}

main()
  .catch((e) => { console.error("FALLÓ", e); fallos++; })
  .finally(async () => {
    await pool.end();
    console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
    process.exit(fallos === 0 ? 0 : 1);
  });
