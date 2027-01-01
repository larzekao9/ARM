/**
 * Suite de pruebas del Plan Técnico Final del ARM (`plan-final/PLAN.md`).
 * Usa los negocios `demo-corr-a` y `demo-corr-b` y limpia sus datos al terminar.
 * Uso: npm run prueba:correcciones (siempre contra una base temporal, nunca `nova`).
 */
import ExcelJS from "exceljs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import { leerExcel, planearImportacion } from "../arm/src/casos-de-uso/excel-inventario";
import { cargarHoy } from "../arm/src/controllers/hoy";
import { crearToken, huellaDeClave, verificarTokenActivo } from "../arm/src/controllers/sesion";
import { ejecutarIdempotente, hashParametros } from "../arm/src/models/api-arm";
import { cambiarClave, crearNegocioYCuenta, verificarCuenta } from "../arm/src/models/cuentas";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { configurarDestino, enviarPendientes } from "../arm/src/models/eventos-salida";
import { aprobarComprobante, rechazarComprobante } from "../arm/src/models/pagos";
import {
  aprobarDevolucion,
  cancelarPedido,
  cerrarTareaDevolucion,
  crearEnvio,
  crearPedidoDe,
  crearPedidoManual,
  liberarReservasVencidas,
  marcarEnvioEntregado,
  rechazarDevolucion,
  recibirDevolucion,
  registrarReembolso,
  solicitarDevolucion,
} from "../arm/src/models/pedidos";
import { anularVenta, registrarVentaMostrador, reporteVentas } from "../arm/src/models/ventas";
import { cambiosEnVivo, suscribirCambiosEnVivo } from "../arm/src/services/cambios-en-vivo";

const base = (process.env.DATABASE_URL ?? "").split("/").pop() ?? "";
if (!base || base === "nova" || base === "nova_agente") {
  console.error("Use una base temporal, nunca la del dueño.");
  process.exit(2);
}

const TA = "demo-corr-a";
const TB = "demo-corr-b";
const U = "corr@test";
const P = "CORR-1";

let op = 0;
let fallos = 0;

const ok = (cond: boolean, msg: string, extra?: unknown) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}${cond || extra === undefined ? "" : ` → ${JSON.stringify(extra)}`}`);
  if (!cond) fallos++;
};

const stock = async (tenantId = TA, prodId = P) =>
  (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, prodId))))[0].stock;

const sumaMovs = async (tenantId = TA, prodId = P) => {
  const [m] = (
    await db.execute(
      sql`select coalesce(sum(cantidad), 0)::int as s from movimientos_stock where tenant_id = ${tenantId} and producto_id = ${prodId}`,
    )
  ).rows as Array<{ s: number }>;
  return m.s;
};

const ped = async (codigo: string, tenantId = TA) =>
  (await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo))))[0];

const comprobante = async (codigo: string, tenantId = TA, montoBs = 76) =>
  (
    await db
      .insert(schema.comprobantes)
      .values({
        tenantId,
        pedidoCodigo: codigo,
        resourceId: "wa:+59170000099",
        imagenRef: "x",
        imagenMime: "image/png",
        montoBs,
        nroOperacion: `CORR-${++op}`,
        validaciones: {} as never,
      })
      .returning({ id: schema.comprobantes.id })
  )[0].id;

const nuevo = async (n = 2, tenantId = TA) =>
  (
    await crearPedidoDe(tenantId, {
      resourceId: `wa:+5917${String(2000000 + ++op)}`,
      tipoEntrega: "recojo",
      items: [{ productoId: P, cantidad: n }],
    } as never)
  ).codigo;

const pagado = async (n = 2, tenantId = TA) => {
  const c = await nuevo(n, tenantId);
  const r = await aprobarComprobante(tenantId, await comprobante(c, tenantId, n * 38), U);
  if (!r.ok) throw new Error(r.motivo);
  return c;
};

const cancelar = (codigo: string, tenantId = TA) => cancelarPedido(tenantId, { codigo, motivo: "prueba", usuario: U });

async function limpiar() {
  const tenants = [TA, TB];
  await db.delete(schema.ofertaCategorias).where(inArray(schema.ofertaCategorias.tenantId, tenants));
  await db.delete(schema.ofertaProductos).where(inArray(schema.ofertaProductos.tenantId, tenants));
  await db.delete(schema.ofertas).where(inArray(schema.ofertas.tenantId, tenants));
  await db.delete(schema.fragmentos).where(inArray(schema.fragmentos.tenantId, tenants));
  await db.delete(schema.fuentesConocimiento).where(inArray(schema.fuentesConocimiento.tenantId, tenants));
  await db.delete(schema.eventosSalida).where(inArray(schema.eventosSalida.tenantId, tenants));
  await db.delete(schema.destinosEventosArm).where(inArray(schema.destinosEventosArm.tenantId, tenants));
  await db.delete(schema.idempotenciaArm).where(inArray(schema.idempotenciaArm.tenantId, tenants));
  await db.delete(schema.tareasHumanas).where(inArray(schema.tareasHumanas.tenantId, tenants));
  await db.delete(schema.reembolsos).where(inArray(schema.reembolsos.tenantId, tenants));
  await db.delete(schema.devolucionLineas).where(inArray(schema.devolucionLineas.tenantId, tenants));
  await db.delete(schema.devoluciones).where(inArray(schema.devoluciones.tenantId, tenants));
  await db.delete(schema.envioLineas).where(inArray(schema.envioLineas.tenantId, tenants));
  await db.delete(schema.envios).where(inArray(schema.envios.tenantId, tenants));
  await db.delete(schema.cotizacionesEnvio).where(inArray(schema.cotizacionesEnvio.tenantId, tenants));
  await db.delete(schema.imagenesComprobante).where(inArray(schema.imagenesComprobante.tenantId, tenants));
  await db.delete(schema.comprobantes).where(inArray(schema.comprobantes.tenantId, tenants));
  await db.delete(schema.historialPedido).where(inArray(schema.historialPedido.tenantId, tenants));
  await db.delete(schema.ventaItems).where(inArray(schema.ventaItems.tenantId, tenants));
  await db.delete(schema.ventas).where(inArray(schema.ventas.tenantId, tenants));
  await db.delete(schema.pedidoItems).where(inArray(schema.pedidoItems.tenantId, tenants));
  await db.delete(schema.pedidos).where(inArray(schema.pedidos.tenantId, tenants));
  await db.delete(schema.movimientosStock).where(inArray(schema.movimientosStock.tenantId, tenants));
  await db.delete(schema.auditoria).where(inArray(schema.auditoria.tenantId, tenants));
  await db.delete(schema.imagenesProducto).where(inArray(schema.imagenesProducto.tenantId, tenants));
  await db.delete(schema.productos).where(inArray(schema.productos.tenantId, tenants));
  await db.delete(schema.categorias).where(inArray(schema.categorias.tenantId, tenants));
  await db.delete(schema.clientes).where(inArray(schema.clientes.tenantId, tenants));
  await db.delete(schema.cuentas).where(inArray(schema.cuentas.tenantId, tenants));
  await db.delete(schema.contadoresPedido).where(inArray(schema.contadoresPedido.tenantId, tenants));
  await db.delete(schema.contadoresVenta).where(inArray(schema.contadoresVenta.tenantId, tenants));
  await db.delete(schema.zonasEnvio).where(inArray(schema.zonasEnvio.tenantId, tenants));
  await db.delete(schema.negocios).where(inArray(schema.negocios.tenantId, tenants));
}

async function fase1() {
  // A1: No anular venta de pedido
  {
    const a = await stock();
    const c = await pagado();
    const [v] = await db.select().from(schema.ventas).where(and(eq(schema.ventas.tenantId, TA), eq(schema.ventas.pedidoCodigo, c)));
    const r = await anularVenta(TA, v.codigo, { motivo: "prueba", usuario: U });
    const rOtro = await anularVenta(TB, v.codigo, { motivo: "prueba", usuario: U });
    await cancelar(c);
    const f = await stock();
    ok(!r.ok && f === a && !rOtro.ok, "F1-A1 anular venta de pedido se rechaza y stock cuadra", { r, antes: a, despues: f });
    ok((await sumaMovs()) === f, "F1-A1 movimientos_stock coincide con stock");
  }

  // A2: Devolver 1 y cancelar no duplica stock
  {
    const a = await stock();
    const c = await pagado(3);
    const d = await solicitarDevolucion(TA, { pedidoCodigo: c, motivo: "roto", items: [{ productoId: P, cantidad: 1 }] });
    if (d.ok) {
      await aprobarDevolucion(TA, d.devolucionId, U);
      await recibirDevolucion(TA, d.devolucionId, U, true);
    }
    await cancelar(c);
    const f = await stock();
    ok(f === a, "F1-A2 devolver 1 y cancelar no duplica stock", { antes: a, despues: f });
    ok((await sumaMovs()) === f, "F1-A2 movimientos_stock coincide con stock");
  }

  // Devolución recibida SIN reintegro y luego cancelar → stock inicial menos lo perdido
  {
    const a = await stock();
    const c = await pagado(3);
    const d = await solicitarDevolucion(TA, { pedidoCodigo: c, motivo: "dañado", items: [{ productoId: P, cantidad: 1 }] });
    if (d.ok) {
      await aprobarDevolucion(TA, d.devolucionId, U);
      await recibirDevolucion(TA, d.devolucionId, U, false);
    }
    await cancelar(c);
    const f = await stock();
    ok(f === a - 1, "F1-A2b recibida sin reintegro y cancelar conserva la pérdida de 1 unidad", { antes: a, despues: f });
    ok((await sumaMovs()) === f, "F1-A2b movimientos_stock coincide con stock");
  }

  // A3: No se acepta devolución de pedido cancelado
  {
    const a = await stock();
    const c = await pagado();
    await cancelar(c);
    const d = await solicitarDevolucion(TA, { pedidoCodigo: c, motivo: "m", items: [{ productoId: P, cantidad: 2 }] });
    const f = await stock();
    ok(!d.ok && d.motivo === "pedido_no_elegible" && f === a, "F1-A3 no se acepta devolución de pedido cancelado", { d, antes: a, despues: f });
  }

  // A4 & A5: Reembolso parcial deja pagado; total pasa a reembolsado y sale en Hoy
  {
    const c = await pagado(); // 2 * 38 = 76
    const r1 = await registrarReembolso(TA, { pedidoCodigo: c, montoBs: 20, metodo: "qr", usuario: U });
    const p1 = await ped(c);
    ok(r1.ok && p1.pagoEstado === "pagado", "F1-A4 reembolso parcial deja pagoEstado en pagado", p1.pagoEstado);
    const rOtro = await registrarReembolso(TB, { pedidoCodigo: c, montoBs: 10, metodo: "qr", usuario: U });
    ok(!rOtro.ok, "F1-A4 otro negocio no puede reembolsar");
    const r2 = await registrarReembolso(TA, { pedidoCodigo: c, montoBs: 56, metodo: "qr", usuario: U });
    const p2 = await ped(c);
    ok(r2.ok && p2.pagoEstado === "reembolsado", "F1-A4 reembolso total pasa a reembolsado", p2.pagoEstado);
    const hoy = await cargarHoy(TA);
    const tar = hoy.leToca.find((x) => x.codigo === c);
    ok(!!tar && tar.paso.clave === "cancelar_reembolsado", "F1-A5 reembolsado sin cancelar aparece en Hoy como cancelar_reembolsado", tar?.paso);
  }

  // A6: Cancelar pedido pagado aparece en Hoy como devolver_dinero
  {
    const c = await pagado();
    await cancelar(c);
    const hoy = await cargarHoy(TA);
    const tar = hoy.leToca.find((x) => x.codigo === c);
    ok(!!tar && tar.paso.clave === "devolver_dinero", "F1-A6 cancelar pedido pagado aparece en Hoy como devolver_dinero", tar?.paso);
  }

  // A7 + A11 + 2.6: No se aprueba segundo comprobante; «pagó dos veces» crea tarea en Hoy, sobrevive a cancelar y desaparece al resolverla
  {
    const c = await nuevo();
    const x = await comprobante(c);
    const y = await comprobante(c);
    await aprobarComprobante(TA, x, U);
    const r = await aprobarComprobante(TA, y, U);
    const rOtro = await aprobarComprobante(TB, y, U);
    ok(!r.ok && r.motivo === "pedido_ya_pagado" && !rOtro.ok, "F1-A7 no se aprueba segundo comprobante de pedido ya pagado", r);

    const rej = await rechazarComprobante(TA, y, U, "Pago duplicado: se devolverá", { pagoRepetido: true });
    ok(rej.ok && !rej.avisado, "F1-A11 rechazar comprobante de pedido ya pagado devuelve avisado=false", rej);

    const hoy1 = await cargarHoy(TA);
    const tarea = hoy1.tareasDevolucion.find((t) => t.pedidoCodigo === c && t.detalle === "pago_repetido");
    ok(!!tarea, "F1-2.6 «pagó dos veces» crea tarea devolucion visible en Hoy");

    // Cancelar el pedido NO debe cerrar la tarea pago_repetido
    await cancelar(c);
    const hoy2 = await cargarHoy(TA);
    const sigue = hoy2.tareasDevolucion.find((t) => t.id === tarea?.id);
    ok(!!sigue, "F1-2.6 tarea pago_repetido sobrevive a cancelar el pedido");

    if (tarea) {
      const cOtro = await cerrarTareaDevolucion(TB, tarea.id, U);
      ok(!cOtro.ok, "F1-2.6 otro negocio no puede cerrar la tarea de devolución");
      const cOk = await cerrarTareaDevolucion(TA, tarea.id, U);
      ok(cOk.ok, "F1-2.6 cerrarTareaDevolucion resuelve la tarea");
      const hoy3 = await cargarHoy(TA);
      ok(!hoy3.tareasDevolucion.some((t) => t.id === tarea.id), "F1-2.6 tarea desaparece de Hoy al resolverla");
    }
  }

  // A8: Revisar pago y cancelar a la vez (20 veces)
  {
    let choques = 0;
    for (let i = 0; i < 20; i++) {
      const c = await nuevo(1);
      const k = await comprobante(c, TA, 38);
      const res = await Promise.allSettled([
        i % 2 ? aprobarComprobante(TA, k, U) : rechazarComprobante(TA, k, U, "no llegó"),
        cancelar(c),
      ]);
      for (const r of res) if (r.status === "rejected") choques++;
    }
    ok(choques === 0, "F1-A8 revisar pago y cancelar a la vez 20 veces sin choques", { choques });
  }

  // A9: Entregar dos envíos a la vez completa el pedido (20 veces)
  {
    let sin = 0;
    for (let i = 0; i < 20; i++) {
      const c = await pagado(2);
      const ids: number[] = [];
      for (let j = 0; j < 2; j++) {
        const e = await crearEnvio(TA, { pedidoCodigo: c, transportista: "t", items: [{ productoId: P, cantidad: 1 }], usuario: U });
        if (e.ok) ids.push(e.envioId);
      }
      await Promise.all(ids.map((id) => marcarEnvioEntregado(TA, id, U)));
      if ((await ped(c)).entregaEstado !== "entregado") sin++;
    }
    ok(sin === 0, "F1-A9 entregar dos envíos a la vez completa el pedido (20 veces)", { sinCompletar: sin });
  }

  // Cancelar y recibir devolución a la vez (20 veces)
  {
    let choques = 0;
    let malStock = 0;
    for (let i = 0; i < 20; i++) {
      const antes = await stock();
      const c = await pagado(2);
      const d = await solicitarDevolucion(TA, { pedidoCodigo: c, motivo: "defecto", items: [{ productoId: P, cantidad: 1 }] });
      if (!d.ok) throw new Error(d.mensaje);
      await aprobarDevolucion(TA, d.devolucionId, U);
      const res = await Promise.allSettled([cancelar(c), recibirDevolucion(TA, d.devolucionId, U, true)]);
      for (const r of res) if (r.status === "rejected") choques++;
      const despues = await stock();
      if (despues !== antes) malStock++;
    }
    ok(choques === 0 && malStock === 0, "F1-sim cancelar y recibir devolución a la vez 20 veces sin choques ni doble stock", { choques, malStock });
    ok((await sumaMovs()) === (await stock()), "F1-sim movimientos_stock coincide con stock");
  }

  // Dos reembolsos simultáneos que juntos pasan del total (20 veces: solo uno entra)
  {
    let fallosReem = 0;
    for (let i = 0; i < 20; i++) {
      const c = await pagado(2); // total 76
      const res = await Promise.all([
        registrarReembolso(TA, { pedidoCodigo: c, montoBs: 50, metodo: "qr", usuario: U }),
        registrarReembolso(TA, { pedidoCodigo: c, montoBs: 50, metodo: "qr", usuario: U }),
      ]);
      const exitos = res.filter((r) => r.ok).length;
      if (exitos !== 1) fallosReem++;
    }
    ok(fallosReem === 0, "F1-sim dos reembolsos simultáneos que exceden total: solo uno entra (20 veces)", { fallosReem });
  }

  // A10: Cancelar cierra cotización de envío (y deja pedida con deliveryYaPedido)
  {
    const c = await pagado();
    await db.insert(schema.cotizacionesEnvio).values({ tenantId: TA, pedidoCodigo: c, estado: "aceptada" });
    await cancelar(c);
    const [q] = await db
      .select()
      .from(schema.cotizacionesEnvio)
      .where(and(eq(schema.cotizacionesEnvio.tenantId, TA), eq(schema.cotizacionesEnvio.pedidoCodigo, c)));
    ok(q.estado === "cancelada", "F1-A10 cancelar cierra cotización aceptada", q.estado);

    // Otro negocio no puede cancelar, aprobar/rechazar devolución
    const c2 = await pagado();
    const d2 = await solicitarDevolucion(TA, { pedidoCodigo: c2, motivo: "x", items: [{ productoId: P, cantidad: 1 }] });
    const cOtro = await cancelar(c2, TB);
    const aOtro = d2.ok ? await aprobarDevolucion(TB, d2.devolucionId, U) : { ok: true };
    const rOtro = d2.ok ? await rechazarDevolucion(TB, d2.devolucionId, U, "no") : { ok: true };
    ok(!cOtro.ok && !aOtro.ok && !rOtro.ok, "F1-aislamiento otro negocio no puede cancelar ni revisar devoluciones");
  }
}

async function fase2() {
  // B1: Pago rechazado hace 1 minuto no vence por la hora de creación
  {
    const c = await nuevo();
    await rechazarComprobante(TA, await comprobante(c), U, "no llegó");
    await db.execute(sql`update pedidos set creado = now() - interval '30 hours' where tenant_id = ${TA} and codigo = ${c}`);
    await db.execute(sql`update pedidos set pago_estado = 'rechazado' where tenant_id = ${TA} and codigo = ${c}`);
    await liberarReservasVencidas(TA);
    ok((await ped(c)).pedidoEstado !== "cancelado", "F2-B1 pago rechazado hace un minuto no vence por hora de creación");
  }

  // Pedido pendiente vencido (> 24h) sí se libera; uno por_validar (> 24h) NO se libera
  {
    const cPend = await nuevo(1);
    const cVal = await nuevo(1);
    await comprobante(cVal, TA, 38);
    await db.execute(sql`update pedidos set pago_estado = 'por_validar', creado = now() - interval '30 hours' where tenant_id = ${TA} and codigo = ${cVal}`);
    await db.execute(sql`update pedidos set creado = now() - interval '30 hours' where tenant_id = ${TA} and codigo = ${cPend}`);
    const liberados = await liberarReservasVencidas(TA);
    ok(liberados.includes(cPend) && (await ped(cPend)).pedidoEstado === "cancelado", "F2-B3 pedido pendiente vencido se libera");
    ok(!liberados.includes(cVal) && (await ped(cVal)).pedidoEstado !== "cancelado", "F2-B3 pedido por_validar no se libera");
  }

  // Preparar destinos para pruebas de avisos
  const envia = (f: (b: { id: string; tipo: string; tenantId: string; pedidoCodigo: string | null }) => number | Promise<number>) =>
    async (_: string, i: RequestInit) => new Response("", { status: await f(JSON.parse(String(i.body))) });

  await configurarDestino(TA, { url: "http://127.0.0.1:9/", secreto: "x".repeat(20) });
  await configurarDestino(TB, { url: "http://127.0.0.1:9/", secreto: "y".repeat(20) });
  await enviarPendientes({ limite: 500, fetchFn: envia(() => 200) });

  // B2: Los avisos de un pedido llegan en orden cuando el primero falla
  {
    const c = await pagado();
    await cancelar(c);
    const orden: string[] = [];
    let n = 0;
    const f = envia((b) => {
      if (b.pedidoCodigo === c && n++ === 0) return 500;
      if (b.pedidoCodigo === c) orden.push(b.tipo);
      return 200;
    });
    for (const h of [0, 1, 2, 3]) {
      await enviarPendientes({ fetchFn: f, ahora: new Date(Date.now() + h * 3_600_000) });
    }
    ok(orden.join() === "pago_aprobado,pedido_cancelado", "F2-B2 los avisos de un pedido llegan en orden", orden);
  }

  // Otro pedido no se bloquea; un fallido no bloquea; pasadas 2h se desbloquea
  {
    const c1 = await pagado();
    await cancelar(c1);
    const c2 = await pagado();
    const entregados: string[] = [];
    // Hacer fallar el primer aviso de c1; c2 debe salir igual
    await enviarPendientes({
      fetchFn: envia((b) => {
        if (b.pedidoCodigo === c1 && b.tipo === "pago_aprobado") return 500;
        entregados.push(`${b.pedidoCodigo}:${b.tipo}`);
        return 200;
      }),
    });
    ok(entregados.includes(`${c2}:pago_aprobado`) && !entregados.includes(`${c1}:pedido_cancelado`), "F2-B2 otro pedido no se bloquea y el 2do de c1 espera", entregados);

    // Pasadas 2h (sin haber entregado pago_aprobado porque le subimos proximo_intento_en), pedido_cancelado de c1 se desbloquea
    const hace3h = new Date(Date.now() - 3 * 3_600_000);
    const futuro = new Date(Date.now() + 2 * 3_600_000);
    await db
      .update(schema.eventosSalida)
      .set({ creado: hace3h, proximoIntentoEn: futuro })
      .where(and(eq(schema.eventosSalida.tenantId, TA), eq(schema.eventosSalida.pedidoCodigo, c1), eq(schema.eventosSalida.tipo, "pago_aprobado")));
    const salioDespues: string[] = [];
    await enviarPendientes({
      fetchFn: envia((b) => {
        salioDespues.push(`${b.pedidoCodigo}:${b.tipo}`);
        return 200;
      }),
    });
    ok(salioDespues.includes(`${c1}:pedido_cancelado`), "F2-B2 tras 2 horas el bloqueo se levanta", salioDespues);

    // Un fallido no bloquea
    const c3 = await pagado();
    await cancelar(c3);
    await db
      .update(schema.eventosSalida)
      .set({ estado: "fallido" })
      .where(and(eq(schema.eventosSalida.tenantId, TA), eq(schema.eventosSalida.pedidoCodigo, c3), eq(schema.eventosSalida.tipo, "pago_aprobado")));
    const salioFallido: string[] = [];
    await enviarPendientes({
      fetchFn: envia((b) => {
        salioFallido.push(`${b.pedidoCodigo}:${b.tipo}`);
        return 200;
      }),
    });
    ok(salioFallido.includes(`${c3}:pedido_cancelado`), "F2-B2 un aviso fallido no bloquea al siguiente", salioFallido);

    // Limpiar el pendiente viejo de c1
    await db.update(schema.eventosSalida).set({ estado: "entregado" }).where(and(eq(schema.eventosSalida.tenantId, TA), eq(schema.eventosSalida.pedidoCodigo, c1)));
  }

  // 25 bloqueados en TA no impiden que salga el aviso de TB (con limite=20)
  {
    const base = Date.now();
    // 1 evento bloqueador en TA (pendiente, proximoIntentoEn en el futuro, creado reciente)
    await db.insert(schema.eventosSalida).values({
      id: `evt_blk_head_${++op}`,
      tenantId: TA,
      tipo: "pago_aprobado",
      pedidoCodigo: "P-BLK",
      creado: new Date(base - 60_000),
      proximoIntentoEn: new Date(base + 300_000),
      estado: "pendiente",
      datos: {},
    });
    // 25 eventos bloqueados detrás de él
    for (let i = 0; i < 25; i++) {
      await db.insert(schema.eventosSalida).values({
        id: `evt_blk_${i}_${++op}`,
        tenantId: TA,
        tipo: "pedido_cancelado",
        pedidoCodigo: "P-BLK",
        creado: new Date(base - 30_000 + i * 100),
        proximoIntentoEn: new Date(base - 10_000),
        estado: "pendiente",
        datos: {},
      });
    }
    // 1 evento listo en TB
    const idB = `evt_tb_ok_${++op}`;
    await db.insert(schema.eventosSalida).values({
      id: idB,
      tenantId: TB,
      tipo: "tienda_actualizada",
      pedidoCodigo: null,
      creado: new Date(base - 1_000),
      proximoIntentoEn: new Date(base - 1_000),
      estado: "pendiente",
      datos: {},
    });
    const enviados: string[] = [];
    await enviarPendientes({
      limite: 20,
      fetchFn: envia((b) => {
        enviados.push(b.id);
        return 200;
      }),
    });
    ok(enviados.includes(idB), "F2-B2 25 bloqueados no tapan el aviso de otro negocio", enviados);
    await db.delete(schema.eventosSalida).where(and(eq(schema.eventosSalida.tenantId, TA), eq(schema.eventosSalida.pedidoCodigo, "P-BLK")));
  }

  // Dos procesos a la vez no envían dos veces ni en desorden (20 repeticiones)
  {
    let mal = 0;
    for (let i = 0; i < 20; i++) {
      const c = await pagado(1);
      await cancelar(c);
      const vistos: string[] = [];
      const f = envia(async (b) => {
        if (b.pedidoCodigo === c) {
          await new Promise((r) => setTimeout(r, 5));
          vistos.push(b.tipo);
        }
        return 200;
      });
      await Promise.all([enviarPendientes({ fetchFn: f }), enviarPendientes({ fetchFn: f })]);
      if (vistos.join() !== "pago_aprobado,pedido_cancelado") mal++;
    }
    ok(mal === 0, "F2-sim dos procesos a la vez no envían dos veces ni en desorden (20 veces)", { mal });
  }

  // Un negocio lento no retrasa a otro
  {
    const idA = `evt_lento_a_${++op}`;
    const idB = `evt_rapido_b_${++op}`;
    const ahora = new Date();
    await db.insert(schema.eventosSalida).values([
      { id: idA, tenantId: TA, tipo: "tienda_actualizada", creado: new Date(ahora.getTime() - 2000), proximoIntentoEn: ahora, estado: "pendiente", datos: {} },
      { id: idB, tenantId: TB, tipo: "tienda_actualizada", creado: new Date(ahora.getTime() - 1000), proximoIntentoEn: ahora, estado: "pendiente", datos: {} },
    ]);
    let bTerminoAntesQueA = false;
    let aTermino = false;
    await enviarPendientes({
      fetchFn: envia(async (b) => {
        if (b.id === idA) {
          await new Promise((r) => setTimeout(r, 150));
          aTermino = true;
        } else if (b.id === idB) {
          if (!aTermino) bTerminoAntesQueA = true;
        }
        return 200;
      }),
    });
    ok(bTerminoAntesQueA, "F2-paralelo un negocio lento no retrasa a otro");
  }
}

async function fase4() {
  // C1: Números de Excel con 3 decimales son error, no miles; texto "2.490" sigue siendo 2490
  {
    const l = new ExcelJS.Workbook();
    const h = l.addWorksheet("Productos");
    h.addRow(["Nombre", "Precio", "Cantidad"]);
    h.addRow(["Cable A", 33.333, 5]);
    h.addRow(["Cable B", 12.5, 1.234]);
    h.addRow(["Cable C", "2.490", 5]);
    const r = await leerExcel((await l.xlsx.writeBuffer()) as ArrayBuffer);
    const p = r.ok ? await planearImportacion(TA, r.filas) : null;
    ok(
      !!p && p.filasConError.length === 2 && p.acciones.length === 1 && p.acciones[0].nuevo?.precioBs === 2490,
      "F4-C1 número de Excel con 3 decimales es error, no miles",
      p?.acciones.map((a) => [a.nombre, a.nuevo?.precioBs, a.nuevo?.stock]),
    );
    const errA = p?.filasConError.find((x) => x.producto === "Cable A")?.mensaje ?? "";
    ok(errA.includes("33,333") && errA.includes("33,33") && errA.includes("33333"), "F4-C1 mensaje claro para 3 decimales", errA);
  }

  // C3: Idempotencia en venta, pedido y reembolso (misma clave en paralelo y en fila, claves distintas, conflicto, otro negocio)
  {
    const claveV = "11111111-1111-4111-8111-111111111111";
    const paramsV = { usuario: U, metodoPago: "efectivo" as const, items: [{ productoId: P, cantidad: 1 }], descuentoBs: 0 };
    const hashV = hashParametros(paramsV);
    const runV = () =>
      ejecutarIdempotente(TA, claveV, "panel:venta", hashV, async () => {
        const r = await registrarVentaMostrador(TA, { items: paramsV.items, metodoPago: "efectivo", usuario: U, rol: "dueno" });
        return { statusHttp: r.ok ? 200 : 400, respuesta: r };
      });
    const rBase = await runV();
    const codigoBase = rBase.estado === "nuevo" || rBase.estado === "repetido" ? (rBase.respuesta as { codigo: string }).codigo : "";
    // 20 repeticiones simultáneas de venta idempotente
    let malIdem = 0;
    for (let i = 0; i < 20; i++) {
      const k = `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`;
      const run = () =>
        ejecutarIdempotente(TA, k, "panel:venta", hashV, async () => {
          const r = await registrarVentaMostrador(TA, { items: paramsV.items, metodoPago: "efectivo", usuario: U, rol: "dueno" });
          return { statusHttp: r.ok ? 200 : 400, respuesta: r };
        });
      const [a, b] = await Promise.all([run(), run()]);
      const c = await run();
      const cs = [a, b, c]
        .filter((x): x is { estado: "nuevo" | "repetido"; statusHttp: number; respuesta: { ok: true; codigo: string } } => x.estado === "nuevo" || x.estado === "repetido")
        .map((x) => x.respuesta.codigo);
      if (cs.length < 2 || new Set(cs).size !== 1 || c.estado !== "repetido") malIdem++;
    }
    ok(malIdem === 0, "F4-C3 venta idempotente simultánea 20 veces sin duplicar", { malIdem });

    // Misma clave con otros datos → conflicto_parametros
    const rConf = await ejecutarIdempotente(TA, claveV, "panel:venta", hashParametros({ ...paramsV, descuentoBs: 5 }), async () => ({ statusHttp: 200, respuesta: {} }));
    ok(rConf.estado === "conflicto_parametros", "F4-C3 misma clave con otros datos devuelve conflicto_parametros", rConf.estado);

    // Clave distinta → nueva venta
    const rDist = await ejecutarIdempotente(TA, "22222222-2222-4222-8222-222222222222", "panel:venta", hashV, async () => {
      const r = await registrarVentaMostrador(TA, { items: paramsV.items, metodoPago: "efectivo", usuario: U, rol: "dueno" });
      return { statusHttp: r.ok ? 200 : 400, respuesta: r };
    });
    ok(rDist.estado === "nuevo" && (rDist.respuesta as { codigo: string }).codigo !== codigoBase, "F4-C3 clave distinta registra otra venta");

    // Otro negocio con la misma clave no se mezcla
    await crearProducto(TB, { id: P, nombre: "Producto B", categoria: "Prueba", precioBs: 50, stock: 100 }, U);
    const rOtro = await ejecutarIdempotente(TB, claveV, "panel:venta", hashV, async () => {
      const r = await registrarVentaMostrador(TB, { items: paramsV.items, metodoPago: "efectivo", usuario: U, rol: "dueno" });
      return { statusHttp: r.ok ? 200 : 400, respuesta: r };
    });
    ok(rOtro.estado === "nuevo", "F4-C3 otro negocio con misma clave no se mezcla");

    // Pedido manual idempotente (en fila y paralelo)
    const claveP = "33333333-3333-4333-8333-333333333333";
    const hashP = hashParametros({ usuario: U, tipoEntrega: "recojo", items: [{ productoId: P, cantidad: 1 }] });
    const runP = () =>
      ejecutarIdempotente(TA, claveP, "panel:pedido", hashP, async () => {
        const r = await crearPedidoManual(TA, { tipoEntrega: "recojo", items: [{ productoId: P, cantidad: 1 }], usuario: U });
        return { statusHttp: r.ok ? 200 : 400, respuesta: r };
      });
    const [p1, p2] = await Promise.all([runP(), runP()]);
    const p3 = await runP();
    const codsP = [p1, p2, p3]
      .filter((x): x is { estado: "nuevo" | "repetido"; statusHttp: number; respuesta: { ok: true; pedido: { codigo: string } } } => x.estado === "nuevo" || x.estado === "repetido")
      .map((x) => x.respuesta.pedido.codigo);
    ok(codsP.length >= 2 && new Set(codsP).size === 1 && p3.estado === "repetido", "F4-C3 pedido manual idempotente deja un solo pedido");

    // Reembolso idempotente (en fila y paralelo)
    const cReem = await pagado(2); // total 76
    const claveR = "44444444-4444-4444-8444-444444444444";
    const hashR = hashParametros({ usuario: U, pedidoCodigo: cReem, montoBs: 20, metodo: "qr" });
    const runR = () =>
      ejecutarIdempotente(TA, claveR, "panel:reembolso", hashR, async () => {
        const r = await registrarReembolso(TA, { pedidoCodigo: cReem, montoBs: 20, metodo: "qr", usuario: U });
        return { statusHttp: r.ok ? 200 : 400, respuesta: r };
      });
    const [rm1, rm2] = await Promise.all([runR(), runR()]);
    const rm3 = await runR();
    const reems = await db
      .select()
      .from(schema.reembolsos)
      .where(and(eq(schema.reembolsos.tenantId, TA), eq(schema.reembolsos.pedidoCodigo, cReem)));
    ok(reems.length === 1 && rm3.estado === "repetido", "F4-C3 reembolso idempotente deja un solo reembolso", { count: reems.length, rm1: rm1.estado, rm2: rm2.estado, rm3: rm3.estado });
  }
}

async function fase5() {
  process.env.PANEL_SECRET ||= "s".repeat(40);
  const email = `dueno-f5-${Date.now()}@corr.test`;
  const clave1 = "ClaveInicial1234";
  const clave2 = "ClaveNuevaSegura5678";

  const alta = await crearNegocioYCuenta({
    nombreNegocio: "Tienda F5 Corr",
    rubro: "Prueba",
    nombre: "Dueño F5",
    email,
    clave: clave1,
    plan: "prueba",
  });
  ok(alta.ok, "F5 alta de cuenta de prueba");
  if (!alta.ok) return;
  const tenantF5 = alta.tenantId;

  try {
    // Cookie sin huella no entra en verificarTokenActivo
    const sinHuella = crearToken({ usuario: email, tenantId: tenantF5, rol: "dueno" });
    ok((await verificarTokenActivo(sinHuella)) === null, "F5-D2 cookie sin huella no entra");

    // Cookie con huella sí entra
    const tok1 = crearToken({ usuario: email, tenantId: tenantF5, rol: "dueno" }, huellaDeClave(alta.claveHash));
    const ses1 = await verificarTokenActivo(tok1);
    ok(ses1?.tenantId === tenantF5 && ses1.rol === "dueno", "F5-D2 cookie con huella es válida");

    // Clave actual equivocada no cambia nada
    const malActual = await cambiarClave(tenantF5, email, "clave-equivocada", clave2);
    ok(!malActual.ok && malActual.motivo === "actual_incorrecta", "F5-D1 clave actual equivocada se rechaza");
    ok((await verificarTokenActivo(tok1)) !== null, "F5-D1 sesión sigue válida tras intento fallido");

    // Otro negocio no puede cambiar la clave de esta cuenta
    const otroNeg = await cambiarClave(TB, email, clave1, clave2);
    ok(!otroNeg.ok, "F5-D1 otro negocio no puede cambiar clave ajena");

    // Cambiar clave corta la sesión anterior y mantiene la nueva
    const okCambio = await cambiarClave(tenantF5, email, clave1, clave2);
    ok(okCambio.ok, "F5-D1 cambiarClave con datos válidos funciona");
    if (okCambio.ok) {
      ok((await verificarTokenActivo(tok1)) === null, "F5-D2 cambiar la clave corta la sesión anterior");
      const tok2 = crearToken({ usuario: email, tenantId: tenantF5, rol: "dueno" }, huellaDeClave(okCambio.claveHash));
      ok((await verificarTokenActivo(tok2))?.tenantId === tenantF5, "F5-D2 la sesión nueva sigue activa");
      ok((await verificarCuenta(email, clave2)) !== null && (await verificarCuenta(email, clave1)) === null, "F5-D1 nueva clave entra y anterior ya no");

      // Auditoría no contiene la clave ni su hash
      const auds = await db
        .select()
        .from(schema.auditoria)
        .where(and(eq(schema.auditoria.tenantId, tenantF5), eq(schema.auditoria.accion, "clave_cambiada")));
      const textoAud = JSON.stringify(auds);
      ok(
        auds.length === 1 && !textoAud.includes(clave1) && !textoAud.includes(clave2) && !textoAud.includes("scrypt$"),
        "F5-D1 la auditoría registra clave_cambiada sin exponer clave ni hash",
      );

      // Borrar la cuenta corta la sesión
      await db.delete(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantF5));
      ok((await verificarTokenActivo(tok2)) === null, "F5-D2 borrar la cuenta corta la sesión");
    }
  } finally {
    await db.delete(schema.auditoria).where(eq(schema.auditoria.tenantId, tenantF5));
    await db.delete(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantF5));
    await db.delete(schema.contadoresPedido).where(eq(schema.contadoresPedido.tenantId, tenantF5));
    await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantF5));
  }
}

async function fase6() {
  // E1: Las relaciones compuestas rechazan datos cruzados de otro negocio
  {
    const [catB] = await db.select().from(schema.categorias).where(eq(schema.categorias.tenantId, TB)).limit(1);
    const rechaza = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return false;
      } catch {
        return true;
      }
    };

    // 1. productos → categorias cruzada
    const r1 = await rechaza(() =>
      db.insert(schema.productos).values({
        tenantId: TA,
        id: "X-CRUZ",
        nombre: "Cruzado",
        categoriaId: catB.id,
        marca: "",
        descripcion: "",
        precioBs: 10,
        stock: 1,
        mayoreoDesdeUnidades: 5,
      }),
    );

    // 2. oferta_categorias → categorias cruzada
    const [ofA] = await db
      .insert(schema.ofertas)
      .values({ tenantId: TA, nombre: "Of F6", tipo: "porcentaje", valor: 10, alcance: "categoria", inicia: new Date() })
      .returning({ id: schema.ofertas.id });
    const r2 = await rechaza(() =>
      db.insert(schema.ofertaCategorias).values({ tenantId: TA, ofertaId: ofA.id, categoriaId: catB.id }),
    );

    // 3. fragmentos → fuentes_conocimiento cruzada
    const [fuenteB] = await db
      .insert(schema.fuentesConocimiento)
      .values({ tenantId: TB, titulo: "Pol B" })
      .returning({ id: schema.fuentesConocimiento.id });
    const r3 = await rechaza(() =>
      db.insert(schema.fragmentos).values({ tenantId: TA, fuenteId: fuenteB.id, orden: 1, texto: "x" }),
    );

    // 4 & 5 & 6: devolucion_lineas, reembolsos, envio_lineas y ventas cruzadas
    const cA = await pagado(2);
    const dA = await solicitarDevolucion(TA, { pedidoCodigo: cA, motivo: "prueba f6", items: [{ productoId: P, cantidad: 1 }] });
    if (!dA.ok) throw new Error(dA.mensaje);
    const r4 = await rechaza(() =>
      db.insert(schema.devolucionLineas).values({ tenantId: TB, devolucionId: dA.devolucionId, productoId: P, cantidad: 1, montoBs: 38 }),
    );
    const eA = await crearEnvio(TA, { pedidoCodigo: cA, transportista: "moto", items: [{ productoId: P, cantidad: 1 }], usuario: U });
    if (!eA.ok) throw new Error(eA.mensaje);
    const r5 = await rechaza(() =>
      db.insert(schema.envioLineas).values({ tenantId: TB, envioId: eA.envioId, productoId: P, cantidad: 1 }),
    );
    const cB = await pagado(1, TB);
    const r6 = await rechaza(() =>
      db.insert(schema.reembolsos).values({
        tenantId: TB,
        pedidoCodigo: cB,
        devolucionId: dA.devolucionId,
        montoBs: 10,
        metodo: "qr",
        registradoPor: U,
      }),
    );
    const r7 = await rechaza(() =>
      db.insert(schema.ventas).values({
        tenantId: TB,
        codigo: "V-CRUZ-1",
        numero: 99991,
        origen: "pedido",
        pedidoCodigo: cA,
        metodoPago: "qr",
        subtotalBs: 76,
        totalBs: 76,
      }),
    );

    ok(r1 && r2 && r3 && r4 && r5 && r6 && r7, "F6-E1 las relaciones compuestas rechazan datos de otro negocio", { r1, r2, r3, r4, r5, r6, r7 });

    // Borrar una devolución deja devolucion_id = null y conserva el reembolso
    const reem = await registrarReembolso(TA, { pedidoCodigo: cA, devolucionId: dA.devolucionId, montoBs: 10, metodo: "qr", usuario: U });
    ok(reem.ok, "F6-E1 reembolso asociado a devolución creado");
    if (reem.ok) {
      await db.delete(schema.devoluciones).where(eq(schema.devoluciones.id, dA.devolucionId));
      const [remDesp] = await db.select().from(schema.reembolsos).where(eq(schema.reembolsos.id, reem.reembolsoId));
      ok(!!remDesp && remDesp.devolucionId === null && remDesp.tenantId === TA, "F6-E1 borrar devolución deja devolucion_id en null y conserva el reembolso");
    }
  }

  // E4: 60 oyentes usan una sola conexión, no se mezclan negocios, y tras un corte reconecta y avisa
  {
    let recibidosA = 0;
    let recibidosB = 0;
    const desus: Array<() => void> = [];
    for (let i = 0; i < 30; i++) desus.push(suscribirCambiosEnVivo(TA, () => recibidosA++));
    for (let i = 0; i < 30; i++) desus.push(suscribirCambiosEnVivo(TB, () => recibidosB++));
    await cambiosEnVivo.esperarConexion();

    const [{ conexiones }] = (
      await db.execute(sql`select count(*)::int as conexiones from pg_stat_activity where datname = current_database() and query ilike 'LISTEN arm_cambios%'`)
    ).rows as Array<{ conexiones: number }>;
    await db.execute(sql`select pg_notify('arm_cambios', ${TA})`);
    await new Promise((r) => setTimeout(r, 150));
    ok(conexiones === 1 && recibidosA === 30 && recibidosB === 0, "F6-E4 60 oyentes usan 1 conexión LISTEN y solo avisa al negocio correspondiente", { conexiones, recibidosA, recibidosB });

    // Simular corte y verificar que reconecta (~1s) y avisa a todos
    cambiosEnVivo.simularCorteParaPrueba();
    await new Promise((r) => setTimeout(r, 1400));
    ok(recibidosA >= 60 && recibidosB >= 30, "F6-E4 tras un corte reconecta y avisa a todos los oyentes", { recibidosA, recibidosB });

    for (const d of desus) d();
    await cambiosEnVivo.cerrarAhora();
  }

  // E6: Envíos cobrados usa cotizaciones_envio.costo_cliente_bs, cuenta cada pedido una vez y no altera vendido/reembolsado/neto
  {
    const antes = await reporteVentas(TA, 30);
    const cEnv = await pagado(1); // suma 38 a vendido/neto
    const trasPedido = await reporteVentas(TA, 30);
    await db.insert(schema.cotizacionesEnvio).values({
      tenantId: TA,
      pedidoCodigo: cEnv,
      estado: "aceptada",
      modalidadPago: "tienda",
      costoClienteBs: 35,
    });
    const ahora = new Date();
    // Dos comprobantes aprobados de envío del mismo pedido con monto_bs diferente (99 y 88): debe contar 35 una sola vez
    await db.insert(schema.comprobantes).values([
      {
        tenantId: TA,
        pedidoCodigo: cEnv,
        resourceId: "wa:+59170000099",
        imagenRef: "x",
        imagenMime: "image/png",
        concepto: "envio",
        estado: "aprobado",
        montoBs: 99,
        nroOperacion: `ENV-F6-${++op}`,
        revisadoPor: U,
        revisadoEn: ahora,
        validaciones: {} as never,
      },
      {
        tenantId: TA,
        pedidoCodigo: cEnv,
        resourceId: "wa:+59170000099",
        imagenRef: "x",
        imagenMime: "image/png",
        concepto: "envio",
        estado: "aprobado",
        montoBs: 88,
        nroOperacion: `ENV-F6-${++op}`,
        revisadoPor: U,
        revisadoEn: ahora,
        validaciones: {} as never,
      },
    ]);
    const despues = await reporteVentas(TA, 30);
    ok(
      despues.enviosCobrados.total === antes.enviosCobrados.total + 35 &&
        despues.enviosCobrados.cantidad === antes.enviosCobrados.cantidad + 1 &&
        despues.vendido === trasPedido.vendido &&
        despues.reembolsado === trasPedido.reembolsado &&
        despues.neto === trasPedido.neto,
      "F6-E6 envíos cobrados suma costo_cliente_bs una vez por pedido sin cambiar vendido/reembolsado/neto",
      { antes: antes.enviosCobrados, despues: despues.enviosCobrados },
    );
  }
}

async function main() {
  try {
    await limpiar();
    await sembrar(TA, "demo");
    await sembrar(TB, "demo");
    await crearProducto(TA, { id: P, nombre: "Producto corr", categoria: "Prueba", precioBs: 38, stock: 1000 }, U);

    await fase1();
    await fase2();
    await fase4();
    await fase5();
    await fase6();
  } finally {
    await limpiar();
    await pool.end();
  }
  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTODO OK");
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
