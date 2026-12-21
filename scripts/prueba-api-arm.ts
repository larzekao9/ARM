/**
 * PRUEBA DE LA API HTTP v1 DEL ARM (docs/plan-integracion-agente-arm.md · Fase 1).
 * Verifica:
 * 1. Credenciales por negocio (401 sin clave/revocada, 400 sin X-Tenant-Id, 403 tenant cruzado).
 * 2. Operaciones prohibidas (confirmarPago, editarPrecio, ajustarStock, aplicarDescuento, aprobarReembolso) → 404.
 * 3. `tenantId` en el cuerpo es ignorado: manda `X-Tenant-Id`.
 * 4. Contrato de las 11 operaciones (buscarProductos, cotizarCarrito, crearPedido, estadoDePedido,
 *    registrarComprobante, cancelarPedido, registrarDatosDelivery, elegirPagoEnvio,
 *    solicitarDevolucion, consultarPoliticas, pedirPersona).
 * 5. Aislamiento de cliente ajeno en `estadoDePedido` → 404.
 * 6. Idempotencia en 4 casos: faltante (400), repetida idéntica (200 replay), parámetros distintos (422), en curso (409).
 * 7. Límite de tasa por credencial (429 + Retry-After) y auditoría sin PII.
 */
import { and, eq } from "drizzle-orm";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { db, schema } from "../arm/src/models/db";
import { altaProducto } from "../arm/src/casos-de-uso/alta-producto";
import { crearCredencialApi, hashParametros, limpiarLimiteTasa, revocarCredencialApi } from "../arm/src/models/api-arm";
import { crearFuente, publicarFuente } from "../arm/src/models/conocimiento";
import { guardarTiendaNegocio } from "../arm/src/models/negocio";
import { aprobarComprobante } from "../arm/src/models/pagos";
import { avanzarEntrega, cotizarEnvioDePedido } from "../arm/src/models/pedidos";
import { manejarOperacionApiV1 } from "../arm/src/controllers/api-arm";

let fallos = 0;
function ok(cond: boolean, msg: string) {
  if (cond) console.log(`  ✅ ${msg}`);
  else {
    fallos++;
    console.log(`  ❌ ${msg}`);
  }
}

// PNG 1x1 válido
const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function reqApi(
  operacion: string,
  opts: {
    token?: string;
    tenantId?: string;
    idempotencyKey?: string;
    body?: unknown;
  },
) {
  const headers = new Headers({ "content-type": "application/json" });
  if (opts.token) headers.set("authorization", `Bearer ${opts.token}`);
  if (opts.tenantId) headers.set("x-tenant-id", opts.tenantId);
  if (opts.idempotencyKey) headers.set("idempotency-key", opts.idempotencyKey);
  return manejarOperacionApiV1(
    new Request(`http://localhost:3000/api/arm/v1/${operacion}`, {
      method: "POST",
      headers,
      body: opts.body === undefined ? "{}" : JSON.stringify(opts.body),
    }),
    operacion,
  );
}

async function limpiarTenant(tenantId: string) {
  await db.delete(schema.auditoria).where(eq(schema.auditoria.tenantId, tenantId));
  await db.delete(schema.movimientosStock).where(eq(schema.movimientosStock.tenantId, tenantId));
  await db.delete(schema.reembolsos).where(eq(schema.reembolsos.tenantId, tenantId));
  await db.delete(schema.devoluciones).where(eq(schema.devoluciones.tenantId, tenantId));
  await db.delete(schema.envios).where(eq(schema.envios.tenantId, tenantId));
  await db.delete(schema.cotizacionesEnvio).where(eq(schema.cotizacionesEnvio.tenantId, tenantId));
  await db.delete(schema.comprobantes).where(eq(schema.comprobantes.tenantId, tenantId));
  await db.delete(schema.ventas).where(eq(schema.ventas.tenantId, tenantId));
  await db.delete(schema.contadoresVenta).where(eq(schema.contadoresVenta.tenantId, tenantId));
  await db.delete(schema.pedidos).where(eq(schema.pedidos.tenantId, tenantId));
  await db.delete(schema.contadoresPedido).where(eq(schema.contadoresPedido.tenantId, tenantId));
  await db.delete(schema.productos).where(eq(schema.productos.tenantId, tenantId));
  await db.delete(schema.categorias).where(eq(schema.categorias.tenantId, tenantId));
  await db.delete(schema.clientes).where(eq(schema.clientes.tenantId, tenantId));
  await db.delete(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, tenantId));
  await db.delete(schema.fragmentos).where(eq(schema.fragmentos.tenantId, tenantId));
  await db.delete(schema.fuentesConocimiento).where(eq(schema.fuentesConocimiento.tenantId, tenantId));
  await db.delete(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantId));
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
}

async function main() {
  const suf = Date.now();
  const negA = await crearNegocioYCuenta({
    nombreNegocio: `Ferretería API A ${suf}`,
    rubro: "ferretería",
    nombre: "Dueño A",
    email: `api-a-${suf}@ejemplo.test`,
    clave: "clave-larga-123",
    plan: "prueba",
  });
  const negB = await crearNegocioYCuenta({
    nombreNegocio: `Ferretería API B ${suf}`,
    rubro: "ferretería",
    nombre: "Dueño B",
    email: `api-b-${suf}@ejemplo.test`,
    clave: "clave-larga-123",
    plan: "prueba",
  });
  if (!negA.ok) throw new Error(negA.error);
  if (!negB.ok) throw new Error(negB.error);
  const tenantA = negA.tenantId;
  const tenantB = negB.tenantId;

  try {
    // Configurar catálogo, destinatarios y política en tenantA
    const prod = await altaProducto(
      tenantA,
      {
        id: "MART-01",
        nombre: "Martillo Carpintero 16oz",
        categoria: "Herramientas",
        precioBs: 85,
        stock: 10,
        marca: "Truper",
        descripcion: "Mango de madera",
      },
      "dueno-a",
    );
    if (!prod.ok) throw new Error(`No se pudo crear producto: ${prod.error}`);

    await altaProducto(
      tenantA,
      {
        id: "INAC-01",
        nombre: "Producto Inactivo",
        categoria: "Herramientas",
        precioBs: 50,
        stock: 5,
      },
      "dueno-a",
    );
    await db
      .update(schema.productos)
      .set({ activo: false })
      .where(and(eq(schema.productos.tenantId, tenantA), eq(schema.productos.id, "INAC-01")));

    const [negFila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantA));
    const cfg = (negFila.config as Record<string, unknown>) ?? {};
    await db
      .update(schema.negocios)
      .set({
        config: {
          ...cfg,
          destinatarios_validos: ["Ferretería API A"],
          entrega: { delivery: true, cotizar_externo: true },
        },
      })
      .where(eq(schema.negocios.tenantId, tenantA));

    const fuente = await crearFuente(tenantA, {
      titulo: "Garantías y devoluciones",
      texto: "Las herramientas tienen 30 días de garantía por defecto de fábrica presentando el comprobante.",
    });
    if (fuente.ok) await publicarFuente(tenantA, fuente.id);

    const credA = await crearCredencialApi(tenantA, { nombre: "Agente A", limitePorMinuto: 100 });
    const credRevocada = await crearCredencialApi(tenantA, { nombre: "Agente Revocada", limitePorMinuto: 100 });
    await revocarCredencialApi(tenantA, credRevocada.id);

    console.log("1) Autenticación y aislamiento de negocio");
    {
      const r400 = await reqApi("buscarProductos", { token: credA.clave });
      ok(r400.status === 400 && (await r400.json()).codigo === "tenant_invalido", "sin X-Tenant-Id → 400 tenant_invalido");

      const r401 = await reqApi("buscarProductos", { tenantId: tenantA, token: "clave-invalida-1234567890" });
      ok(r401.status === 401 && (await r401.json()).codigo === "no_autorizado", "token inválido → 401 no_autorizado");

      const rRev = await reqApi("buscarProductos", { tenantId: tenantA, token: credRevocada.clave });
      ok(rRev.status === 401 && (await rRev.json()).codigo === "no_autorizado", "credencial revocada → 401 no_autorizado");

      const r403 = await reqApi("buscarProductos", { tenantId: tenantB, token: credA.clave });
      ok(
        r403.status === 403 && (await r403.json()).codigo === "credencial_no_corresponde",
        "credencial de A usada con X-Tenant-Id B → 403 credencial_no_corresponde",
      );
    }

    console.log("2) Operaciones prohibidas → 404");
    for (const prohibida of ["confirmarPago", "editarPrecio", "ajustarStock", "aplicarDescuento", "aprobarReembolso", "registrarReembolso"]) {
      const r = await reqApi(prohibida, { tenantId: tenantA, token: credA.clave, body: {} });
      ok(r.status === 404 && (await r.json()).codigo === "operacion_no_encontrada", `operación prohibida "${prohibida}" → 404`);
    }

    console.log("3) Catálogo (solo activos), tenantId del cuerpo ignorado y cotización");
    {
      const r = await reqApi("buscarProductos", {
        tenantId: tenantA,
        token: credA.clave,
        body: { tenantId: tenantB, texto: "martillo" },
      });
      const data = await r.json();
      ok(r.status === 200 && data.productos.length === 1 && data.productos[0].id === "MART-01", "buscarProductos ignora tenantId del cuerpo y devuelve solo activos");

      const rTodos = await reqApi("buscarProductos", { tenantId: tenantA, token: credA.clave, body: {} });
      const todos = await rTodos.json();
      ok(!todos.productos.some((p: { id: string }) => p.id === "INAC-01"), "buscarProductos excluye productos inactivos");

      const rCot = await reqApi("cotizarCarrito", {
        tenantId: tenantA,
        token: credA.clave,
        body: { items: [{ productoId: "MART-01", cantidad: 2 }], entrega: "delivery" },
      });
      const cot = await rCot.json();
      ok(rCot.status === 200 && cot.subtotal_bs === 170 && cot.envioPorCotizar === true, "cotizarCarrito calcula subtotal en ARM y marca envioPorCotizar");
    }

    console.log("4) Idempotencia en 4 casos + crearPedido + estadoDePedido (aislamiento de cliente)");
    const cliente1 = "wa:+59170000001";
    const clienteAjeno = "wa:+59170000002";
    let codigoPedido1 = "";
    {
      // Caso 1: sin Idempotency-Key en escritura → 400
      const rSinKey = await reqApi("crearPedido", {
        tenantId: tenantA,
        token: credA.clave,
        body: { resourceId: cliente1, tipoEntrega: "delivery", zona: null, items: [{ productoId: "MART-01", cantidad: 2 }] },
      });
      ok(rSinKey.status === 400 && (await rSinKey.json()).codigo === "idempotency_key_requerida", "escritura sin Idempotency-Key → 400");

      // Caso 2: primera ejecución + repetición con misma clave y mismos parámetros → misma respuesta sin descontar stock 2 veces
      const key1 = `idem-pedido-${suf}`;
      const bodyPedido = {
        resourceId: cliente1,
        tipoEntrega: "delivery",
        zona: null,
        nombreCliente: "Luis Ángel",
        items: [{ productoId: "MART-01", cantidad: 2 }],
      };
      const r1 = await reqApi("crearPedido", { tenantId: tenantA, token: credA.clave, idempotencyKey: key1, body: bodyPedido });
      const ped1 = await r1.json();
      codigoPedido1 = ped1.codigo;
      ok(r1.status === 200 && typeof codigoPedido1 === "string" && ped1.total_bs === 170, "crearPedido crea pedido y calcula total en ARM");
      const [ficha] = await db
        .select({ nombre: schema.clientes.nombre })
        .from(schema.clientes)
        .where(and(eq(schema.clientes.tenantId, tenantA), eq(schema.clientes.resourceId, cliente1)));
      ok(ficha?.nombre === "Luis Ángel", `crearPedido guarda el nombre que dio el cliente en su ficha (quedó «${ficha?.nombre}»)`);

      const r2 = await reqApi("crearPedido", { tenantId: tenantA, token: credA.clave, idempotencyKey: key1, body: bodyPedido });
      const ped2 = await r2.json();
      const [prodTrasReplay] = await db
        .select({ stock: schema.productos.stock })
        .from(schema.productos)
        .where(and(eq(schema.productos.tenantId, tenantA), eq(schema.productos.id, "MART-01")));
      ok(
        r2.status === 200 && ped2.codigo === codigoPedido1 && r2.headers.get("x-idempotency-replay") === "true" && prodTrasReplay.stock === 8,
        "idempotencia repetida devuelve mismo pedido y no descuenta stock dos veces",
      );

      // Caso 3: misma clave + parámetros distintos → 422
      const r3 = await reqApi("crearPedido", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: key1,
        body: { ...bodyPedido, items: [{ productoId: "MART-01", cantidad: 3 }] },
      });
      ok(r3.status === 422 && (await r3.json()).codigo === "idempotency_conflicto_parametros", "misma clave con parámetros distintos → 422");

      // Caso 4: clave en curso → 409
      const keyEnCurso = `idem-curso-${suf}`;
      const bodyEnCurso = { resourceId: cliente1, resumen: "Consulta", detalle: null, pedidoCodigo: null };
      await db.insert(schema.idempotenciaArm).values({
        tenantId: tenantA,
        clave: keyEnCurso,
        operacion: "pedirPersona",
        hashParametros: hashParametros(bodyEnCurso),
        estado: "en_curso",
        expiraEn: new Date(Date.now() + 3600_000),
      });
      const r4 = await reqApi("pedirPersona", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: keyEnCurso,
        body: bodyEnCurso,
      });
      ok(r4.status === 409 && (await r4.json()).codigo === "idempotency_en_curso", "clave en curso → 409 idempotency_en_curso");

      // estadoDePedido: dueño ve su pedido, cliente ajeno recibe 404
      const rPropio = await reqApi("estadoDePedido", {
        tenantId: tenantA,
        token: credA.clave,
        body: { resourceId: cliente1, codigo: codigoPedido1 },
      });
      const dataPropio = await rPropio.json();
      ok(rPropio.status === 200 && dataPropio.pedidos.length === 1 && dataPropio.pedidos[0].codigo === codigoPedido1, "estadoDePedido devuelve el pedido al cliente dueño");

      const rAjeno = await reqApi("estadoDePedido", {
        tenantId: tenantA,
        token: credA.clave,
        body: { resourceId: clienteAjeno, codigo: codigoPedido1 },
      });
      ok(rAjeno.status === 404 && (await rAjeno.json()).codigo === "pedido_no_existe", "estadoDePedido rechaza pedido de otro cliente con 404");

      // ARM #3: la credencial es válida para el negocio, no para reemplazar
      // pedidos de otro resourceId. La API debe devolver un error genérico.
      const pedidosAntes = await db.select().from(schema.pedidos).where(eq(schema.pedidos.tenantId, tenantA));
      const rReemplazoAjeno = await reqApi("crearPedido", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-reemplazo-ajeno-${suf}`,
        body: { ...bodyPedido, resourceId: clienteAjeno, reemplazar: [codigoPedido1] },
      });
      const errorAjeno = await rReemplazoAjeno.json();
      const rReemplazoInexistente = await reqApi("crearPedido", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-reemplazo-inexistente-${suf}`,
        body: { ...bodyPedido, resourceId: clienteAjeno, reemplazar: ["P-99999"] },
      });
      const errorInexistente = await rReemplazoInexistente.json();
      const pedidosDespues = await db.select().from(schema.pedidos).where(eq(schema.pedidos.tenantId, tenantA));
      const [prodTrasRechazo] = await db.select({ stock: schema.productos.stock }).from(schema.productos)
        .where(and(eq(schema.productos.tenantId, tenantA), eq(schema.productos.id, "MART-01")));
      ok(
        rReemplazoAjeno.status === 422 && rReemplazoInexistente.status === 422 &&
        errorAjeno.codigo === "pedido_invalido" && JSON.stringify(errorAjeno) === JSON.stringify(errorInexistente),
        "crearPedido rechaza reemplazo ajeno con 422 genérico (sin revelar existencia)",
      );
      ok(
        pedidosDespues.length === pedidosAntes.length &&
        pedidosDespues.some(p => p.codigo === codigoPedido1 && p.resourceId === cliente1 && p.pedidoEstado === "creado") &&
        prodTrasRechazo.stock === prodTrasReplay.stock,
        "reemplazo ajeno rechazado sin cancelar ni crear pedido ni alterar stock",
      );
    }

    console.log("5) Comprobante (por_validar), delivery tras pago, devolución, cancelación, políticas y pedirPersona");
    {
      // Registrar comprobante
      const hoy = new Date().toISOString().slice(0, 10);
      const rComp = await reqApi("registrarComprobante", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-comp-${suf}`,
        body: {
          resourceId: cliente1,
          imagenBase64: PNG_1X1_BASE64,
          datosLeidos: { montoBs: 170, fechaOperacion: hoy, nroOperacion: `OP-${suf}`, destinatario: "Ferretería API A" },
        },
      });
      const comp = await rComp.json();
      ok(rComp.status === 200 && comp.ok === true && comp.estado === "por_validar", "registrarComprobante deja el pago en por_validar (nunca pagado)");

      // Dueño aprueba en panel (fuera de la API del agente)
      const aprob = await aprobarComprobante(tenantA, comp.comprobanteId, "dueno-a");
      ok(aprob.ok === true, "panel aprueba comprobante del pedido");

      // Intentar cancelar pedido ya pagado → 409 ya_pagado
      const rCancPag = await reqApi("cancelarPedido", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-canc-pag-${suf}`,
        body: { resourceId: cliente1, codigo: codigoPedido1 },
      });
      ok(rCancPag.status === 409 && (await rCancPag.json()).codigo === "ya_pagado", "cancelarPedido en pedido pagado → 409 ya_pagado");

      // Delivery después del pago: registrar datos → dueño cotiza → cliente elige modalidad
      const rDel = await reqApi("registrarDatosDelivery", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-del-${suf}`,
        body: { resourceId: cliente1, texto: "Av. Banzer km 4 casa 12, cel 70012345", pedidoCodigo: codigoPedido1 },
      });
      const del = await rDel.json();
      ok(rDel.status === 200 && del.ok === true && del.pedidoCodigo === codigoPedido1, "registrarDatosDelivery registra datos de entrega");

      const cotEnv = await cotizarEnvioDePedido(tenantA, codigoPedido1, {
        costoClienteBs: 25,
        transportista: "Moto Express",
        usuario: "dueno-a",
      });
      ok(cotEnv.ok === true, "panel cotiza envío externo");

      const rPagoEnv = await reqApi("elegirPagoEnvio", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-pago-env-${suf}`,
        body: { resourceId: cliente1, modalidad: "directo", pedidoCodigo: codigoPedido1 },
      });
      const pagoEnv = await rPagoEnv.json();
      ok(rPagoEnv.status === 200 && pagoEnv.ok === true && pagoEnv.modalidad === "directo", "elegirPagoEnvio acepta modalidad directo");

      // Avanzar entrega a entregado para probar solicitarDevolucion
      await avanzarEntrega(tenantA, codigoPedido1, "dueno-a"); // preparando
      await avanzarEntrega(tenantA, codigoPedido1, "dueno-a"); // en_camino
      await avanzarEntrega(tenantA, codigoPedido1, "dueno-a"); // entregado

      const rDev = await reqApi("solicitarDevolucion", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-dev-${suf}`,
        body: {
          resourceId: cliente1,
          pedidoCodigo: codigoPedido1,
          motivo: "El mango vino rajado",
          items: [{ productoId: "MART-01", cantidad: 1 }],
        },
      });
      const dev = await rDev.json();
      ok(rDev.status === 200 && dev.ok === true && dev.montoEstimadoBs === 85, "solicitarDevolucion crea solicitud y tarea humana");

      // Cancelar pedido sin pagar (otro pedido)
      const rPed2 = await reqApi("crearPedido", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-ped2-${suf}`,
        body: { resourceId: cliente1, tipoEntrega: "recojo", zona: null, items: [{ productoId: "MART-01", cantidad: 1 }] },
      });
      const ped2 = await rPed2.json();
      const rCanc2 = await reqApi("cancelarPedido", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-canc2-${suf}`,
        body: { resourceId: cliente1, codigo: ped2.codigo },
      });
      const canc2 = await rCanc2.json();
      ok(rCanc2.status === 200 && canc2.ok === true && canc2.stockRestaurado === true, "cancelarPedido sin pagar cancela y restaura stock");

      // Consultar políticas
      const rPol = await reqApi("consultarPoliticas", {
        tenantId: tenantA,
        token: credA.clave,
        body: { texto: "garantia herramientas" },
      });
      const pol = await rPol.json();
      ok(rPol.status === 200 && pol.hallazgos.length >= 1, "consultarPoliticas devuelve fragmentos publicados");

      // Información del negocio (y aislamiento entre tenantA y tenantB)
      await db
        .update(schema.negocios)
        .set({ recojoDireccion: "Av. Central 100", recojoHorario: "Lun-Sab 08:30-18:00" })
        .where(eq(schema.negocios.tenantId, tenantA));
      const rInfoA = await reqApi("informacionNegocio", {
        tenantId: tenantA,
        token: credA.clave,
        body: {},
      });
      const infoA = await rInfoA.json();
      ok(
        rInfoA.status === 200 &&
          infoA.nombre.includes("Ferretería API A") &&
          infoA.recojoDireccion === "Av. Central 100" &&
          infoA.recojoHorario === "Lun-Sab 08:30-18:00" &&
          Array.isArray(infoA.metodosPago) &&
          infoA.qr === null,
        "informacionNegocio devuelve datos del negocio A sin mezclar con B",
      );
      const rInfoCruzado = await reqApi("informacionNegocio", {
        tenantId: tenantB,
        token: credA.clave,
        body: {},
      });
      ok(rInfoCruzado.status === 403, "informacionNegocio rechaza acceso cruzado entre negocios (403)");

      // Enlaces de la tienda web (§5): apagada → null; encendida → URL con ARM_URL_PUBLICA y /p/<codigo>
      ok(infoA.enlaceTienda === null, "con tienda apagada, informacionNegocio.enlaceTienda === null");
      const rCatApagada = await reqApi("buscarProductos", { tenantId: tenantA, token: credA.clave, body: {} });
      const catApagada = await rCatApagada.json();
      ok(
        rCatApagada.status === 200 &&
          catApagada.productos.length > 0 &&
          catApagada.productos.every((p: { enlace?: string | null }) => p.enlace === null),
        "con tienda apagada, buscarProductos devuelve enlace === null",
      );
      ok(
        catApagada.productos.every(
          (p: { enlaceCategoria?: string | null; foto?: string | null }) => p.enlaceCategoria === null && p.foto === null,
        ),
        "con tienda apagada, buscarProductos devuelve enlaceCategoria === null y foto === null",
      );

      const prevUrlPublica = process.env.ARM_URL_PUBLICA;
      process.env.ARM_URL_PUBLICA = "https://arm.ejemplo.test";
      try {
        const slugPrueba = `ferreteria-api-${suf}`;
        const gTienda = await guardarTiendaNegocio(tenantA, { activa: true, slug: slugPrueba, whatsapp: "59171234567" }, "dueno@a");
        ok(gTienda.ok, "enciende tienda web para negocio A");

        const rInfoOn = await reqApi("informacionNegocio", { tenantId: tenantA, token: credA.clave, body: {} });
        const infoOn = await rInfoOn.json();
        ok(
          rInfoOn.status === 200 && infoOn.enlaceTienda === `https://arm.ejemplo.test/tienda/${slugPrueba}`,
          "con tienda encendida, informacionNegocio.enlaceTienda usa ARM_URL_PUBLICA",
        );

        const rCatOn = await reqApi("buscarProductos", { tenantId: tenantA, token: credA.clave, body: {} });
        const catOn = await rCatOn.json();
        ok(
          rCatOn.status === 200 &&
            catOn.productos.length > 0 &&
            catOn.productos.every(
              (p: { id: string; enlace?: string | null }) =>
                typeof p.enlace === "string" &&
                p.enlace.startsWith("https://arm.ejemplo.test/tienda/") &&
                p.enlace.endsWith(`/p/${encodeURIComponent(p.id)}`),
            ),
          "con tienda encendida, buscarProductos devuelve enlace que empieza por ARM_URL_PUBLICA y termina en /p/<codigo>",
        );
        const base = `https://arm.ejemplo.test/tienda/${slugPrueba}`;
        ok(
          catOn.productos.every(
            (p: { enlaceCategoria?: string | null }) =>
              typeof p.enlaceCategoria === "string" && p.enlaceCategoria.startsWith(`${base}/c/`),
          ),
          "con tienda encendida, cada producto trae enlaceCategoria a /c/<categoria> de su tienda",
        );
        ok(
          catOn.productos.every(
            (p: { foto?: string | null }) => p.foto === null || (typeof p.foto === "string" && p.foto.startsWith(`${base}/foto/`)),
          ),
          "con tienda encendida, foto es null o una URL pública /foto/<archivo> de su tienda",
        );
      } finally {
        if (prevUrlPublica === undefined) delete process.env.ARM_URL_PUBLICA;
        else process.env.ARM_URL_PUBLICA = prevUrlPublica;
      }

      // Pedir persona (`atencion_cliente`)
      const rPers = await reqApi("pedirPersona", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-pers-${suf}`,
        body: {
          resourceId: cliente1,
          resumen: "Cliente solicita precio mayorista por 50 martillos",
          detalle: "Pide factura y entrega en obra",
          pedidoCodigo: codigoPedido1,
        },
      });
      const pers = await rPers.json();
      ok(rPers.status === 200 && pers.ok === true && pers.motivo === "atencion_cliente", "pedirPersona crea tarea humana con motivo atencion_cliente");

      // consultarOfertas (lectura sin idempotencia) y campos opcionales en buscarProductos/cotizarCarrito
      const rOf = await reqApi("consultarOfertas", {
        tenantId: tenantA,
        token: credA.clave,
        body: {},
      });
      const dataOf = await rOf.json();
      ok(rOf.status === 200 && Array.isArray(dataOf.ofertas), "consultarOfertas responde 200 con lista de ofertas");

      const rCotOf = await reqApi("cotizarCarrito", {
        tenantId: tenantA,
        token: credA.clave,
        body: { items: [{ productoId: "MART-01", cantidad: 1 }], entrega: "recojo" },
      });
      const dataCotOf = await rCotOf.json();
      ok(
        rCotOf.status === 200 && Array.isArray(dataCotOf.lineas) && typeof dataCotOf.descuento_bs === "number",
        "cotizarCarrito incluye campos opcionales lineas y descuento_bs",
      );

      // avisarConversacion (escritura idempotente para la bandeja)
      const rAv = await reqApi("avisarConversacion", {
        tenantId: tenantA,
        token: credA.clave,
        idempotencyKey: `idem-aviso-${suf}`,
        body: {
          conversacionId: "99",
          resourceId: cliente1,
          nombre: "Cliente API",
          estado: "pide_persona",
          ultimoAutor: "cliente",
          vistaPrevia: "Necesito ayuda",
          ultimoEn: new Date().toISOString(),
          pidePersona: true,
          motivo: "consulta",
        },
      });
      ok(rAv.status === 200 && (await rAv.json()).ok === true, "avisarConversacion registra resumen de conversación");
    }

    console.log("6) Límite de tasa por credencial y auditoría sin PII");
    {
      const credLimitada = await crearCredencialApi(tenantA, { nombre: "Agente Limitada", limitePorMinuto: 3 });
      limpiarLimiteTasa(credLimitada.id);
      const s1 = (await reqApi("buscarProductos", { tenantId: tenantA, token: credLimitada.clave, body: {} })).status;
      const s2 = (await reqApi("buscarProductos", { tenantId: tenantA, token: credLimitada.clave, body: {} })).status;
      const s3 = (await reqApi("buscarProductos", { tenantId: tenantA, token: credLimitada.clave, body: {} })).status;
      const r4 = await reqApi("buscarProductos", { tenantId: tenantA, token: credLimitada.clave, body: {} });
      const b4 = await r4.json();
      ok(
        s1 === 200 && s2 === 200 && s3 === 200 && r4.status === 429 && b4.codigo === "limite_tasa_excedido" && Boolean(r4.headers.get("retry-after")),
        "límite de tasa bloquea la 4ª llamada con 429 + Retry-After",
      );

      const logs = await db
        .select()
        .from(schema.auditoria)
        .where(and(eq(schema.auditoria.tenantId, tenantA), eq(schema.auditoria.entidad, "api_arm")));
      const sinPii = logs.every((l) => !JSON.stringify(l.detalle).includes(cliente1) && !JSON.stringify(l.detalle).includes("70012345"));
      ok(logs.length >= 10 && sinPii, "auditoría registra las llamadas de API sin datos personales en claro");
    }
  } finally {
    await limpiarTenant(tenantA);
    await limpiarTenant(tenantB);
  }

  console.log(`\nResultado prueba:api-arm: ${fallos === 0 ? "✅ TODO OK" : `❌ ${fallos} fallo(s)`}`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
