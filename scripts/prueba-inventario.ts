// Prueba (sin modelo) del INVENTARIO: libro de movimientos, entradas/salidas/conteo, vencimiento de reservas y productos descontinuados.
// Uso: npm run prueba:inventario
import { ContextoTurno as RequestContext, crearPedido } from "./_pedido";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { leerCatalogo } from "../arm/src/models/datos";
import { ajustarStock, leerInventario, leerMovimientos } from "../arm/src/models/inventario";
import { liberarReservasVencidas } from "../arm/src/models/pedidos";
import { fijarActivo } from "../arm/src/models/catalogo";

const TENANT = "demo-inventario";
const ctx = (resourceId: string) => {
  const requestContext = new RequestContext();
  requestContext.set("tenantId", TENANT);
  requestContext.set("entregaDicha", true);
  return { requestContext, agent: { resourceId, threadId: "hilo" } };
};
const pedir = (cliente: string, items: Array<{ productoId: string; cantidad: number }>) => (crearPedido as any).execute({ items, tipoEntrega: "recojo" }, ctx(cliente));
const stockDe = async (id: string) => (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, id))))[0].stock;
const movs = (id: string) => leerMovimientos(TENANT, { productoId: id, limite: 50 });

let fallos = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "✅" : "❌"} ${msg}`); if (!cond) fallos++; };

async function main() {
  await sembrar(TENANT, "demo");
  const P = "PL-001";
  const s0 = await stockDe(P);

  // ---------- entradas, salidas y conteo ----------
  const e = await ajustarStock(TENANT, P, "entrada", 10, "marta@x", "llegó pedido del proveedor");
  ok(e.ok && e.stockDespues === s0 + 10 && (await stockDe(P)) === s0 + 10, `entrada +10: ${s0} → ${s0 + 10}`);
  const sal = await ajustarStock(TENANT, P, "salida", 3, "marta@x", "venta en tienda");
  ok(sal.ok && (await stockDe(P)) === s0 + 7, "salida -3 (venta en tienda)");
  const demasiado = await ajustarStock(TENANT, P, "salida", 9999, "marta@x", "error");
  ok(!demasiado.ok && demasiado.motivo === "stock_insuficiente" && (await stockDe(P)) === s0 + 7, "no se puede sacar más de lo que hay (el stock no cambia)");
  const sinMotivo = await ajustarStock(TENANT, P, "salida", 1, "marta@x");
  ok(!sinMotivo.ok && sinMotivo.motivo === "falta_motivo", "una salida sin motivo se rechaza");
  const conteo = await ajustarStock(TENANT, P, "ajuste", 4, "marta@x", "conteo físico del sábado");
  ok(conteo.ok && (await stockDe(P)) === 4, "conteo físico: el stock queda fijado en 4");
  ok(!(await ajustarStock(TENANT, P, "entrada", -5, "marta@x")).ok && !(await ajustarStock(TENANT, P, "entrada", 1.5, "marta@x")).ok && !(await ajustarStock(TENANT, P, "entrada", 0, "marta@x")).ok, "cantidades negativas, con decimales o cero se rechazan");
  ok(!(await ajustarStock(TENANT, "NO-EXISTE", "entrada", 1, "marta@x")).ok, "producto inexistente → rechazado");
  const otro = await ajustarStock("otro-negocio", P, "entrada", 5, "x");
  ok(!otro.ok && otro.motivo === "no_existe" && (await stockDe(P)) === 4, "un negocio NO puede tocar el stock de otro");
  let sinPersona = false;
  try { await ajustarStock(TENANT, P, "entrada", 1, "  "); } catch { sinPersona = true; }
  ok(sinPersona, "sin persona identificada no se ajusta nada");

  let h = await movs(P);
  ok(h.length === 3 && h[0].tipo === "ajuste" && h[0].stockDespues === 4 && h[0].usuario === "marta@x", "el historial guarda tipo, stock resultante y quién lo hizo");
  ok(h.map((m) => m.cantidad).join() === [(4 - (s0 + 7)), -3, 10].join(), "…con la cantidad con signo de cada movimiento");

  // ---------- 6 ajustes a la vez no pierden ninguno ----------
  await ajustarStock(TENANT, P, "ajuste", 100, "marta@x", "base");
  await Promise.all(Array.from({ length: 6 }, () => ajustarStock(TENANT, P, "entrada", 1, "marta@x", "paralelo")));
  ok((await stockDe(P)) === 106, "6 entradas simultáneas suman 6 (sin perder ninguna)");

  // ---------- los pedidos dejan movimientos ----------
  await ajustarStock(TENANT, P, "ajuste", 10, "marta@x", "base");
  const ped = await pedir("cli-1", [{ productoId: P, cantidad: 3 }]);
  ok(ped.ok && (await stockDe(P)) === 7, `pedido ${ped.codigo}: stock 10 → 7`);
  h = await movs(P);
  ok(h[0].tipo === "reserva" && h[0].cantidad === -3 && h[0].referencia === ped.codigo && h[0].stockDespues === 7, "el pedido deja un movimiento «reserva» con su código");
  const inv = (await leerInventario(TENANT)).find((f) => f.id === P)!;
  ok(inv.apartado === 3 && inv.stock === 7, "el inventario muestra 3 unidades apartadas en pedidos sin pagar");

  // Reemplazar el pedido: devuelve y vuelve a reservar
  const rep = await pedir("cli-1", [{ productoId: P, cantidad: 5 }]);
  ok(rep.ok && (await stockDe(P)) === 5, "pedido reemplazado: libera 3 y aparta 5 → stock 5");
  h = await movs(P);
  ok(h[1].tipo === "liberacion" && h[1].cantidad === 3 && h[1].referencia === ped.codigo, "…y el historial muestra la liberación del pedido viejo");

  // ---------- vencimiento de reservas ----------
  ok((await liberarReservasVencidas(TENANT, 24)).length === 0 && (await stockDe(P)) === 5, "un pedido reciente NO vence");
  await db.update(schema.pedidos).set({ creado: new Date(Date.now() - 30 * 3600_000) }).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, rep.codigo)));
  const venc = await liberarReservasVencidas(TENANT, 24);
  ok(venc.join() === rep.codigo && (await stockDe(P)) === 10, `pedido de hace 30 h sin pagar: se cancela y el stock vuelve (5 → 10)`);
  const [pe] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, rep.codigo)));
  ok(pe.pedidoEstado === "cancelado", "…el pedido queda «cancelado»");
  ok((await liberarReservasVencidas(TENANT, 24)).length === 0 && (await stockDe(P)) === 10, "repetirlo no devuelve el stock dos veces");
  h = await movs(P);
  ok(h[0].tipo === "liberacion" && /vencida/.test(h[0].motivo ?? ""), "el movimiento dice que fue por reserva vencida");

  // Un pedido con comprobante por validar NO vence aunque sea viejo
  const pv = await pedir("cli-2", [{ productoId: P, cantidad: 2 }]);
  await db.update(schema.pedidos).set({ pagoEstado: "por_validar", creado: new Date(Date.now() - 72 * 3600_000) }).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, pv.codigo)));
  ok((await liberarReservasVencidas(TENANT, 24)).length === 0 && (await stockDe(P)) === 8, "un pedido «por validar» (una persona lo está revisando) nunca vence");

  // ---------- descontinuar ----------
  ok((await leerCatalogo(TENANT)).some((p) => p.id === "PL-002"), "antes de descontinuar, el producto figura en el catálogo");
  ok(await fijarActivo(TENANT, "PL-002", false, "marta@x"), "descontinuar PL-002");
  ok(!(await leerCatalogo(TENANT)).some((p) => p.id === "PL-002"), "descontinuado: ya no figura en el catálogo");
  ok((await leerInventario(TENANT)).some((f) => f.id === "PL-002" && !f.activo), "…pero el inventario del panel sí lo muestra (como descontinuado)");
  const vendido = await pedir("cli-3", [{ productoId: "PL-002", cantidad: 1 }]);
  ok(vendido.ok === false, "no se puede crear un pedido de un producto descontinuado");
  ok(await fijarActivo(TENANT, "PL-002", true, "marta@x") && (await leerCatalogo(TENANT)).some((p) => p.id === "PL-002"), "reactivar lo devuelve al catálogo");
  ok(!(await fijarActivo("otro-negocio", "PL-002", false, "x")), "otro negocio no puede descontinuar productos ajenos");

  // Un producto descontinuado con pedidos viejos no rompe el pedido
  await fijarActivo(TENANT, P, false, "marta@x");
  const viejos = await db.select().from(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, TENANT), eq(schema.pedidoItems.productoId, P)));
  ok(viejos.length > 0, "los pedidos viejos siguen mostrando el producto descontinuado");

  // ---------- concurrencia: 6 clientes por la última unidad (nunca bajo 0) ----------
  await fijarActivo(TENANT, P, true, "marta@x");
  await ajustarStock(TENANT, P, "ajuste", 1, "marta@x", "última unidad");
  const carrera = await Promise.all(
    Array.from({ length: 6 }, (_, i) => pedir(`cli-carrera-${i}`, [{ productoId: P, cantidad: 1 }])),
  );
  const ganaron = carrera.filter((r) => r.ok).length;
  ok(ganaron === 1 && (await stockDe(P)) === 0, `6 clientes por la última unidad: solo gana 1 (ganaron=${ganaron}) y stock queda en 0`);

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
