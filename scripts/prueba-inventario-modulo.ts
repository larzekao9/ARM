/**
 * PRUEBA DEL MÓDULO INVENTARIO (Fase 2 · docs/plan-modulos-arm.md §4).
 * Verifica:
 *  - API única de `arm/src/models/inventario/` (`reservar`, `liberar`, `descontar`, `reponer`, `ajustar`, `cargarInicial`, `fijarMinimo`, lecturas).
 *  - Regla única «sin control de stock → no se toca nada» (ni stock ni movimientos).
 *  - Cada cambio deja movimiento con tipo, cantidad con signo, stock resultante, referencia y usuario.
 *  - Concurrencia en `descontar`: 6 intentos por la última unidad → solo 1 gana, stock nunca baja de 0.
 *  - Aislamiento entre negocios.
 *
 * Uso: npm run prueba:inventario-modulo
 */
import { and, eq } from "drizzle-orm";
import { SIN_CONTROL_STOCK, StockInsuficiente } from "@nova/contrato";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import {
  ajustar,
  alertasStockBajo,
  cargarInicial,
  descontar,
  fijarMinimo,
  leerInventario,
  leerMovimientos,
  liberar,
  reponer,
  reservar,
} from "../arm/src/models/inventario";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";

const A = "demo-inv-mod-a";
const B = "demo-inv-mod-b";

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

const stockDe = async (tenantId: string, id: string) =>
  (await db.select({ stock: schema.productos.stock }).from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, id))))[0].stock;

async function main() {
  await sembrar(A, "demo");
  await sembrar(B, "demo");

  const P = "PL-001";

  // 1) Fijar base con `ajustar` y verificar `reservar` -> `liberar` -> `descontar` -> `reponer`
  const base = await ajustar(A, P, "ajuste", 10, "dueno@a", "stock inicial prueba");
  ok(base.ok && (await stockDe(A, P)) === 10, "ajustar fija stock base en 10");

  await db.transaction(async (tx) => {
    await reservar(tx, A, [{ productoId: P, cantidad: 4 }], { referencia: "P-9001", motivo: "pedido creado", usuario: "sistema" });
  });
  ok((await stockDe(A, P)) === 6, "reservar descuenta 4 (10 → 6)");
  let movs = await leerMovimientos(A, { productoId: P, limite: 10 });
  ok(
    movs[0].tipo === "reserva" && movs[0].cantidad === -4 && movs[0].stockDespues === 6 && movs[0].referencia === "P-9001" && movs[0].usuario === "sistema",
    "reservar registra movimiento con tipo, signo negativo, referencia y usuario",
  );

  const lib = await db.transaction((tx) =>
    liberar(tx, A, [{ productoId: P, cantidad: 4 }], { referencia: "P-9001", motivo: "cancelado", usuario: "dueno@a" }),
  );
  ok(lib.stockRestaurado && (await stockDe(A, P)) === 10, "liberar devuelve 4 (6 → 10)");
  movs = await leerMovimientos(A, { productoId: P, limite: 10 });
  ok(
    movs[0].tipo === "liberacion" && movs[0].cantidad === 4 && movs[0].stockDespues === 10 && movs[0].referencia === "P-9001" && movs[0].usuario === "dueno@a",
    "liberar registra movimiento con tipo, signo positivo, referencia y usuario",
  );

  await db.transaction(async (tx) => {
    await descontar(tx, A, [{ productoId: P, cantidad: 3 }], { referencia: "V-0001", motivo: "venta mostrador", usuario: "cajero@a" });
  });
  ok((await stockDe(A, P)) === 7, "descontar descuenta 3 (10 → 7)");
  movs = await leerMovimientos(A, { productoId: P, limite: 10 });
  ok(
    movs[0].tipo === "salida" && movs[0].cantidad === -3 && movs[0].stockDespues === 7 && movs[0].referencia === "V-0001" && movs[0].usuario === "cajero@a",
    "descontar registra movimiento 'salida' con signo negativo, referencia y usuario",
  );

  const rep = await db.transaction((tx) =>
    reponer(tx, A, [{ productoId: P, cantidad: 2 }], { referencia: "V-0001", motivo: "devolución recibida", usuario: "dueno@a" }),
  );
  ok(rep.stockRepuesto && (await stockDe(A, P)) === 9, "reponer devuelve 2 (7 → 9)");
  movs = await leerMovimientos(A, { productoId: P, limite: 10 });
  ok(
    movs[0].tipo === "entrada" && movs[0].cantidad === 2 && movs[0].stockDespues === 9 && movs[0].referencia === "V-0001" && movs[0].usuario === "dueno@a",
    "reponer registra movimiento 'entrada' con signo positivo, referencia y usuario",
  );

  // 2) fijarMinimo y alertasStockBajo
  ok(await fijarMinimo(A, P, 9, "dueno@a"), "fijarMinimo fija umbral en 9");
  const alertas = await alertasStockBajo(A);
  ok(alertas.some((x) => x.id === P && x.stock === 9 && x.stockMinimo === 9), "alertasStockBajo incluye producto en el umbral");

  // 3) Concurrencia en `descontar`: 6 intentos simultáneos por la última unidad
  await ajustar(A, P, "ajuste", 1, "dueno@a", "última unidad para carrera");
  const intentos = await Promise.allSettled(
    Array.from({ length: 6 }, (_, i) =>
      db.transaction((tx) =>
        descontar(tx, A, [{ productoId: P, cantidad: 1 }], { referencia: `V-CARRERA-${i}`, motivo: "venta paralela", usuario: "cajero@a" }),
      ),
    ),
  );
  const exitos = intentos.filter((r) => r.status === "fulfilled").length;
  const insuf = intentos.filter((r) => r.status === "rejected" && r.reason instanceof StockInsuficiente).length;
  ok(exitos === 1 && insuf === 5 && (await stockDe(A, P)) === 0, `concurrencia descontar: 1 éxito, 5 StockInsuficiente, stock=0`);

  // 4) Regla única: producto SIN control de stock no se toca en ninguna operación ni deja movimientos
  const [negB] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, B));
  const cfgSinStock = { ...(negB.config as Record<string, any>), inventario: { controla_stock: false } };
  await db.update(schema.negocios).set({ config: cfgSinStock }).where(eq(schema.negocios.tenantId, B));

  const altaSin = await crearProducto(B, { id: "INV-SIN-1", nombre: "Servicio sin stock", categoria: "Servicios", precioBs: 50, stock: 5 }, "dueno@b");
  ok(altaSin.ok && (await stockDe(B, "INV-SIN-1")) === SIN_CONTROL_STOCK, "producto en negocio sin control nace con SIN_CONTROL_STOCK");

  await db.transaction(async (tx) => {
    await reservar(tx, B, [{ productoId: "INV-SIN-1", cantidad: 10 }], { referencia: "P-B1", usuario: "sistema" });
    await liberar(tx, B, [{ productoId: "INV-SIN-1", cantidad: 10 }], { referencia: "P-B1", usuario: "sistema" });
    await descontar(tx, B, [{ productoId: "INV-SIN-1", cantidad: 10 }], { referencia: "V-B1", usuario: "dueno@b" });
    await reponer(tx, B, [{ productoId: "INV-SIN-1", cantidad: 10 }], { referencia: "V-B1", usuario: "dueno@b" });
  });
  const ajSin = await ajustar(B, "INV-SIN-1", "entrada", 5, "dueno@b", "intento");
  ok(!ajSin.ok && ajSin.motivo === "sin_control", "ajustar rechaza producto sin control de stock");
  ok((await stockDe(B, "INV-SIN-1")) === SIN_CONTROL_STOCK, "ninguna operación altera SIN_CONTROL_STOCK");
  const movsSin = await leerMovimientos(B, { productoId: "INV-SIN-1", limite: 20 });
  ok(movsSin.length === 0, "producto sin control de stock no registra movimientos");

  // 5) cargarInicial actualiza stock y registra movimiento `carga`
  const stockAntesC = await stockDe(A, P);
  await db.transaction(async (tx) => {
    await cargarInicial(tx, A, P, { stock: 15, stockAntes: stockAntesC, controlaStock: true, motivo: "carga de prueba", usuario: "dueno@a" });
  });
  ok((await stockDe(A, P)) === 15, "cargarInicial actualiza el stock a 15");
  movs = await leerMovimientos(A, { productoId: P, limite: 5 });
  ok(movs[0].tipo === "carga" && movs[0].cantidad === 15 - stockAntesC && movs[0].stockDespues === 15, "cargarInicial registra movimiento 'carga'");

  // 6) Aislamiento entre negocios: B no puede descontar ni leer inventario de A
  let falloAislamiento = false;
  try {
    await db.transaction((tx) => descontar(tx, B, [{ productoId: "INV-SOLO-A", cantidad: 1 }], { usuario: "dueno@b" }));
  } catch (e) {
    falloAislamiento = e instanceof StockInsuficiente;
  }
  ok(falloAislamiento, "descontar rechaza producto inexistente en el negocio");
  const invA = await leerInventario(A);
  ok(!invA.some((f) => f.id === "INV-SIN-1"), "leerInventario mantiene aislamiento entre negocios");

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
