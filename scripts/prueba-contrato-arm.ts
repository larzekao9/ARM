/**
 * Pruebas de contrato HTTP del ARM v1 (F1.1). Uso: npm run prueba:contrato-arm
 * Invoca el handler POST directamente con objetos Request (sin levantar servidor)
 * y compara las respuestas HTTP con el adaptador local.
 */
import { isDeepStrictEqual } from "node:util";
import { eq } from "drizzle-orm";
import { POST } from "../arm/src/app/api/arm/v1/[operacion]/route";
import { crearArmClienteLocal } from "../arm/src/controllers/adaptador-local";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { citasDeCliente } from "../arm/src/models/agenda";
import { fichaDeCliente } from "../arm/src/models/clientes";
import { horarioVacio } from "../arm/src/models/configuracion";
import { crearFuente, publicarFuente } from "../arm/src/models/conocimiento";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import { listarDevoluciones } from "../arm/src/models/postventa";
import { leerHistorialPedido } from "../arm/src/models/historial";

const CLAVE_PRUEBA = "clave-prueba-contrato-arm-f1-1-solo-en-memoria";
const TENANT_A = "demo-contrato-a";
const TENANT_B = "demo-contrato-b";
const CLIENTE = "cli-contrato-1";

process.env.ARM_SERVICE_KEY = CLAVE_PRUEBA;

const local = crearArmClienteLocal();

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

const viaJson = (v: unknown) => JSON.parse(JSON.stringify(v === undefined ? null : v));

async function llamar(
  operacion: string,
  cuerpo?: unknown,
  opts: { tenantId?: string | null; auth?: string | null; rawBody?: string } = {},
) {
  const headers = new Headers();
  if (opts.auth !== null) headers.set("authorization", opts.auth ?? `Bearer ${CLAVE_PRUEBA}`);
  if (opts.tenantId !== null) headers.set("x-tenant-id", opts.tenantId ?? TENANT_A);
  if (cuerpo !== undefined || opts.rawBody !== undefined) headers.set("content-type", "application/json");
  const body = opts.rawBody !== undefined ? opts.rawBody : cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined;
  const req = new Request(`http://localhost/api/arm/v1/${operacion}`, { method: "POST", headers, body });
  const res = await POST(req, { params: Promise.resolve({ operacion }) });
  const texto = await res.text();
  let json: unknown = undefined;
  try {
    json = texto ? JSON.parse(texto) : undefined;
  } catch {
    /* respuesta no JSON */
  }
  return { status: res.status, json, texto };
}

async function prepararDatos() {
  await sembrar(TENANT_A, "demo");
  await sembrar(TENANT_B, "demo");

  // Horario activo en TENANT_A para probar agendaDisponible y reservarCita.
  const horario = horarioVacio();
  for (const d of ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado"] as const) {
    horario[d] = [{ desde: "08:00", hasta: "12:00" }, { desde: "14:00", hasta: "18:00" }];
  }
  await db.update(schema.negocios).set({ horario }).where(eq(schema.negocios.tenantId, TENANT_A));

  // Política publicada en TENANT_A para probar consultarPoliticas y contextoPoliticas.
  await db.delete(schema.fragmentos).where(eq(schema.fragmentos.tenantId, TENANT_A));
  await db.delete(schema.fuentesConocimiento).where(eq(schema.fuentesConocimiento.tenantId, TENANT_A));
  const f = await crearFuente(TENANT_A, {
    titulo: "Garantía y devoluciones",
    texto: "Todos los productos tienen garantía de 12 meses por defectos de fábrica y devolución dentro de 7 días.",
  });
  if (f.ok) await publicarFuente(TENANT_A, f.id);
}

async function main() {
  await prepararDatos();
  const ctxA = { tenantId: TENANT_A };

  // ---------- 1. Lecturas: HTTP === adaptador local (tras viaje a JSON) ----------
  const rNegocio = await llamar("obtenerNegocio");
  ok(
    rNegocio.status === 200 && isDeepStrictEqual(rNegocio.json, viaJson(await local.obtenerNegocio(ctxA))),
    "obtenerNegocio: HTTP igual al adaptador local (cuerpo vacío)",
  );

  const rCatTodo = await llamar("buscarProductos", {});
  ok(
    rCatTodo.status === 200 && isDeepStrictEqual(rCatTodo.json, viaJson(await local.buscarProductos(ctxA, {}))),
    "buscarProductos (todo): HTTP igual al adaptador local",
  );

  const rCatBusq = await llamar("buscarProductos", { texto: "rotomartillo" });
  ok(
    rCatBusq.status === 200 && isDeepStrictEqual(rCatBusq.json, viaJson(await local.buscarProductos(ctxA, { texto: "rotomartillo" }))),
    "buscarProductos (texto): HTTP igual al adaptador local",
  );

  const rTarifas = await llamar("obtenerTarifas", {});
  ok(
    rTarifas.status === 200 && isDeepStrictEqual(rTarifas.json, viaJson(await local.obtenerTarifas(ctxA))),
    "obtenerTarifas: HTTP igual al adaptador local",
  );

  const entradaCot = { items: [{ productoId: "HE-001", cantidad: 1 }], entrega: "delivery" as const, zona: "Norte" };
  const rCot = await llamar("cotizarCarrito", entradaCot);
  ok(
    rCot.status === 200 && isDeepStrictEqual(rCot.json, viaJson(await local.cotizarCarrito(ctxA, entradaCot))),
    "cotizarCarrito: HTTP igual al adaptador local",
  );

  const rEstado0 = await llamar("estadoPedido", { resourceId: CLIENTE });
  ok(
    rEstado0.status === 200 && isDeepStrictEqual(rEstado0.json, viaJson(await local.estadoPedido(ctxA, { resourceId: CLIENTE }))),
    "estadoPedido (sin pedidos): HTTP igual al adaptador local",
  );

  const rPol = await llamar("consultarPoliticas", { texto: "garantía devolución", k: 2 });
  ok(
    rPol.status === 200 && Array.isArray(rPol.json) && rPol.json.length > 0 && isDeepStrictEqual(rPol.json, viaJson(await local.consultarPoliticas(ctxA, { texto: "garantía devolución", k: 2 }))),
    "consultarPoliticas: HTTP igual al adaptador local",
  );

  const rCtxPol = await llamar("contextoPoliticas", { texto: "¿cuántos meses de garantía tienen?" });
  ok(
    rCtxPol.status === 200 && isDeepStrictEqual(rCtxPol.json, viaJson(await local.contextoPoliticas(ctxA, { texto: "¿cuántos meses de garantía tienen?" }))),
    "contextoPoliticas: HTTP igual al adaptador local",
  );

  const rAgendaProx = await llamar("agendaDisponible", { max: 3 });
  const localAgendaProx = await local.agendaDisponible(ctxA, { max: 3 });
  ok(
    rAgendaProx.status === 200 && isDeepStrictEqual(rAgendaProx.json, viaJson(localAgendaProx)),
    "agendaDisponible (próximas): HTTP igual al adaptador local",
  );

  const primerDia = localAgendaProx.tipo === "proximas" ? localAgendaProx.proximas[0] : undefined;
  ok(!!primerDia && primerDia.horas.length > 0, "hay al menos una franja libre para probar agenda");
  if (primerDia) {
    const rAgendaDia = await llamar("agendaDisponible", { fecha: primerDia.fecha });
    ok(
      rAgendaDia.status === 200 && isDeepStrictEqual(rAgendaDia.json, viaJson(await local.agendaDisponible(ctxA, { fecha: primerDia.fecha }))),
      "agendaDisponible (por fecha): HTTP igual al adaptador local",
    );
  }

  for (const [nombre, cuerpo, fn] of [
    ["pedidosSinPagar", { resourceId: CLIENTE }, () => local.pedidosSinPagar(ctxA, { resourceId: CLIENTE })],
    ["hayPedidoPorPagar", { resourceId: CLIENTE }, () => local.hayPedidoPorPagar(ctxA, { resourceId: CLIENTE })],
    ["ultimoPedidoEnRevision", { resourceId: CLIENTE }, () => local.ultimoPedidoEnRevision(ctxA, { resourceId: CLIENTE })],
    ["tareaHumanaAbierta", { resourceId: CLIENTE }, () => local.tareaHumanaAbierta(ctxA, { resourceId: CLIENTE })],
    ["contextoEstadoPedido", { resourceId: CLIENTE, texto: "¿cómo va mi pedido?" }, () => local.contextoEstadoPedido(ctxA, { resourceId: CLIENTE, texto: "¿cómo va mi pedido?" })],
    ["respuestaEstadoPedido", { resourceId: CLIENTE, texto: "¿cómo va mi pedido?" }, () => local.respuestaEstadoPedido(ctxA, { resourceId: CLIENTE, texto: "¿cómo va mi pedido?" })],
    ["contextoAgenda", { resourceId: CLIENTE, texto: "quiero agendar una visita" }, () => local.contextoAgenda(ctxA, { resourceId: CLIENTE, texto: "quiero agendar una visita" })],
  ] as const) {
    const r = await llamar(nombre, cuerpo);
    ok(r.status === 200 && isDeepStrictEqual(r.json, viaJson(await fn())), `${nombre}: HTTP igual al adaptador local`);
  }

  // ---------- 2. Escrituras: el efecto se ve leyendo con el adaptador local ----------
  const rPed = await llamar("crearPedido", {
    resourceId: CLIENTE,
    tipoEntrega: "delivery",
    zona: "Zona Norte",
    // Montos FALSOS a propósito: el ARM los ignora y calcula los suyos desde el catálogo y las zonas (regla 2).
    items: [{ productoId: "HE-001", cantidad: 1, precio_unitario_bs: 1, subtotal_bs: 1 }],
    subtotal_bs: 1,
    envio_bs: 0,
    total_bs: 1,
  });
  const pedJson = rPed.json as { codigo?: string; total_bs?: number } | undefined;
  const sinPagarLocal = await local.pedidosSinPagar(ctxA, { resourceId: CLIENTE });
  ok(
    rPed.status === 200 && !!pedJson?.codigo && sinPagarLocal.some((p) => p.codigo === pedJson.codigo && p.total_bs === 1450),
    `crearPedido: creado vía HTTP (${pedJson?.codigo}) y visible en el adaptador local, con el total calculado por el ARM (1450, sin envío: el delivery se cotiza después del pago), no los montos falsos enviados`,
  );

  const rEstado1 = await llamar("estadoPedido", { resourceId: CLIENTE });
  ok(
    rEstado1.status === 200 && isDeepStrictEqual(rEstado1.json, viaJson(await local.estadoPedido(ctxA, { resourceId: CLIENTE }))),
    "estadoPedido (tras crear pedido): HTTP igual al adaptador local",
  );

  if (primerDia) {
    const hora = primerDia.horas[0];
    const rCita = await llamar("reservarCita", { resourceId: CLIENTE, tipo: "visita", fecha: primerDia.fecha, hora });
    const citas = await citasDeCliente(TENANT_A, CLIENTE);
    ok(
      rCita.status === 200 && (rCita.json as { ok?: boolean })?.ok === true && citas.some((c) => c.fecha === primerDia.fecha && c.hora === hora),
      `reservarCita: registrada vía HTTP (${primerDia.fecha} ${hora}) y visible en la base`,
    );
  }

  const rDato = await llamar("guardarDatoCliente", {
    resourceId: CLIENTE,
    texto: "Me llamo Carlos Pérez y mi dirección es Av. Banzer 450",
  });
  const ficha = await fichaDeCliente(TENANT_A, CLIENTE);
  ok(
    rDato.status === 200 && !!ficha?.nombre && !!ficha?.direccion,
    `guardarDatoCliente: guardado vía HTTP (nombre="${ficha?.nombre}", dirección="${ficha?.direccion}")`,
  );

  const rTarea = await llamar("crearTareaHumana", {
    resourceId: CLIENTE,
    threadId: "hilo-contrato",
    motivo: "pide_persona",
    resumen: "El cliente solicita hablar con una persona",
  });
  const tareaLocal = await local.tareaHumanaAbierta(ctxA, { resourceId: CLIENTE });
  ok(
    rTarea.status === 200 && (rTarea.json as { yaAbierta?: boolean })?.yaAbierta === false && tareaLocal?.motivo === "pide_persona",
    "crearTareaHumana: creada vía HTTP y visible en tareaHumanaAbierta local",
  );

  const rLib = await llamar("liberarReservasVencidas", {});
  const rIny = await llamar("registrarIntentoInyeccion", { resourceId: CLIENTE });
  ok(rLib.status === 200 && rIny.status === 200, "liberarReservasVencidas y registrarIntentoInyeccion responden 200");

  // ---------- 3. registrarComprobante (F1.2: Nova lee la imagen y envía imagen + datos leídos) ----------
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  const rComp = await llamar("registrarComprobante", { resourceId: CLIENTE, imagenBase64: PNG.toString("base64"), datosLeidos: { montoBs: 9999, nroOperacion: "OP-CONTRATO-1" } });
  const compJson = rComp.json as { registrado?: boolean; respuesta?: string } | undefined;
  ok(rComp.status === 200 && compJson?.registrado === true && /por validar/i.test(compJson.respuesta ?? ""), "registrarComprobante: imagen válida queda «por validar» (nunca «pago confirmado»)");
  ok(!/pago (confirmado|recibido|aprobado)/i.test(compJson?.respuesta ?? ""), "registrarComprobante: la respuesta no confirma el pago");
  const rCompMala = await llamar("registrarComprobante", { resourceId: CLIENTE, imagenBase64: Buffer.from("no soy una imagen").toString("base64") });
  ok(rCompMala.status === 200 && (rCompMala.json as { registrado?: boolean })?.registrado === false, "registrarComprobante: un archivo que no es imagen no se registra");
  const rCompSin = await llamar("registrarComprobante", { resourceId: CLIENTE });
  ok(rCompSin.status === 400, `registrarComprobante sin imagen devuelve 400 (recibido ${rCompSin.status})`);
  const rCompSinPedido = await llamar("registrarComprobante", { resourceId: "cli-sin-pedido", imagenBase64: PNG.toString("base64") });
  ok(rCompSinPedido.status === 200 && (rCompSinPedido.json as { registrado?: boolean })?.registrado === false, "registrarComprobante: sin pedido pendiente no se registra");

  // ---------- 4. Errores ----------
  // HE-002 tiene stock 0 en demo: el ARM lo rechaza ANTES de tocar nada (422). El 409 queda para la carrera entre clientes.
  const rStock = await llamar("crearPedido", { resourceId: CLIENTE, tipoEntrega: "recojo", zona: null, items: [{ productoId: "HE-002", cantidad: 1 }] });
  ok(
    rStock.status === 422 && (rStock.json as { codigo?: string })?.codigo === "PEDIDO_INVALIDO" && JSON.stringify(rStock.json).includes("no tiene stock"),
    `producto sin stock devuelve 422 PEDIDO_INVALIDO (recibido ${rStock.status})`,
  );
  const rId = await llamar("crearPedido", { resourceId: CLIENTE, tipoEntrega: "recojo", zona: null, items: [{ productoId: "NO-EXISTE", cantidad: 1 }] });
  ok(rId.status === 422, `producto inexistente devuelve 422 (recibido ${rId.status})`);
  const rCant = await llamar("crearPedido", { resourceId: CLIENTE, tipoEntrega: "recojo", zona: null, items: [{ productoId: "HE-001", cantidad: -3 }] });
  ok(rCant.status === 400, `cantidad negativa devuelve 400 (recibido ${rCant.status})`);

  const rVal = await llamar("crearPedido", { resourceId: CLIENTE, tipoEntrega: "recojo", zona: null, items: [] });
  ok(rVal.status === 400, `entrada inválida devuelve 400 (recibido ${rVal.status})`);

  const rMalJson = await llamar("buscarProductos", undefined, { rawBody: "{json-roto" });
  ok(rMalJson.status === 400, `JSON malformado devuelve 400 (recibido ${rMalJson.status})`);

  const r500 = await llamar("obtenerNegocio", {}, { tenantId: "tenant-inexistente-999" });
  ok(
    r500.status === 500 && !r500.texto.includes("db:seed") && !r500.texto.includes("stack"),
    `error inesperado devuelve 500 genérico sin detalles internos (recibido ${r500.status})`,
  );

  // ---------- 5. Seguridad ----------
  ok((await llamar("obtenerNegocio", {}, { auth: null })).status === 401, "sin Authorization → 401");
  ok((await llamar("obtenerNegocio", {}, { auth: "Bearer clave-incorrecta" })).status === 401, "clave incorrecta → 401");
  ok((await llamar("obtenerNegocio", {}, { auth: `Basic ${CLAVE_PRUEBA}` })).status === 401, "esquema no Bearer → 401");

  const claveAnt = process.env.ARM_SERVICE_KEY;
  delete process.env.ARM_SERVICE_KEY;
  ok((await llamar("obtenerNegocio", {}, { auth: `Bearer ${CLAVE_PRUEBA}` })).status === 401, "sin ARM_SERVICE_KEY configurada → 401");
  process.env.ARM_SERVICE_KEY = claveAnt;

  ok((await llamar("obtenerNegocio", {}, { tenantId: null })).status === 400, "sin X-Tenant-Id → 400");
  for (const malo of ["../etc", "demo;drop", "con espacios", "a/b"]) {
    ok((await llamar("obtenerNegocio", {}, { tenantId: malo })).status === 400, `X-Tenant-Id inválido ("${malo}") → 400`);
  }

  // tenantId en el cuerpo se IGNORA: manda el encabezado X-Tenant-Id (regla 3).
  const rBodyTenantNeg = await llamar("obtenerNegocio", { tenantId: TENANT_A }, { tenantId: TENANT_B });
  const rBodyTenantPed = await llamar("pedidosSinPagar", { tenantId: TENANT_A, resourceId: CLIENTE }, { tenantId: TENANT_B });
  const rBodyTenantTar = await llamar("tareaHumanaAbierta", { tenantId: TENANT_A, resourceId: CLIENTE }, { tenantId: TENANT_B });
  ok(
    rBodyTenantNeg.status === 200 && (rBodyTenantNeg.json as { tenantId?: string })?.tenantId === TENANT_B &&
      rBodyTenantPed.status === 200 && Array.isArray(rBodyTenantPed.json) && rBodyTenantPed.json.length === 0 &&
      rBodyTenantTar.status === 200 && rBodyTenantTar.json === null,
    "tenantId en el cuerpo se ignora: manda el encabezado X-Tenant-Id (aislamiento entre tenants)",
  );

  // Operaciones prohibidas NO existen (404).
  for (const prohibida of ["confirmarPago", "confirmar_pago", "editarPrecio", "editar_precio", "ajustarStock", "ajustar_stock", "aplicarDescuento", "aplicar_descuento", "toString", "constructor"]) {
    const r = await llamar(prohibida, {});
    ok(r.status === 404, `operación prohibida/inexistente "${prohibida}" → 404`);
  }

  // Aislamiento: TENANT_B no ve pedidos ni clientes de TENANT_A.
  const rBEstado = await llamar("estadoPedido", { resourceId: CLIENTE }, { tenantId: TENANT_B });
  const rBCita = await llamar("contextoEstadoPedido", { resourceId: CLIENTE, texto: "¿cómo va mi pedido?" }, { tenantId: TENANT_B });
  const fichaB = await fichaDeCliente(TENANT_B, CLIENTE);
  ok(
    rBEstado.status === 200 && Array.isArray(rBEstado.json) && rBEstado.json.length === 0 &&
      rBCita.status === 200 && !String((rBCita.json as { contexto?: string })?.contexto ?? "").includes(pedJson?.codigo ?? "P-0001") &&
      fichaB === null,
    "aislamiento: un tenant no ve pedidos ni datos de cliente de otro",
  );

  // ---------- 6. Punto 1: solicitarDevolucion (seguridad, items inválidos y tenantId ignorado) ----------
  const CLIENTE_DEV = "cli-contrato-dev";
  const rPedDev = await llamar("crearPedido", {
    resourceId: CLIENTE_DEV,
    tipoEntrega: "recojo",
    zona: null,
    items: [{ productoId: "PL-001", cantidad: 2 }],
  });
  const codDev = (rPedDev.json as { codigo: string }).codigo;

  // Pedido aún NO pagado → no elegible para devolución
  const rDevSinPagar = await llamar("solicitarDevolucion", {
    resourceId: CLIENTE_DEV,
    pedidoCodigo: codDev,
    motivo: "Compré de más",
    items: [{ productoId: "PL-001", cantidad: 1 }],
  });
  ok(
    rDevSinPagar.status === 200 && (rDevSinPagar.json as { ok?: boolean; motivo?: string })?.ok === false &&
      (rDevSinPagar.json as { motivo?: string })?.motivo === "pedido_no_elegible",
    "solicitarDevolucion: pedido aún no pagado → pedido_no_elegible",
  );

  // Pagar y aprobar el pedido en el ARM para habilitar devolución
  const compDev = await registrarComprobante(TENANT_A, {
    resourceId: CLIENTE_DEV,
    imagenRef: "comprobantes/test/dev-contrato.png",
    imagenMime: "image/png",
    extraido: { montoBs: 76, nroOperacion: "OP-CONTRATO-DEV-1", destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) },
  });
  if (compDev.ok) await aprobarComprobante(TENANT_A, compDev.comprobanteId, "dueno@tienda.test");

  // Pedido ajeno rechazado sin filtrar datos (otro cliente no sabe si está pagado ni qué productos tiene)
  const rDevAjeno = await llamar("solicitarDevolucion", {
    resourceId: "cli-intruso",
    pedidoCodigo: codDev,
    motivo: "Intento sobre pedido ajeno",
    items: [{ productoId: "PL-001", cantidad: 1 }],
  });
  const txtAjeno = JSON.stringify(rDevAjeno.json);
  ok(
    rDevAjeno.status === 200 && (rDevAjeno.json as { ok?: boolean; motivo?: string })?.ok === false &&
      (rDevAjeno.json as { motivo?: string })?.motivo === "pedido_no_existe" &&
      !txtAjeno.includes("PL-001") && !txtAjeno.includes("76") && !txtAjeno.includes(CLIENTE_DEV),
    "solicitarDevolucion: pedido ajeno rechazado con pedido_no_existe sin filtrar datos",
  );

  // tenantId en el cuerpo se ignora (con X-Tenant-Id = TENANT_B no ve el pedido de TENANT_A)
  const rDevTenantCuerpo = await llamar(
    "solicitarDevolucion",
    { tenantId: TENANT_A, resourceId: CLIENTE_DEV, pedidoCodigo: codDev, motivo: "Cruce de tenant", items: [{ productoId: "PL-001", cantidad: 1 }] },
    { tenantId: TENANT_B },
  );
  ok(
    rDevTenantCuerpo.status === 200 && (rDevTenantCuerpo.json as { ok?: boolean; motivo?: string })?.ok === false &&
      (rDevTenantCuerpo.json as { motivo?: string })?.motivo === "pedido_no_existe",
    "solicitarDevolucion: tenantId en el cuerpo ignorado (manda X-Tenant-Id)",
  );

  // Ítems inválidos: lista vacía (400), cantidad 0 (400), producto que no pertenece al pedido (items_invalidos), cantidad mayor a la comprada (cantidad_excedida)
  ok(
    (await llamar("solicitarDevolucion", { resourceId: CLIENTE_DEV, pedidoCodigo: codDev, motivo: "Mal", items: [] })).status === 400 &&
      (await llamar("solicitarDevolucion", { resourceId: CLIENTE_DEV, pedidoCodigo: codDev, motivo: "Mal", items: [{ productoId: "PL-001", cantidad: 0 }] })).status === 400,
    "solicitarDevolucion: items vacíos o cantidad <= 0 → 400 ENTRADA_INVALIDA",
  );
  const rDevProdAjeno = await llamar("solicitarDevolucion", {
    resourceId: CLIENTE_DEV,
    pedidoCodigo: codDev,
    motivo: "No me sirvió",
    items: [{ productoId: "HE-001", cantidad: 1 }],
  });
  const rDevExceso = await llamar("solicitarDevolucion", {
    resourceId: CLIENTE_DEV,
    pedidoCodigo: codDev,
    motivo: "No me sirvió",
    items: [{ productoId: "PL-001", cantidad: 5 }],
  });
  ok(
    (rDevProdAjeno.json as { ok?: boolean; motivo?: string })?.ok === false &&
      (rDevProdAjeno.json as { motivo?: string })?.motivo === "items_invalidos" &&
      (rDevExceso.json as { ok?: boolean; motivo?: string })?.ok === false &&
      (rDevExceso.json as { motivo?: string })?.motivo === "cantidad_excedida",
    "solicitarDevolucion: producto fuera del pedido (items_invalidos) y exceso de unidades (cantidad_excedida) rechazados",
  );

  // Solicitud válida: crea devolución y monto estimado calculado por el ARM
  const rDevOk = await llamar("solicitarDevolucion", {
    resourceId: CLIENTE_DEV,
    pedidoCodigo: codDev.toLowerCase(),
    motivo: "Llegó con empaque dañado",
    items: [{ productoId: "PL-001", cantidad: 1 }],
  });
  const devsEnBd = await listarDevoluciones(TENANT_A, codDev);
  ok(
    rDevOk.status === 200 &&
      (rDevOk.json as { ok?: boolean; montoEstimadoBs?: number })?.ok === true &&
      (rDevOk.json as { montoEstimadoBs?: number })?.montoEstimadoBs === 38 &&
      devsEnBd.length === 1 &&
      devsEnBd[0].estado === "solicitada",
    "solicitarDevolucion: solicitud válida registrada en estado 'solicitada' con monto calculado por el ARM (Bs 38)",
  );

  // ---------- 7. Punto 2: cancelarPedido (dueño del pedido, pagado, tenantId del cuerpo, stock e historial) ----------
  const CLIENTE_CAN = "cli-contrato-cancel";
  const stockPl = async () => (await db.select().from(schema.productos).where(eq(schema.productos.id, "PL-003")).then((r) => r.find((x) => x.tenantId === TENANT_A)))!.stock;
  const stockAntesCan = await stockPl();
  const rPedCan = await llamar("crearPedido", { resourceId: CLIENTE_CAN, tipoEntrega: "recojo", zona: null, items: [{ productoId: "PL-003", cantidad: 2 }] });
  const codCan = (rPedCan.json as { codigo: string }).codigo;

  const rCanAjeno = await llamar("cancelarPedido", { resourceId: "cli-intruso", codigo: codCan });
  const txtCanAjeno = JSON.stringify(rCanAjeno.json);
  ok(
    rCanAjeno.status === 200 && (rCanAjeno.json as { ok?: boolean; motivo?: string })?.ok === false && (rCanAjeno.json as { motivo?: string })?.motivo === "no_existe" &&
      !txtCanAjeno.includes("PL-003") && !txtCanAjeno.includes(CLIENTE_CAN),
    "cancelarPedido: pedido ajeno rechazado (no_existe) sin filtrar datos",
  );
  const rCanTenant = await llamar("cancelarPedido", { tenantId: TENANT_A, resourceId: CLIENTE_CAN, codigo: codCan }, { tenantId: TENANT_B });
  ok((rCanTenant.json as { motivo?: string })?.motivo === "no_existe" && (await stockPl()) === stockAntesCan - 2, "cancelarPedido: tenantId del cuerpo ignorado (manda X-Tenant-Id; el pedido de A sigue intacto)");
  ok((await llamar("cancelarPedido", { resourceId: CLIENTE_CAN })).status === 400, "cancelarPedido sin código → 400");

  const rCanOk = await llamar("cancelarPedido", { resourceId: CLIENTE_CAN, codigo: codCan.toLowerCase() });
  const histCan = await leerHistorialPedido(TENANT_A, codCan);
  const movLib = await db.select().from(schema.movimientosStock).then((r) => r.filter((m) => m.tenantId === TENANT_A && m.referencia === codCan && m.tipo === "liberacion"));
  ok(
    (rCanOk.json as { ok?: boolean })?.ok === true && (await stockPl()) === stockAntesCan && movLib.length === 1 &&
      histCan.some((h) => h.carril === "pedido" && h.estadoNuevo === "cancelado"),
    "cancelarPedido: pedido sin pagar se cancela, libera el stock (movimiento 'liberacion') y queda en historial_pedido",
  );
  const rCanDos = await llamar("cancelarPedido", { resourceId: CLIENTE_CAN, codigo: codCan });
  ok((rCanDos.json as { motivo?: string })?.motivo === "ya_cancelado", "cancelarPedido: cancelar dos veces → ya_cancelado (no devuelve el stock dos veces)");

  // Pedido PAGADO: NO se cancela; el resultado pide derivar a una persona.
  const stockAntesPag = await stockPl();
  const rPedPag = await llamar("crearPedido", { resourceId: CLIENTE_CAN, tipoEntrega: "recojo", zona: null, items: [{ productoId: "PL-003", cantidad: 1 }] });
  const codPag = (rPedPag.json as { codigo: string; total_bs: number }).codigo;
  const compPag = await registrarComprobante(TENANT_A, { resourceId: CLIENTE_CAN, imagenRef: "comprobantes/test/can-pagado.png", imagenMime: "image/png", extraido: { montoBs: (rPedPag.json as { total_bs: number }).total_bs, nroOperacion: "OP-CONTRATO-CAN-1", destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) } });
  if (compPag.ok) await aprobarComprobante(TENANT_A, compPag.comprobanteId, "dueno@tienda.test");
  const rCanPag = await llamar("cancelarPedido", { resourceId: CLIENTE_CAN, codigo: codPag });
  const [pedPagBd] = await db.select().from(schema.pedidos).then((r) => r.filter((x) => x.tenantId === TENANT_A && x.codigo === codPag));
  ok(
    (rCanPag.json as { ok?: boolean; motivo?: string; requierePersona?: boolean })?.ok === false &&
      (rCanPag.json as { motivo?: string })?.motivo === "ya_pagado" &&
      (rCanPag.json as { requierePersona?: boolean })?.requierePersona === true &&
      pedPagBd.estado === "pagado" && (await stockPl()) === stockAntesPag - 1,
    "cancelarPedido: pedido PAGADO no se cancela (ya_pagado, requierePersona) y el stock no se toca",
  );

  // ---------- 8. Punto 3: cotizarCarrito con envío por cotizar (negocio con delivery externo) ----------
  const TENANT_C = "demo-contrato-c";
  await sembrar(TENANT_C, "demo");
  await db.delete(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, TENANT_C));
  const [negC] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, TENANT_C));
  await db.update(schema.negocios).set({ config: { ...(negC.config as Record<string, unknown>), entrega: { delivery: true, cotizar_externo: true } } }).where(eq(schema.negocios.tenantId, TENANT_C));
  const rCotExt = await llamar("cotizarCarrito", { items: [{ productoId: "HE-001", cantidad: 1 }], entrega: "delivery" }, { tenantId: TENANT_C });
  const cj = rCotExt.json as { ok?: boolean; envioPorCotizar?: boolean; subtotal_bs?: number; envio_bs?: number | null; total_bs?: number | null };
  ok(
    rCotExt.status === 200 && cj.ok === true && cj.envioPorCotizar === true && cj.subtotal_bs === 1450 && cj.envio_bs === null && cj.total_bs === 1450,
    "cotizarCarrito con envío por cotizar: subtotal 1450, envío null (nada inventado), total = productos 1450 y envioPorCotizar: true",
  );
  ok(isDeepStrictEqual(rCotExt.json, viaJson(await local.cotizarCarrito({ tenantId: TENANT_C }, { items: [{ productoId: "HE-001", cantidad: 1 }], entrega: "delivery" }))), "cotizarCarrito por cotizar: HTTP igual al adaptador local");
  const rCotMontoFalso = await llamar("cotizarCarrito", { items: [{ productoId: "HE-001", cantidad: 1, precio_bs: 1 }], entrega: "recojo", total_bs: 1, tenantId: TENANT_A });
  ok((rCotMontoFalso.json as { total_bs?: number }).total_bs === 1450, "cotizarCarrito: montos o tenantId falsos en el cuerpo se ignoran (total 1450 calculado por el ARM)");
  const rCotZonaMala = await llamar("cotizarCarrito", { items: [{ productoId: "HE-001", cantidad: 1 }], entrega: "delivery", zona: "Atlantida" });
  ok((rCotZonaMala.json as { ok?: boolean; envioPorCotizar?: boolean }).ok === true && (rCotZonaMala.json as { envioPorCotizar?: boolean }).envioPorCotizar === true, "cotizarCarrito: una zona enviada se ignora (el delivery siempre se cotiza después)");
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
