/**
 * PRUEBA DEL MÓDULO VENTAS (Fase 4 · docs/plan-modulos-arm.md §4, D6–D10).
 * Verifica:
 *  - Venta de mostrador (`efectivo`, `qr`, `transferencia`), baja de stock y movimiento `salida`.
 *  - Descuentos (D7): solo dueño/admin, motivo obligatorio, nunca total negativo, queda en auditoría.
 *  - Stock insuficiente: rechaza sin tocar stock ni crear venta.
 *  - Venta por pedido: `aprobarComprobante` crea la venta en la misma transacción.
 *  - Anulación: marca `anulada` (no borra), restituye stock (`entrada`) y sale de los reportes.
 *  - Reembolsos (D9): restan del total vendido (`vendido`, `reembolsado`, `neto`).
 *  - Reportes sobre `ventas`: por período, origen, método de pago, ticket promedio, top productos, por día.
 *  - Zona horaria configurable del negocio.
 *  - Aislamiento entre negocios.
 *
 * Uso: npm run prueba:ventas
 */
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { leerCatalogo } from "../arm/src/models/datos";
import { leerMovimientos } from "../arm/src/models/inventario";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import { RESOURCE_MOSTRADOR, crearPedidoDe, registrarReembolso } from "../arm/src/models/pedidos";
import {
  anularVenta,
  detalleDeVenta,
  fechaLocalEnZona,
  listarVentas,
  registrarVentaMostrador,
  reporteVentas,
  ventasEnRango,
  zonaHorariaDeNegocio,
} from "../arm/src/models/ventas";

const A = "demo-ventas-a";
const B = "demo-ventas-b";
const HOY = new Date().toISOString().slice(0, 10);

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

  const cat = await leerCatalogo(A);
  const p1 = cat[0]; // precio y stock conocidos
  const p2 = cat[1];
  const s1Inicial = await stockDe(A, p1.id);

  // 1) Venta de mostrador (efectivo, sin cliente → «mostrador»)
  const v1 = await registrarVentaMostrador(A, {
    items: [{ productoId: p1.id, cantidad: 2 }],
    metodoPago: "efectivo",
    usuario: "dueno@a",
    rol: "dueno",
  });
  const esperado1 = Math.round(p1.precio_bs * 2 * 100) / 100;
  ok(v1.ok && v1.codigo === "V-0001" && v1.totalBs === esperado1 && v1.resourceId === RESOURCE_MOSTRADOR, `venta mostrador V-0001: Bs ${esperado1}, cliente mostrador`);
  ok((await stockDe(A, p1.id)) === s1Inicial - 2, "venta de mostrador descuenta stock");
  const movs1 = await leerMovimientos(A, { productoId: p1.id, limite: 5 });
  ok(movs1[0]?.tipo === "salida" && movs1[0]?.cantidad === -2 && movs1[0]?.referencia === "V-0001", "venta de mostrador registra movimiento 'salida' con código V-0001");

  // 2) Descuentos (D7): validaciones y permiso
  const sinMotivo = await registrarVentaMostrador(A, {
    items: [{ productoId: p2.id, cantidad: 1 }],
    metodoPago: "qr",
    descuentoBs: 2,
    usuario: "dueno@a",
    rol: "dueno",
  });
  ok(!sinMotivo.ok && sinMotivo.motivo === "descuento_invalido", "descuento sin motivo se rechaza");

  const excesivo = await registrarVentaMostrador(A, {
    items: [{ productoId: p2.id, cantidad: 1 }],
    metodoPago: "qr",
    descuentoBs: p2.precio_bs + 50,
    motivoDescuento: "exceso",
    usuario: "dueno@a",
    rol: "dueno",
  });
  ok(!excesivo.ok && excesivo.motivo === "descuento_invalido", "descuento mayor al subtotal (total negativo) se rechaza");

  const sinPermiso = await registrarVentaMostrador(A, {
    items: [{ productoId: p2.id, cantidad: 1 }],
    metodoPago: "qr",
    descuentoBs: 1,
    motivoDescuento: "promo",
    usuario: "caja@a",
    rol: "vendedor",
  });
  ok(!sinPermiso.ok && sinPermiso.motivo === "sin_permiso_descuento", "solo dueño o administrador pueden aplicar descuentos");

  const v2 = await registrarVentaMostrador(A, {
    items: [{ productoId: p2.id, cantidad: 2 }],
    metodoPago: "qr",
    descuentoBs: 5,
    motivoDescuento: "cliente frecuente",
    usuario: "dueno@a",
    rol: "dueno",
  });
  const sub2 = Math.round(p2.precio_bs * 2 * 100) / 100;
  const tot2 = Math.round((sub2 - 5) * 100) / 100;
  ok(v2.ok && v2.codigo === "V-0002" && v2.subtotalBs === sub2 && v2.descuentoBs === 5 && v2.totalBs === tot2, `venta con descuento: subtotal ${sub2} - 5 = ${tot2}`);
  const audDesc = await db
    .select()
    .from(schema.auditoria)
    .where(and(eq(schema.auditoria.tenantId, A), eq(schema.auditoria.entidadId, "V-0002"), eq(schema.auditoria.accion, "venta_mostrador_con_descuento")));
  ok(audDesc.length === 1, "descuento queda registrado en auditoría");

  // 3) Stock insuficiente
  const sinStock = await registrarVentaMostrador(A, {
    items: [{ productoId: p1.id, cantidad: 9999 }],
    metodoPago: "efectivo",
    usuario: "dueno@a",
    rol: "dueno",
  });
  ok(!sinStock.ok && sinStock.motivo === "stock_insuficiente", "venta con stock insuficiente se rechaza");

  // 4) Venta automática por pedido al aprobar el pago
  const ped = await crearPedidoDe(A, {
    resourceId: "cli-venta-1",
    items: [{ productoId: p1.id, cantidad: 1 }],
    tipoEntrega: "recojo",
    zona: null,
  });
  const comp = await registrarComprobante(A, {
    resourceId: "cli-venta-1",
    imagenRef: "comprobantes/test/v.png",
    imagenMime: "image/png",
    extraido: { montoBs: ped.total_bs, fechaOperacion: HOY, nroOperacion: "OP-VENTA-1", destinatario: "Ferretería El Tornillo Feliz S.R.L." },
  });
  ok(comp.ok, "comprobante registrado para pedido");
  const apr = comp.ok ? await aprobarComprobante(A, comp.comprobanteId, "dueno@a") : { ok: false };
  ok(apr.ok, "pago del pedido aprobado");
  const ventasPed = await listarVentas(A, { origen: "pedido" });
  ok(ventasPed.length === 1 && ventasPed[0].pedidoCodigo === ped.codigo && ventasPed[0].totalBs === ped.total_bs, "aprobar pago crea la venta automáticamente en el libro `ventas`");

  // 5) Anular venta de mostrador (V-0002): marca anulada (no borra) y restituye stock
  const s2AntesAnul = await stockDe(A, p2.id);
  const sinMotAnul = await anularVenta(A, "V-0002", { motivo: "  ", usuario: "dueno@a" });
  ok(!sinMotAnul.ok && sinMotAnul.motivo === "falta_motivo", "anular venta sin motivo se rechaza");

  const anul = await anularVenta(A, "V-0002", { motivo: "error de cobro", usuario: "dueno@a" });
  ok(anul.ok && anul.stockRepuesto && (await stockDe(A, p2.id)) === s2AntesAnul + 2, "anular venta restituye stock (+2)");
  const detAnul = await detalleDeVenta(A, "V-0002");
  ok(detAnul?.venta.estado === "anulada" && detAnul.venta.anuladaPor === "dueno@a", "la venta anulada no se borra: queda marcada como 'anulada'");
  const dobleAnul = await anularVenta(A, "V-0002", { motivo: "otra vez", usuario: "dueno@a" });
  ok(!dobleAnul.ok && dobleAnul.motivo === "ya_anulada", "no se puede anular dos veces la misma venta");

  // 6) Reembolso (D9): resta del total vendido → vendido, reembolsado y neto
  const montoReem = Math.round(ped.total_bs * 100) / 100;
  const reem = await registrarReembolso(A, {
    pedidoCodigo: ped.codigo,
    montoBs: montoReem,
    metodo: "transferencia",
    usuario: "dueno@a",
  });
  ok(reem.ok, `reembolso registrado por Bs ${montoReem}`);

  // 7) Reportes sobre `ventas` (solo V-0001 mostrador + V-0003 pedido; V-0002 anulada no cuenta; reembolso resta)
  const rep = await reporteVentas(A, 30);
  const vendidoEsperado = Math.round((esperado1 + ped.total_bs) * 100) / 100;
  const netoEsperado = Math.round((vendidoEsperado - montoReem) * 100) / 100;
  ok(
    rep.vendido === vendidoEsperado && rep.reembolsado === montoReem && rep.neto === netoEsperado && rep.ventas === 2,
    `reporte muestra vendido=${rep.vendido}, reembolsado=${rep.reembolsado}, neto=${rep.neto}`,
  );
  ok(rep.porOrigen.mostrador?.ventas === 1 && rep.porOrigen.pedido?.ventas === 1, "reporte desglosa por origen (mostrador y pedido)");
  ok(rep.porMetodoPago.efectivo?.ventas === 1 && rep.porMetodoPago.transferencia?.ventas === 1, "reporte desglosa por método de pago");
  ok(rep.topProductos.length >= 1 && rep.topProductos[0].productoId === p1.id, "top de productos sale de venta_items");

  const hoyLocal = fechaLocalEnZona(0, rep.zonaHoraria);
  const rango = await ventasEnRango(A, hoyLocal, hoyLocal);
  ok(rango.vendido === vendidoEsperado && rango.reembolsado === montoReem && rango.neto === netoEsperado, "ventasEnRango resta reembolsos y usa el libro ventas");

  // 8) Zona horaria configurable en negocios.config
  const [negB] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, B));
  const cfgB = { ...(negB.config as Record<string, any>), negocio: { ...(negB.config as any)?.negocio, zona_horaria: "America/Bogota" } };
  await db.update(schema.negocios).set({ config: cfgB }).where(eq(schema.negocios.tenantId, B));
  ok((await zonaHorariaDeNegocio(B)) === "America/Bogota", "zona horaria se lee de la configuración del negocio");

  // 9) Aislamiento entre negocios
  const anulAjena = await anularVenta(B, "V-0001", { motivo: "intento", usuario: "dueno@b" });
  ok(!anulAjena.ok && anulAjena.motivo === "no_existe", "aislamiento: otro negocio no puede anular ventas ajenas");
  const repB = await reporteVentas(B, 30);
  ok(repB.ventas === 0 && repB.vendido === 0, "aislamiento: otro negocio no ve las ventas de A");

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
