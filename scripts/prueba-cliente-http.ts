/**
 * Pruebas del cliente HTTP de ArmClient (F1.2). Uso: npm run prueba:cliente-http
 * El cliente habla con el handler de la API del ARM sin levantar servidor (fetch simulado).
 */
import { isDeepStrictEqual } from "node:util";
import { POST } from "../arm/src/app/api/arm/v1/[operacion]/route";
import { crearArmClienteHttp } from "../agente/src/arm-cliente/http";
import { crearArmClienteLocal } from "../arm/src/controllers/adaptador-local";
import { ArmError, PedidoInvalido, StockInsuficiente } from "@nova/contrato";
import { pool, db, schema } from "../arm/src/models/db";
import { eq } from "drizzle-orm";
import { sembrar } from "../arm/src/models/db/seed";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";

const CLAVE = "clave-prueba-cliente-http-solo-en-memoria";
const T = "demo-cliente-http";
const CLIENTE = "cli-http-1";
process.env.ARM_SERVICE_KEY = CLAVE;

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};
const viaJson = (v: unknown) => JSON.parse(JSON.stringify(v === undefined ? null : v));

/** fetch simulado: enruta al handler real de la API. */
const fetchSimulado: typeof fetch = async (input, init) => {
  const url = String(input);
  const operacion = url.split("/api/arm/v1/")[1];
  return POST(new Request(url, init), { params: Promise.resolve({ operacion }) });
};

async function capturaDe<T>(p: Promise<T>): Promise<{ valor?: T; error?: unknown }> {
  try {
    return { valor: await p };
  } catch (error) {
    return { error };
  }
}

async function main() {
  await sembrar(T, "demo");
  const local = crearArmClienteLocal();
  const http = crearArmClienteHttp({ url: "http://arm.test", claveServicio: CLAVE, fetchImpl: fetchSimulado });
  const ctx = { tenantId: T };

  // Lecturas: el cliente HTTP devuelve lo mismo que el adaptador local.
  ok(isDeepStrictEqual(viaJson(await http.obtenerNegocio(ctx)), viaJson(await local.obtenerNegocio(ctx))), "obtenerNegocio: cliente HTTP igual al adaptador local");
  ok(isDeepStrictEqual(viaJson(await http.buscarProductos(ctx)), viaJson(await local.buscarProductos(ctx))), "buscarProductos (todo): igual");
  ok(isDeepStrictEqual(viaJson(await http.buscarProductos(ctx, { texto: "rotomartillo" })), viaJson(await local.buscarProductos(ctx, { texto: "rotomartillo" }))), "buscarProductos (texto): igual");
  ok(isDeepStrictEqual(viaJson(await http.obtenerTarifas(ctx)), viaJson(await local.obtenerTarifas(ctx))), "obtenerTarifas: igual");
  ok((await http.hayPedidoPorPagar(ctx, { resourceId: CLIENTE })) === false, "hayPedidoPorPagar: false sin pedidos");
  ok((await http.ultimoPedidoEnRevision(ctx, { resourceId: CLIENTE })) === null, "ultimoPedidoEnRevision: null sin pedidos");

  // Escritura: crear un pedido por el cliente HTTP.
  const tarifas = await local.obtenerTarifas(ctx);
  const [p] = (await local.buscarProductos(ctx)).filter((x) => x.stock > 2);
  const ped = await http.crearPedido(ctx, {
    resourceId: CLIENTE,
    tipoEntrega: "recojo",
    zona: null,
    items: [{ productoId: p.id, cantidad: 1 }],
  });
  ok(!!ped.codigo && ped.total_bs === p.precio_bs && (await http.hayPedidoPorPagar(ctx, { resourceId: CLIENTE })) === true, `crearPedido por HTTP (${ped.codigo}): total calculado por el ARM (${ped.total_bs}) y hayPedidoPorPagar pasa a true`);
  ok(tarifas.moneda.length > 0, "las tarifas traen moneda");

  // Comprobante: imagen + datos leídos por Nova.
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  const rc = await http.registrarComprobante(ctx, { resourceId: CLIENTE, bytes: PNG, datosLeidos: { montoBs: 1, nroOperacion: "OP-HTTP-1" } });
  ok(rc.registrado === true && !/pago (confirmado|recibido|aprobado)/i.test(rc.respuesta), "registrarComprobante por HTTP: queda por validar, sin confirmar el pago");
  const rcMala = await http.registrarComprobante(ctx, { resourceId: CLIENTE, bytes: Buffer.from("no soy imagen") });
  ok(rcMala.registrado === false, "registrarComprobante: lo que no es imagen no se registra");

  // Errores del contrato.
  const sinStock = (await local.buscarProductos(ctx)).find((x) => x.stock === 0);
  if (sinStock) {
    const r = await capturaDe(http.crearPedido(ctx, { resourceId: "cli-http-2", tipoEntrega: "recojo", zona: null, items: [{ productoId: sinStock.id, cantidad: 1 }] }));
    ok(r.error instanceof PedidoInvalido && r.error.errores.some((e) => /no tiene stock/.test(e)), "producto sin stock: se lanza PedidoInvalido con el motivo (422 → error del contrato)");
  }
  // La carrera entre clientes (otro se llevó el último): el ARM responde 409 y el cliente lanza StockInsuficiente.
  const carrera = crearArmClienteHttp({ url: "http://arm.test", claveServicio: CLAVE, fetchImpl: async () => Response.json({ codigo: "STOCK_INSUFICIENTE", productoId: "X-1", error: "Sin stock suficiente" }, { status: 409 }) });
  const rCarrera = await capturaDe(carrera.crearPedido(ctx, { resourceId: "cli-http-3", tipoEntrega: "recojo", zona: null, items: [{ productoId: "X-1", cantidad: 1 }] }));
  ok(rCarrera.error instanceof StockInsuficiente && (rCarrera.error as StockInsuficiente).productoId === "X-1", "409 del ARM: se lanza StockInsuficiente con el producto");
  const mala = crearArmClienteHttp({ url: "http://arm.test", claveServicio: "otra", fetchImpl: fetchSimulado });
  const r401 = await capturaDe(mala.obtenerNegocio(ctx));
  ok(r401.error instanceof ArmError && (r401.error as ArmError).status === 401, "clave incorrecta: ArmError 401");
  const r400 = await capturaDe(http.obtenerNegocio({ tenantId: "../etc" }));
  ok(r400.error instanceof ArmError && (r400.error as ArmError).status === 400, "tenantId inválido: ArmError 400");

  // Fallos de red.
  const colgado = crearArmClienteHttp({ url: "http://arm.test", claveServicio: CLAVE, timeoutMs: 80, fetchImpl: (_i, init) => new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("t"), { name: "TimeoutError" })))) });
  const rt = await capturaDe(colgado.obtenerNegocio(ctx));
  ok(rt.error instanceof ArmError && (rt.error as ArmError).codigo === "ARM_TIMEOUT", "ARM que no responde: ArmError ARM_TIMEOUT");
  const caido = crearArmClienteHttp({ url: "http://arm.test", claveServicio: CLAVE, fetchImpl: async () => { throw new TypeError("fetch failed"); } });
  const rn = await capturaDe(caido.obtenerNegocio(ctx));
  ok(rn.error instanceof ArmError && (rn.error as ArmError).codigo === "ARM_NO_DISPONIBLE", "ARM caído: ArmError ARM_NO_DISPONIBLE (sin detalles internos)");
  await caido.registrarIntentoInyeccion(ctx, { resourceId: CLIENTE });
  ok(true, "registrarIntentoInyeccion nunca lanza error aunque el ARM esté caído");

  // El tenantId sale del contexto del servidor, no del cuerpo.
  let enc: Headers | undefined;
  let cuerpo = "";
  const espia = crearArmClienteHttp({ url: "http://arm.test", claveServicio: CLAVE, fetchImpl: async (i, init) => { enc = new Headers(init?.headers); cuerpo = String(init?.body ?? ""); return fetchSimulado(i, init); } });
  await espia.pedidosSinPagar(ctx, { resourceId: CLIENTE });
  ok(enc?.get("x-tenant-id") === T && !cuerpo.includes(T) && enc?.get("authorization") === `Bearer ${CLAVE}`, "el tenantId viaja en el encabezado (no en el cuerpo) y con la clave de servicio");

  // Punto 1: solicitarDevolucion por cliente HTTP (pedido ajeno rechazado, items inválidos y solicitud válida)
  const CLI_DEV = "cli-http-dev";
  const pedDev = await http.crearPedido(ctx, { resourceId: CLI_DEV, tipoEntrega: "recojo", zona: null, items: [{ productoId: p.id, cantidad: 2 }] });
  const compDev = await registrarComprobante(T, {
    resourceId: CLI_DEV,
    imagenRef: "comprobantes/test/http-dev.png",
    imagenMime: "image/png",
    extraido: { montoBs: pedDev.total_bs, nroOperacion: "OP-HTTP-DEV-1", destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) },
  });
  if (compDev.ok) await aprobarComprobante(T, compDev.comprobanteId, "dueno@tienda.test");

  const devAjeno = await http.solicitarDevolucion(ctx, { resourceId: "cli-otro", pedidoCodigo: pedDev.codigo, motivo: "ajeno", items: [{ productoId: p.id, cantidad: 1 }] });
  const devInvalido = await http.solicitarDevolucion(ctx, { resourceId: CLI_DEV, pedidoCodigo: pedDev.codigo, motivo: "mal item", items: [{ productoId: "NO-EXISTE", cantidad: 1 }] });
  const devOk = await http.solicitarDevolucion(ctx, { resourceId: CLI_DEV, pedidoCodigo: pedDev.codigo, motivo: "Defecto en pieza", items: [{ productoId: p.id, cantidad: 1 }] });
  ok(
    !devAjeno.ok && devAjeno.motivo === "pedido_no_existe" &&
      !devInvalido.ok && devInvalido.motivo === "items_invalidos" &&
      devOk.ok && devOk.montoEstimadoBs === p.precio_bs,
    "solicitarDevolucion por HTTP: rechaza pedido ajeno e ítems inválidos, y registra devolución válida",
  );

  // Punto 2: cancelarPedido por cliente HTTP
  const pedCan = await http.crearPedido(ctx, { resourceId: "cli-http-can", tipoEntrega: "recojo", zona: null, items: [{ productoId: p.id, cantidad: 1 }] });
  const canAjeno = await http.cancelarPedido(ctx, { resourceId: "cli-otro", codigo: pedCan.codigo });
  const canOk = await http.cancelarPedido(ctx, { resourceId: "cli-http-can", codigo: pedCan.codigo });
  const canPagado = await http.cancelarPedido(ctx, { resourceId: CLI_DEV, codigo: pedDev.codigo });
  ok(
    !canAjeno.ok && canAjeno.motivo === "no_existe" && canOk.ok && !canPagado.ok && canPagado.motivo === "ya_pagado" && canPagado.requierePersona,
    "cancelarPedido por HTTP: ajeno rechazado, pendiente cancelado y pagado → ya_pagado (requierePersona)",
  );

  // Punto 3: cotizarCarrito por cliente HTTP (con zona fija y con envío por cotizar)
  const cotZona = await http.cotizarCarrito(ctx, { items: [{ productoId: p.id, cantidad: 2 }], entrega: "delivery", zona: "Norte" });
  const T_EXT = "demo-cliente-http-ext";
  await sembrar(T_EXT, "demo");
  await db.delete(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, T_EXT));
  const cotPorCotizar = await http.cotizarCarrito({ tenantId: T_EXT }, { items: [{ productoId: p.id, cantidad: 2 }], entrega: "delivery", deliveryExterno: true });
  ok(
    cotZona.ok && cotZona.envioPorCotizar === true && cotZona.total_bs === p.precio_bs * 2 &&
      cotPorCotizar.ok && cotPorCotizar.envioPorCotizar === true && cotPorCotizar.subtotal_bs === p.precio_bs * 2 && cotPorCotizar.envio_bs === null && cotPorCotizar.total_bs === p.precio_bs * 2,
    "cotizarCarrito por HTTP: el delivery nunca suma envío: total = productos y envioPorCotizar: true",
  );

  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
  await pool.end();
  process.exit(fallos === 0 ? 0 : 1);
}
main();
