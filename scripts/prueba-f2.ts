/**
 * Pruebas F2 — Estados separados (3 carriles), historial_pedido, tareas_humanas y delivery cotizado (§10 y §11).
 * Uso: npm run prueba:f2
 * Recorre el flujo completo de un pedido con delivery externo (de principio a fin) + política de stock + aislamiento.
 */
import { RequestContext } from "@mastra/core/request-context";
import { and, eq } from "drizzle-orm";
import { crearArmClienteLocal } from "../arm/src/controllers/adaptador-local";
import { cotizacionDePedido, cotizacionesPendientes, cotizarEnvioDePedido, deliveriesPorPedir, elegirPagoEnvio, marcarDeliveryPedido, registrarDatosDelivery } from "../arm/src/models/cotizaciones";
import { leerTareasHumanas, novaDebeResponder } from "../arm/src/models/datos";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { avanzarEntrega } from "../arm/src/models/entregas";
import { leerEventosArm } from "../arm/src/models/eventos";
import { leerHistorialPedido } from "../arm/src/models/historial";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import { cotizarCarritoDe, crearPedidoDe } from "../arm/src/models/pedidos";
import { crearPedido as crearPedidoTool } from "../agente/src/mastra/tools/crear-pedido";
import { usarArm } from "../agente/src/arm-cliente";

const TENANT = "demo-f2";
const OTRO = "demo-f2-otro";
const CLI = "cli-f2-externo";

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

async function main() {
  usarArm(crearArmClienteLocal());
  await sembrar(TENANT, "demo");
  await sembrar(OTRO, "demo");

  // El delivery SIEMPRE lo cotiza una persona, después del pago (no hay zonas fijas).
  await db.delete(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, TENANT));

  // 1) Cotizar carrito con delivery: solo productos (envío por cotizar)
  const cot = await cotizarCarritoDe(TENANT, { items: [{ productoId: "HE-001", cantidad: 1 }], entrega: "delivery" });
  ok(
    cot.ok && cot.envioPorCotizar === true && cot.subtotal_bs === 1450 && cot.total_bs === 1450,
    "1. cotizarCarrito con delivery: envioPorCotizar true y total = solo productos (1450)",
  );

  // 2) Crear pedido vía herramienta de Nova
  const stockAntes = (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, "HE-001"))))[0].stock;
  const rc = new RequestContext();
  rc.set("tenantId", TENANT);
  const resTool: any = await crearPedidoTool.execute!(
    { items: [{ productoId: "HE-001", cantidad: 1 }], tipoEntrega: "delivery" },
    { requestContext: rc, agent: { resourceId: CLI, threadId: "hilo-f2" } } as any,
  );
  ok(
    resTool.ok === true && resTool.codigo === "P-0001" && /Primero pague/.test(resTool.mensaje_para_el_cliente) && !/Zona/i.test(resTool.mensaje_para_el_cliente),
    `2. crear_pedido crea ${resTool.codigo} avisando que primero se paga y el envío se cotiza después`,
  );

  const [ped0] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, "P-0001")));
  ok(
    ped0.pedidoEstado === "creado" && ped0.pagoEstado === "pendiente" && ped0.entregaEstado === "por_preparar" && ped0.totalBs === 1450 && ped0.envioBs === 0,
    "3. carriles iniciales: pedido=creado, pago=pendiente, envío sin precio (total = productos)",
  );

  const stockDespues = (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, "HE-001"))))[0].stock;
  ok(stockDespues === stockAntes - 1, `4. política de stock: reserva al crear el pedido (${stockAntes} → ${stockDespues})`);

  const cotsPend0 = await cotizacionesPendientes(TENANT);
  ok(cotsPend0.length === 0, "5. antes de pagar NO hay nada que cotizar ni tarea de delivery");
  ok(await novaDebeResponder(TENANT, CLI), "6. Nova sigue respondiendo (nada la silencia)");

  // 3) Comprobante del pedido por el total de productos
  const comp = await registrarComprobante(TENANT, {
    resourceId: CLI,
    imagenRef: "comprobantes/test/b.png",
    imagenMime: "image/png",
    extraido: { montoBs: 1450, nroOperacion: "OP-F2-001", destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) },
  });
  ok(comp.ok && comp.totalBs === 1450 && comp.concepto === "pedido", "7. comprobante del pedido registrado sobre 1450 Bs (concepto pedido)");

  const [ped2] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, "P-0001")));
  const tareasPago = await leerTareasHumanas(TENANT, true);
  ok(
    ped2.pagoEstado === "por_validar" && tareasPago.some((t) => t.motivo === "validar_pago" && t.pedidoCodigo === "P-0001"),
    "8. pago=por_validar y tarea `validar_pago` abierta",
  );

  // 4) La persona aprueba → se abre el delivery (pendiente_datos)
  const apr = await aprobarComprobante(TENANT, comp.ok ? comp.comprobanteId : -1, "dueno@tienda.test");
  const [ped3] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, "P-0001")));
  const evPago = await leerEventosArm(TENANT, { tipo: "pago_aprobado", pedidoCodigo: "P-0001" });
  const c0 = await cotizacionDePedido(TENANT, "P-0001");
  ok(
    apr.ok && ped3.pagoEstado === "pagado" && ped3.pedidoEstado === "confirmado" && evPago.length === 1 && c0?.estado === "pendiente_datos",
    "9. tras aprobar: pago=pagado, evento `pago_aprobado` y el delivery queda esperando ubicación/teléfono",
  );

  // 5) El cliente manda ubicación y teléfono (en dos mensajes)
  const d1 = await registrarDatosDelivery(TENANT, { resourceId: CLI, texto: "Mi ubicación: https://maps.google.com/?q=-17.78,-63.18" });
  ok(d1.ok && d1.estado === "pendiente_datos" && d1.faltan.some((f) => /tel/.test(f)), "10. con solo la ubicación todavía falta el teléfono");
  const d2 = await registrarDatosDelivery(TENANT, { resourceId: CLI, texto: "Mi teléfono es 71234567, nota: portón verde" });
  const tareasCot = await leerTareasHumanas(TENANT, true);
  ok(
    d2.ok && d2.estado === "pendiente" && d2.faltan.length === 0 && tareasCot.some((t) => t.motivo === "cotizar_delivery" && t.silenciaAgente === false),
    "11. con ubicación + teléfono pasa a `pendiente` y se abre la tarea `cotizar_delivery`",
  );

  // 6) La persona cotiza con la empresa: NO cambia el total del pedido
  const rCot = await cotizarEnvioDePedido(TENANT, "P-0001", { costoClienteBs: 35, costoRealBs: 28, transportista: "Moto Express", usuario: "dueno@tienda.test" });
  const [ped4] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, "P-0001")));
  const evCot = await leerEventosArm(TENANT, { tipo: "envio_cotizado", pedidoCodigo: "P-0001" });
  ok(rCot.ok && rCot.envioBs === 35 && ped4.totalBs === 1450, "12. cotizar guarda Bs 35 y el total del pedido sigue en 1450");
  ok(evCot.length === 1 && (evCot[0].payload as any).envioBs === 35, "13. evento `envio_cotizado` emitido con el precio");
  const rDup = await cotizarEnvioDePedido(TENANT, "P-0001", { costoClienteBs: 50, transportista: "Otro", usuario: "dueno@tienda.test" });
  ok(!rDup.ok && rDup.motivo === "no_por_cotizar", "14. no se puede cotizar dos veces");

  // 7) Elección: la tienda paga → se cobra aparte con un 2.º comprobante
  const el = await elegirPagoEnvio(TENANT, { resourceId: CLI, modalidad: "tienda" });
  ok(el.ok && el.estado === "por_pagar" && el.montoBs === 35, "15. elige «la tienda paga»: queda por pagar Bs 35");
  const enCaminoAntes = await avanzarEntrega(TENANT, "P-0001", "dueno@tienda.test", "por_preparar");
  const bloqueado = await avanzarEntrega(TENANT, "P-0001", "dueno@tienda.test", "preparando");
  ok(enCaminoAntes.ok && !bloqueado.ok, "16. sin delivery pedido NO se puede pasar a «en camino»");

  const compEnvio = await registrarComprobante(TENANT, {
    resourceId: CLI,
    imagenRef: "comprobantes/test/c.png",
    imagenMime: "image/png",
    extraido: { montoBs: 35, nroOperacion: "OP-F2-002", destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) },
  });
  ok(compEnvio.ok && compEnvio.concepto === "envio" && compEnvio.totalBs === 35, "17. el 2.º comprobante se registra como concepto `envio` por Bs 35");
  const aprEnvio = await aprobarComprobante(TENANT, compEnvio.ok ? compEnvio.comprobanteId : -1, "dueno@tienda.test");
  const c1 = await cotizacionDePedido(TENANT, "P-0001");
  const porPedir = await deliveriesPorPedir(TENANT);
  const tareasPedir = await leerTareasHumanas(TENANT, true);
  ok(
    aprEnvio.ok && c1?.estado === "aceptada" && porPedir.length === 1 && tareasPedir.some((t) => t.motivo === "pedir_delivery"),
    "18. validado el pago del envío: delivery `aceptada`, tarea `pedir_delivery` para el dueño",
  );

  // 8) El dueño pide el delivery → ahora sí «en camino» → entregado
  const mk = await marcarDeliveryPedido(TENANT, "P-0001", "dueno@tienda.test");
  const e3 = await avanzarEntrega(TENANT, "P-0001", "dueno@tienda.test", "preparando");
  const e4 = await avanzarEntrega(TENANT, "P-0001", "dueno@tienda.test", "en_camino");
  const [ped5] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, "P-0001")));
  const evCamino = await leerEventosArm(TENANT, { tipo: "pedido_en_camino", pedidoCodigo: "P-0001" });
  const evEntregado = await leerEventosArm(TENANT, { tipo: "pedido_entregado", pedidoCodigo: "P-0001" });
  ok(
    mk.ok && e3.ok && e4.ok && ped5.entregaEstado === "entregado" && ped5.pedidoEstado === "completado" && evCamino.length === 1 && evEntregado.length === 1,
    "19. «Ya pedí el delivery» → en camino → entregado, pedido=completado y eventos emitidos",
  );

  // 9) Historial
  const hist = await leerHistorialPedido(TENANT, "P-0001");
  const estadosEnvio = hist.filter((h) => h.carril === "envio").map((h) => h.estadoNuevo);
  ok(
    estadosEnvio.join("→") === "por_preparar→preparando→en_camino→entregado" && hist.some((h) => h.carril === "pago" && h.estadoNuevo === "pagado"),
    `20. historial_pedido registra los carriles (${hist.length} registros)`,
  );

  // 9) Aislamiento entre tenants
  const cotOtro = await cotizarEnvioDePedido(OTRO, "P-0001", { costoClienteBs: 10, transportista: "X", usuario: "intruder" });
  const histOtro = await leerHistorialPedido(OTRO, "P-0001");
  const evOtro = await leerEventosArm(OTRO);
  ok(!cotOtro.ok && histOtro.length === 0 && evOtro.length === 0, "21. aislamiento: otro negocio no puede cotizar ni leer historial/eventos de este");

  // 10) Reemplazar/anular pedido `por_cotizar` devuelve el stock y cancela cotización y tarea
  const stockP2Antes = (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, "PL-001"))))[0].stock;
  const p2 = await crearPedidoDe(TENANT, {
    resourceId: "cli-f2-reemplazo",
    tipoEntrega: "delivery",
    zona: null,
    items: [{ productoId: "PL-001", cantidad: 2 }],
  });
  await crearPedidoDe(TENANT, {
    resourceId: "cli-f2-reemplazo",
    reemplazar: [p2.codigo],
    tipoEntrega: "recojo",
    zona: null,
    items: [{ productoId: "PL-001", cantidad: 1 }],
  });
  const stockP2Despues = (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, "PL-001"))))[0].stock;
  const [p2Anulado] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, p2.codigo)));
  ok(
    p2Anulado.pedidoEstado === "cancelado" && stockP2Despues === stockP2Antes - 1,
    `22. reemplazar un pedido sin pagar: pasa a cancelado y libera stock (${stockP2Antes} → ${stockP2Despues})`,
  );
}

main()
  .catch((e) => {
    console.error("FALLÓ", e);
    fallos++;
  })
  .finally(async () => {
    await pool.end();
    console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
    process.exit(fallos === 0 ? 0 : 1);
  });
