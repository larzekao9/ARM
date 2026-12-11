// Prueba (sin modelo) de GESTIÓN: resumen de ventas, pedidos, clientes y edición del catálogo. Uso: npm run prueba:gestion
import { ContextoTurno as RequestContext, crearPedido } from "./_pedido";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { leerCatalogo } from "../arm/src/models/datos";
import { detalleDePedido, listarClientes, listarPedidos, resumenDeGestion } from "../arm/src/models/gestion";
import { editarProducto } from "../arm/src/models/catalogo";
import { registrarVentaDePedido } from "../arm/src/models/ventas";

const T = "demo-gestion";
const ctx = (resourceId: string) => {
  const requestContext = new RequestContext();
  requestContext.set("tenantId", T);
  requestContext.set("entregaDicha", true);
  return { requestContext, agent: { resourceId, threadId: "hilo" } };
};
const pedir = (cliente: string, items: Array<{ productoId: string; cantidad: number }>) => (crearPedido as any).execute({ items, tipoEntrega: "recojo" }, ctx(cliente));
const pagar = (codigo: string, hace = 0) =>
  db.transaction(async (tx) => {
    const fecha = new Date(Date.now() - hace * 86_400_000);
    await tx.update(schema.pedidos).set({ pagoEstado: "pagado", pedidoEstado: "confirmado", pagadoEn: fecha }).where(and(eq(schema.pedidos.tenantId, T), eq(schema.pedidos.codigo, codigo)));
    await registrarVentaDePedido(tx, T, { pedidoCodigo: codigo, usuario: "dueno", fecha });
  });

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

async function main() {
  await sembrar(T, "demo");
  const cat = await leerCatalogo(T);
  const [a, b] = [cat[0], cat[1]];

  const vacio = await resumenDeGestion(T);
  ok(vacio.ventas.total === 0 && vacio.ventas.pedidos === 0 && vacio.ventas.ticketPromedio === 0 && vacio.topProductos.length === 0, "negocio sin ventas: todo en cero (sin errores)");
  ok(vacio.porDia.length === 14 && vacio.porDia.every((d) => d.total === 0), "…y 14 días en cero para el gráfico");

  // 3 pedidos: 2 pagados (uno de hoy, uno de hace 3 días), 1 por cobrar
  const p1 = await pedir("cli-1", [{ productoId: a.id, cantidad: 2 }]);
  const p2 = await pedir("cli-2", [{ productoId: b.id, cantidad: 1 }]);
  const p3 = await pedir("cli-1", [{ productoId: b.id, cantidad: 3 }]); // reemplaza? mismo cliente sin pagar: reemplaza a p1
  ok(p1.ok && p2.ok && p3.ok, "se crearon los pedidos de ejemplo");
  await pagar(p3.codigo, 0);
  await pagar(p2.codigo, 3);
  const p4 = await pedir("cli-3", [{ productoId: a.id, cantidad: 1 }]);
  const r = await resumenDeGestion(T);
  const esperado = p3.total_bs + p2.total_bs;
  ok(r.ventas.total === esperado && r.ventas.pedidos === 2, `ventas = suma de pedidos PAGADOS (Bs ${esperado}); lo no pagado no cuenta`);
  ok(r.ventas.ticketPromedio === Math.round((esperado / 2) * 100) / 100, "ticket promedio = ventas / pedidos");
  ok(r.hoy.total === p3.total_bs && r.hoy.pedidos === 1, "«hoy» solo cuenta lo pagado hoy");
  ok(r.porCobrar.pedidos === 1 && r.porCobrar.total === p4.total_bs, "por cobrar = pedidos sin pagar o por validar");
  ok(r.porDia.reduce((s, d) => s + d.total, 0) === esperado && r.porDia.at(-1)!.total === p3.total_bs, "la serie por día suma las ventas y hoy es el último día");
  ok(r.topProductos[0].total >= r.topProductos.at(-1)!.total && r.topProductos.every((t) => t.unidades > 0), "top productos ordenado por monto");
  ok(r.pedidosPorEstado.pagado === 2 && r.pedidosPorEstado.pendiente === 1 && r.pedidosPorEstado.cancelado === 1, "conteo por estado (incluye el pedido reemplazado como cancelado)");
  ok(r.clientes.total === 2 && r.clientes.recurrentes === 0, "clientes con compras: 2, ninguno recurrente");
  ok((await resumenDeGestion(T, 2)).ventas.pedidos === 1, "con un período de 2 días la venta de hace 3 días no entra");
  const otro = await resumenDeGestion("otro-negocio");
  ok(otro.ventas.total === 0 && otro.catalogo.activos === 0, "otro negocio no ve estos números");

  // pedidos y clientes
  const todos = await listarPedidos(T);
  ok(todos.length === 4 && todos[0].codigo === p4.codigo, "listado de pedidos: el más nuevo primero");
  ok((await listarPedidos(T, { estado: "pagado" })).length === 2, "filtro por estado");
  ok((await listarPedidos(T, { q: p2.codigo })).length === 1 && (await listarPedidos(T, { q: "%" })).length === 0, "búsqueda por código (y el «%» no es comodín)");
  ok((await listarPedidos("otro-negocio")).length === 0, "otro negocio no ve mis pedidos");
  const det = await detalleDePedido(T, p2.codigo);
  ok(det?.items.length === 1 && det.pedido.totalBs === p2.total_bs, "detalle del pedido con sus productos");
  ok((await detalleDePedido("otro-negocio", p2.codigo)) === null, "el detalle no se ve desde otro negocio");
  const cls = await listarClientes(T);
  ok(cls[0].totalComprado >= cls[1].totalComprado && cls.find((c) => c.resourceId === "cli-1")?.compras === 1, "clientes ordenados por lo que más compraron");

  // edición del catálogo
  const precio0 = a.precio_bs;
  const e = await editarProducto(T, a.id, { precioBs: precio0 + 10, descripcion: "  Nueva   descripción \n corregida " }, "marta@x");
  const despues = (await leerCatalogo(T)).find((p) => p.id === a.id)!;
  ok(e.ok && e.cambios.includes("precioBs") && despues.precio_bs === precio0 + 10 && despues.descripcion === "Nueva descripción corregida", "editar precio y descripción (texto limpio)");
  const [aud] = await db.select().from(schema.auditoria).where(and(eq(schema.auditoria.tenantId, T), eq(schema.auditoria.accion, "producto_editado")));
  ok(!!aud && aud.quien === "marta@x", "la edición queda auditada con quién y qué cambió");
  const viejo = await detalleDePedido(T, p4.codigo);
  ok(viejo?.items[0].precioUnitarioBs === precio0, "los pedidos ya hechos conservan el precio con el que se vendieron");
  const nuevoPedido = await pedir("cli-9", [{ productoId: a.id, cantidad: 1 }]);
  ok(nuevoPedido.total_bs === precio0 + 10, "un pedido NUEVO usa el precio nuevo (lo calcula el código)");
  ok(!(await editarProducto(T, a.id, { precioBs: -5 }, "m@x")).ok && !(await editarProducto(T, a.id, { precioBs: NaN }, "m@x")).ok && !(await editarProducto(T, a.id, { precioBs: 0 }, "m@x")).ok, "precio negativo, cero o NaN se rechaza");
  ok(!(await editarProducto(T, a.id, { mayoreoDesdeUnidades: 0 }, "m@x")).ok && !(await editarProducto(T, a.id, { mayoreoDesdeUnidades: 2.5 }, "m@x")).ok, "mayoreo inválido se rechaza");
  ok(!(await editarProducto(T, a.id, { nombre: "x" }, "m@x")).ok && !(await editarProducto(T, a.id, {}, "m@x")).ok, "nombre muy corto o sin cambios se rechaza");
  ok(!(await editarProducto("otro-negocio", a.id, { precioBs: 1 }, "x")).ok && (await leerCatalogo(T)).find((p) => p.id === a.id)!.precio_bs === precio0 + 10, "otro negocio NO puede editar mis productos");
  const igual = await editarProducto(T, a.id, { precioBs: precio0 + 10 }, "m@x");
  ok(igual.ok && igual.cambios.length === 0, "guardar sin cambios no hace nada");
  let sinPersona = false;
  try { await editarProducto(T, a.id, { precioBs: 5 }, " "); } catch { sinPersona = true; }
  ok(sinPersona, "sin persona identificada no se edita nada");

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
