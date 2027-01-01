// Pruebas puras y con base de datos del rediseño del panel ARM (Fase 5 · §9.3). Uso: npm run prueba:panel
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { leerCatalogo } from "../arm/src/models/datos";
import { deshacerEdicionProducto, editarProducto } from "../arm/src/models/catalogo";
import { ajustarStock, deshacerMovimientoStock } from "../arm/src/models/inventario";
import { crearPedidoManual, siguientePaso } from "../arm/src/models/pedidos";
import { deshacerVentaReciente, registrarVentaMostrador, reporteVentas } from "../arm/src/models/ventas";
import { agruparHoy, type PedidoHoyCrudo } from "../arm/src/controllers/hoy";
import { alertaDescuento, alertaEnvio, alertaPrecio, validarMotivo } from "../arm/src/controllers/revision-montos";
import { contacto, fechaEnLaPaz } from "../arm/src/views/panel/textos";
import { agruparSerieGrafico } from "../arm/src/views/panel/grafico-ventas-datos";

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

function pedidoBase(extra: Partial<PedidoHoyCrudo> = {}): PedidoHoyCrudo {
  return {
    codigo: "P-0001",
    numero: 1,
    creado: new Date("2026-06-01T12:00:00Z"),
    cliente: "Rosa",
    resourceId: "wa:+59171234567",
    pedidoEstado: "confirmado",
    pagoEstado: "pagado",
    entregaEstado: "por_preparar",
    tipoEntrega: "recojo",
    direccion: null,
    subtotalBs: 200,
    totalBs: 200,
    items: [],
    comprobante: null,
    comprobantesPorValidar: 0,
    cotizacion: null,
    devolucion: null,
    envioAbierto: null,
    enviosAbiertos: 0,
    ...extra,
  };
}

function probarPuras() {
  // 1. siguientePaso: todas las reglas y estado desconocido
  const base = {
    pedidoEstado: "confirmado",
    pagoEstado: "pagado",
    entregaEstado: "por_preparar",
    tipoEntrega: "recojo",
    cotizacion: null as string | null,
    comprobantesPorValidar: 0,
    devolucion: null as "solicitada" | "aprobada" | null,
    enviosAbiertos: 0,
  };

  ok(siguientePaso({ ...base, devolucion: "solicitada" }).clave === "revisar_devolucion", "siguientePaso: devolución solicitada → revisar_devolucion");
  ok(siguientePaso({ ...base, devolucion: "aprobada" }).clave === "recibir_devolucion", "siguientePaso: devolución aprobada → recibir_devolucion");
  ok(siguientePaso({ ...base, pedidoEstado: "cancelado", pagoEstado: "pendiente" }).clave === "cancelado", "siguientePaso: cancelado pendiente → cancelado");
  ok(siguientePaso({ ...base, pedidoEstado: "cancelado", pagoEstado: "pagado" }).clave === "devolver_dinero", "siguientePaso: cancelado pagado → devolver_dinero");
  ok(siguientePaso({ ...base, comprobantesPorValidar: 1 }).clave === "validar_pago", "siguientePaso: comprobantes por validar → validar_pago");
  ok(siguientePaso({ ...base, pagoEstado: "pendiente" }).clave === "espera_pago", "siguientePaso: pago pendiente → espera_pago");
  ok(siguientePaso({ ...base, pagoEstado: "rechazado" }).clave === "espera_pago", "siguientePaso: pago rechazado → espera_pago");
  ok(siguientePaso({ ...base, pagoEstado: "reembolsado", entregaEstado: "entregado" }).clave === "terminado", "siguientePaso: reembolsado entregado → terminado");
  ok(siguientePaso({ ...base, pagoEstado: "reembolsado", entregaEstado: "por_preparar" }).clave === "cancelar_reembolsado", "siguientePaso: reembolsado por_preparar → cancelar_reembolsado");
  ok(siguientePaso({ ...base, entregaEstado: "entregado" }).clave === "terminado", "siguientePaso: entregado → terminado");
  ok(siguientePaso({ ...base, entregaEstado: "en_camino", enviosAbiertos: 1 }).clave === "confirmar_envio", "siguientePaso: en_camino con envío abierto → confirmar_envio");
  ok(siguientePaso({ ...base, entregaEstado: "en_camino", enviosAbiertos: 0 }).clave === "entregar", "siguientePaso: en_camino sin envío abierto → entregar");
  ok(siguientePaso({ ...base, tipoEntrega: "recojo", entregaEstado: "por_preparar" }).clave === "preparar", "siguientePaso: recojo por_preparar → preparar");
  ok(siguientePaso({ ...base, tipoEntrega: "recojo", entregaEstado: "preparando" }).clave === "lista_para_recoger", "siguientePaso: recojo preparando → lista_para_recoger");
  ok(siguientePaso({ ...base, tipoEntrega: "recojo", entregaEstado: "listo_para_recoger" }).clave === "entregar", "siguientePaso: recojo listo_para_recoger → entregar");
  ok(siguientePaso({ ...base, tipoEntrega: "delivery", cotizacion: "pendiente" }).clave === "cotizar_envio", "siguientePaso: delivery pendiente → cotizar_envio");
  ok(siguientePaso({ ...base, tipoEntrega: "delivery", cotizacion: "aceptada" }).clave === "pedir_delivery", "siguientePaso: delivery aceptada → pedir_delivery");
  ok(siguientePaso({ ...base, tipoEntrega: "delivery", cotizacion: "pedida" }).clave === "marcar_salida", "siguientePaso: delivery pedida → marcar_salida");

  const espDatos = siguientePaso({ ...base, tipoEntrega: "delivery", cotizacion: "pendiente_datos" });
  ok(espDatos.clave === "espera_datos" && espDatos.toca === "cliente" && espDatos.puedePreparar === true, "siguientePaso: delivery pendiente_datos → espera_datos (puedePreparar)");
  ok(siguientePaso({ ...base, tipoEntrega: "delivery", cotizacion: "cotizada" }).clave === "espera_eleccion", "siguientePaso: delivery cotizada → espera_eleccion");
  ok(siguientePaso({ ...base, tipoEntrega: "delivery", cotizacion: "por_pagar" }).clave === "espera_pago_envio", "siguientePaso: delivery por_pagar → espera_pago_envio");

  const desc = siguientePaso({ ...base, tipoEntrega: "dron_espacial", entregaEstado: "estado_raro" });
  ok(desc.toca === "tienda" && desc.titulo === "Revise este pedido", "siguientePaso: estado desconocido devuelve paso visible sin lanzar");

  // 2. agruparHoy sin duplicados y en orden de prioridad
  const dup = agruparHoy([
    pedidoBase({ codigo: "P-0002", entregaEstado: "preparando", tipoEntrega: "recojo" }),
    pedidoBase({ codigo: "P-0001", comprobantesPorValidar: 1, pagoEstado: "por_validar" }),
    pedidoBase({ codigo: "P-0001", comprobantesPorValidar: 1, pagoEstado: "por_validar" }), // duplicado
    pedidoBase({ codigo: "P-0003", pagoEstado: "pendiente" }),
  ]);
  ok(dup.leToca.length === 2 && dup.leToca[0].codigo === "P-0001" && dup.leToca[1].codigo === "P-0002", "agruparHoy elimina duplicados y ordena pago antes que entrega");
  ok(dup.esperaCliente.length === 1 && dup.esperaCliente[0].codigo === "P-0003", "agruparHoy separa «Esperando al cliente»");

  // 3. revision-montos
  ok(alertaEnvio({ costoBs: 35, costoRealBs: null, subtotalBs: 200, recientes: [30, 35, 35, 40, 35] }) === null, "alertaEnvio: Bs 35 habitual no alerta");
  ok(alertaEnvio({ costoBs: 350, costoRealBs: null, subtotalBs: 200, recientes: [30, 35, 35, 40, 35] }) !== null, "alertaEnvio: Bs 350 vs mediana 35 sí alerta");
  ok(alertaEnvio({ costoBs: 0, costoRealBs: null, subtotalBs: 200, recientes: [] }) !== null, "alertaEnvio: Bs 0 alerta");
  ok(alertaEnvio({ costoBs: 20, costoRealBs: 35, subtotalBs: 200, recientes: [] }) !== null, "alertaEnvio: costo real mayor al cobrado alerta");
  ok(alertaPrecio({ antesBs: 780, despuesBs: 750 }) === null, "alertaPrecio: 780 → 750 (<30%) no alerta");
  ok(alertaPrecio({ antesBs: 780, despuesBs: 7.8 }) !== null, "alertaPrecio: 780 → 7,80 sí alerta");
  ok(alertaDescuento({ subtotalBs: 100, descuentoBs: 10 }) === null, "alertaDescuento: 10% no alerta");
  ok(alertaDescuento({ subtotalBs: 100, descuentoBs: 50 }) !== null, "alertaDescuento: 50% sí alerta");
  ok(alertaDescuento({ subtotalBs: 100, descuentoBs: 100 }) !== null, "alertaDescuento: total en 0 sí alerta");
  ok(!validarMotivo("x").ok, "validarMotivo rechaza «x»");
  ok(!validarMotivo("12345").ok, "validarMotivo rechaza solo números");
  ok(validarMotivo("Fuera de plazo").ok, "validarMotivo acepta motivo real");

  // 4. contacto
  ok(contacto("wa:+59171234567") === "WhatsApp +591 71234567", "contacto formatea WhatsApp");
  ok(contacto("mostrador") === "Mostrador", "contacto formatea mostrador");
  ok(contacto("bsuid:abc123") === "Cliente sin teléfono" && contacto(null) === "Cliente sin teléfono", "contacto oculta IDs internos");

  // 5. Fecha de oferta ida y vuelta 3 veces (sin correrse al día siguiente)
  let fecha = "2026-05-10";
  for (let i = 0; i < 3; i++) {
    const guardada = new Date(`${fecha}T23:59:59-04:00`);
    fecha = fechaEnLaPaz(guardada.toISOString());
  }
  ok(fecha === "2026-05-10", "fecha de oferta ida y vuelta 3 veces conserva 2026-05-10 en America/La_Paz");

  // 6. Agrupación semanal del gráfico para 90 días
  const serie90 = Array.from({ length: 90 }, (_, i) => ({ dia: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, total: 10, pedidos: 1 }));
  const agrup90 = agruparSerieGrafico(serie90, 90);
  ok(agrup90.length === 13 && agrup90.reduce((s, b) => s + b.total, 0) === 900, "agruparSerieGrafico agrupa 90 días en 13 semanas conservando el total");
}

async function probarConBase() {
  const TA = "demo-panel-a";
  const TB = "demo-panel-b";
  await sembrar(TA, "demo");
  await sembrar(TB, "demo");

  const catA = await leerCatalogo(TA);
  const prodA = catA[0];
  const stockInicial = prodA.stock;

  // 1. Deshacer venta repone stock y no se puede repetir
  const v1 = await registrarVentaMostrador(TA, {
    items: [{ productoId: prodA.id, cantidad: 2 }],
    metodoPago: "efectivo",
    usuario: "dueno-a",
    rol: "dueno",
  });
  ok(v1.ok, "venta de mostrador registrada");
  if (v1.ok) {
    // Otro usuario no puede deshacer
    const dOtroUser = await deshacerVentaReciente(TA, v1.codigo, "otro-usuario");
    ok(!dOtroUser.ok, "no deshace venta de otra persona");
    // Otro negocio no puede deshacer
    const dOtroTenant = await deshacerVentaReciente(TB, v1.codigo, "dueno-a");
    ok(!dOtroTenant.ok, "no deshace venta de otro negocio");
    // El mismo usuario sí deshace
    const dOk = await deshacerVentaReciente(TA, v1.codigo, "dueno-a");
    ok(dOk.ok && dOk.stockRepuesto, "deshacer venta reciente repone stock");
    const [despues] = await db
      .select({ stock: schema.productos.stock })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, TA), eq(schema.productos.id, prodA.id)));
    ok(despues.stock === stockInicial, `stock volvió a ${stockInicial} tras deshacer venta`);
    // No se puede repetir
    const dRep = await deshacerVentaReciente(TA, v1.codigo, "dueno-a");
    ok(!dRep.ok, "deshacer venta no se puede repetir");
  }

  // Venta antigua (> 10 min) no se puede deshacer
  const vVieja = await registrarVentaMostrador(TA, {
    items: [{ productoId: prodA.id, cantidad: 1 }],
    metodoPago: "qr",
    usuario: "dueno-a",
    rol: "dueno",
  });
  if (vVieja.ok) {
    const hace15Min = new Date(Date.now() - 15 * 60_000);
    await db
      .update(schema.ventas)
      .set({ fecha: hace15Min })
      .where(and(eq(schema.ventas.tenantId, TA), eq(schema.ventas.codigo, vVieja.codigo)));
    const dVieja = await deshacerVentaReciente(TA, vVieja.codigo, "dueno-a");
    ok(!dVieja.ok, "no deshace venta con más de 10 minutos");
  }

  // 2. Deshacer stock con una venta en medio conserva esa venta + dos deshacer simultáneos aplican uno solo
  const [stAntes] = await db
    .select({ stock: schema.productos.stock })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, TA), eq(schema.productos.id, prodA.id)));
  const aj = await ajustarStock(TA, prodA.id, "entrada", 10, "dueno-a", "Compra prueba");
  ok(aj.ok && aj.auditoriaId > 0, "ajustarStock devuelve auditoriaId");
  if (aj.ok) {
    // Venta en medio de 3 unidades
    const vMedio = await registrarVentaMostrador(TA, {
      items: [{ productoId: prodA.id, cantidad: 3 }],
      metodoPago: "efectivo",
      usuario: "dueno-a",
      rol: "dueno",
    });
    ok(vMedio.ok, "venta intermedia registrada");

    // Dos «deshacer» simultáneos
    const [r1, r2] = await Promise.all([
      deshacerMovimientoStock(TA, aj.auditoriaId, "dueno-a"),
      deshacerMovimientoStock(TA, aj.auditoriaId, "dueno-a"),
    ]);
    const exitos = [r1, r2].filter((r) => r.ok).length;
    ok(exitos === 1, "dos deshacer stock simultáneos aplican exactamente uno");

    const [stFinal] = await db
      .select({ stock: schema.productos.stock })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, TA), eq(schema.productos.id, prodA.id)));
    ok(stFinal.stock === stAntes.stock - 3, `deshacer stock conserva la venta intermedia (${stAntes.stock} + 10 - 3 - 10 = ${stFinal.stock})`);
  }

  // 3. Deshacer precio se niega si cambió después
  const ed1 = await editarProducto(TA, prodA.id, { precioBs: prodA.precio_bs + 50 }, "dueno-a");
  ok(ed1.ok && Boolean(ed1.auditoriaId), "editarProducto devuelve auditoriaId");
  if (ed1.ok && ed1.auditoriaId) {
    await editarProducto(TA, prodA.id, { precioBs: prodA.precio_bs + 100 }, "dueno-a");
    const dPrecio = await deshacerEdicionProducto(TA, ed1.auditoriaId, "dueno-a");
    ok(!dPrecio.ok && dPrecio.mensaje.includes("ya cambió"), "deshacer precio se niega si el producto cambió después");
  }

  // 4. Delivery sin dirección se rechaza
  const pedSinDir = await crearPedidoManual(TA, {
    items: [{ productoId: prodA.id, cantidad: 1 }],
    tipoEntrega: "delivery",
    direccion: "",
    usuario: "dueno-a",
  });
  ok(!pedSinDir.ok && pedSinDir.motivo === "datos_invalidos", "crearPedidoManual rechaza delivery sin dirección");

  // 5. Series de 7, 30 y 90 días suman el total vendido
  for (const d of [7, 30, 90]) {
    const rep = await reporteVentas(TA, d);
    const suma = Math.round(rep.porDia.reduce((s, x) => s + x.total, 0) * 100) / 100;
    ok(rep.porDia.length === d && suma === rep.vendido, `reporteVentas(${d}d): ${rep.porDia.length} puntos y suma Bs ${suma} === vendido Bs ${rep.vendido}`);
  }
}

async function main() {
  probarPuras();
  await probarConBase();
  console.log(`\nResultado prueba:panel → ${fallos} fallo(s)`);
  await pool.end();
  if (fallos > 0) process.exit(1);
}

main().catch(async (e) => {
  console.error(e);
  await pool.end();
  process.exit(1);
});
