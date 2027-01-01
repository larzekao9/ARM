/**
 * Casos de dinero, stock y avisos que HOY fallan. Punto de partida de `scripts/prueba-correcciones.ts`.
 * Solo en una base TEMPORAL y migrada, nunca en `nova`:
 *   createdb nova_repro && (cd arm && DATABASE_URL=postgresql://localhost:5432/nova_repro npx drizzle-kit migrate)
 *   DATABASE_URL=postgresql://localhost:5432/nova_repro npx tsx plan-final/reproducir.ts ; dropdb nova_repro
 */
import { and, eq, sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import { leerExcel, planearImportacion } from "../arm/src/casos-de-uso/excel-inventario";
import { cargarHoy } from "../arm/src/controllers/hoy";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { configurarDestino, enviarPendientes } from "../arm/src/models/eventos-salida";
import { aprobarComprobante, rechazarComprobante } from "../arm/src/models/pagos";
import {
  aprobarDevolucion, cancelarPedido, crearEnvio, crearPedidoDe, liberarReservasVencidas, marcarEnvioEntregado, recibirDevolucion, registrarReembolso, solicitarDevolucion,
} from "../arm/src/models/pedidos";
import { anularVenta } from "../arm/src/models/ventas";

const base = (process.env.DATABASE_URL ?? "").split("/").pop() ?? "";
if (!base || base === "nova" || base === "nova_agente") { console.error("Use una base temporal, nunca la del dueño."); process.exit(2); }

const T = "demo-repro", U = "repro@test", P = "REP-1";
let op = 0, fallos = 0;
const ok = (c: boolean, m: string, x: unknown = "") => { console.log(`${c ? "✅" : "❌"} ${m}${c ? "" : ` → ${JSON.stringify(x)}`}`); if (!c) fallos++; };
const stock = async () => (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, T), eq(schema.productos.id, P))))[0].stock;
const ped = async (c: string) => (await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, T), eq(schema.pedidos.codigo, c))))[0];
const comprobante = async (c: string) =>
  (await db.insert(schema.comprobantes).values({ tenantId: T, pedidoCodigo: c, resourceId: "wa:+59170000099", imagenRef: "x", imagenMime: "image/png", montoBs: 1, nroOperacion: `R${++op}`, validaciones: {} as never }).returning({ id: schema.comprobantes.id }))[0].id;
const nuevo = async (n = 2) => (await crearPedidoDe(T, { resourceId: `wa:+5917${String(1000000 + ++op)}`, tipoEntrega: "recojo", items: [{ productoId: P, cantidad: n }] } as never)).codigo;
const pagado = async (n = 2) => { const c = await nuevo(n); const r = await aprobarComprobante(T, await comprobante(c), U); if (!r.ok) throw new Error(r.motivo); return c; };
const enHoy = async (c: string) => (await cargarHoy(T)).leToca.some((x) => x.codigo === c);
const cancelar = (c: string) => cancelarPedido(T, { codigo: c, motivo: "prueba", usuario: U });

async function main() {
  await sembrar(T, "demo");
  await crearProducto(T, { id: P, nombre: "Producto de prueba", categoria: "Prueba", precioBs: 38, stock: 1000 }, U);

  { const a = await stock(), c = await pagado(); const [v] = await db.select().from(schema.ventas).where(and(eq(schema.ventas.tenantId, T), eq(schema.ventas.pedidoCodigo, c)));
    const r = await anularVenta(T, v.codigo, { motivo: "prueba", usuario: U }); await cancelar(c); const f = await stock();
    ok(!r.ok && f === a, "A1 anular la venta de un pedido se rechaza y el stock cuadra", { anulo: r.ok, antes: a, despues: f }); }
  { const a = await stock(), c = await pagado(3); const d = await solicitarDevolucion(T, { pedidoCodigo: c, motivo: "m", items: [{ productoId: P, cantidad: 1 }] });
    if (d.ok) { await aprobarDevolucion(T, d.devolucionId, U); await recibirDevolucion(T, d.devolucionId, U, true); } await cancelar(c); const f = await stock();
    ok(f === a, "A2 devolver una unidad y cancelar no duplica stock", { antes: a, despues: f }); }
  { const a = await stock(), c = await pagado(); await cancelar(c); const d = await solicitarDevolucion(T, { pedidoCodigo: c, motivo: "m", items: [{ productoId: P, cantidad: 2 }] });
    if (d.ok) { await aprobarDevolucion(T, d.devolucionId, U); await recibirDevolucion(T, d.devolucionId, U, true); } const f = await stock();
    ok(!d.ok && f === a, "A3 no se acepta la devolución de un pedido cancelado", { aceptada: d.ok, antes: a, despues: f }); }
  { const c = await pagado(); await registrarReembolso(T, { pedidoCodigo: c, montoBs: 1, metodo: "qr", usuario: U }); const p = await ped(c);
    ok(p.pagoEstado === "pagado", "A4 un reembolso parcial deja el pago en «pagado»", p.pagoEstado);
    await registrarReembolso(T, { pedidoCodigo: c, montoBs: 75, metodo: "qr", usuario: U });
    ok((await ped(c)).pagoEstado === "reembolsado", "A4 al completar el total pasa a «reembolsado»");
    ok(await enHoy(c), "A5 reembolsado sin cancelar aparece en Hoy (su stock sigue apartado)"); }
  { const c = await pagado(); await cancelar(c); ok(await enHoy(c), "A6 cancelar un pedido pagado deja en Hoy «devolver el dinero»"); }
  { const c = await nuevo(), x = await comprobante(c), y = await comprobante(c); await aprobarComprobante(T, x, U); const r = await aprobarComprobante(T, y, U);
    ok(!r.ok, "A7 no se aprueba un segundo comprobante de un pedido ya pagado", r); }
  { let choques = 0; for (let i = 0; i < 20; i++) { const c = await nuevo(1), k = await comprobante(c);
      for (const r of await Promise.allSettled([i % 2 ? aprobarComprobante(T, k, U) : rechazarComprobante(T, k, U, "no llegó"), cancelar(c)])) if (r.status === "rejected") choques++; }
    ok(choques === 0, "A8 revisar un pago y cancelar a la vez nunca da error (20 veces)", { choques }); }
  { let sin = 0; for (let i = 0; i < 10; i++) { const c = await pagado(2), ids: number[] = [];
      for (let j = 0; j < 2; j++) { const e = await crearEnvio(T, { pedidoCodigo: c, transportista: "t", items: [{ productoId: P, cantidad: 1 }], usuario: U }); if (e.ok) ids.push(e.envioId); }
      await Promise.all(ids.map((id) => marcarEnvioEntregado(T, id, U))); if ((await ped(c)).entregaEstado !== "entregado") sin++; }
    ok(sin === 0, "A9 entregar dos envíos a la vez completa el pedido (10 veces)", { sinCompletar: sin }); }
  { const c = await pagado(); await db.insert(schema.cotizacionesEnvio).values({ tenantId: T, pedidoCodigo: c, estado: "aceptada" }); await cancelar(c);
    const [q] = await db.select().from(schema.cotizacionesEnvio).where(and(eq(schema.cotizacionesEnvio.tenantId, T), eq(schema.cotizacionesEnvio.pedidoCodigo, c)));
    ok(q.estado === "cancelada", "A10 cancelar cierra la cotización de envío", q.estado); }
  { const c = await nuevo(); await rechazarComprobante(T, await comprobante(c), U, "no llegó"); await db.execute(sql`update pedidos set creado = now() - interval '30 hours' where tenant_id = ${T} and codigo = ${c}`);
    await db.execute(sql`update pedidos set pago_estado = 'rechazado' where tenant_id = ${T} and codigo = ${c}`); await liberarReservasVencidas(T);
    ok((await ped(c)).pedidoEstado !== "cancelado", "B1 un pago rechazado hace un minuto no vence por la hora de creación"); }
  { const envia = (f: (b: { tipo: string }) => number) => async (_: string, i: RequestInit) => new Response("", { status: f(JSON.parse(String(i.body))) });
    await configurarDestino(T, { url: "http://127.0.0.1:9/", secreto: "x".repeat(20) }); await enviarPendientes({ limite: 500, fetchFn: envia(() => 200) });
    const c = await pagado(); await cancelar(c); const orden: string[] = []; let n = 0; const f = envia((b) => { if (n++ === 0) return 500; orden.push(b.tipo); return 200; });
    for (const h of [0, 1, 2, 3]) await enviarPendientes({ fetchFn: f, ahora: new Date(Date.now() + h * 3_600_000) });
    ok(orden.join() === "pago_aprobado,pedido_cancelado", "B2 los avisos de un pedido llegan en orden", orden); }
  { const l = new ExcelJS.Workbook(), h = l.addWorksheet("Productos"); h.addRow(["Nombre", "Precio", "Cantidad"]); h.addRow(["Cable A", 33.333, 5]); h.addRow(["Cable B", 12.5, 1.234]); h.addRow(["Cable C", "2.490", 5]);
    const r = await leerExcel((await l.xlsx.writeBuffer()) as ArrayBuffer); const p = r.ok ? await planearImportacion(T, r.filas) : null;
    ok(!!p && p.filasConError.length === 2 && p.acciones.length === 1 && p.acciones[0].nuevo?.precioBs === 2490, "C1 un número de Excel con 3 decimales es un error, no miles", p?.acciones.map((a) => [a.nombre, a.nuevo?.precioBs, a.nuevo?.stock])); }
  { const [m] = (await db.execute(sql`select coalesce(sum(cantidad),0)::int s from movimientos_stock where tenant_id = ${T} and producto_id = ${P}`)).rows as Array<{ s: number }>;
    ok(m.s === (await stock()), "la suma de movimientos coincide con el stock", m); }
  await pool.end();
  console.log(fallos ? `\n${fallos} fallos` : "\nTODO OK");
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
