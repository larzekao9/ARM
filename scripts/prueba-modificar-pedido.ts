/**
 * PRUEBA DE `modificarPedido` (models/pedidos) Y SU OPERACIÓN EN LA API HTTP v1.
 * Verifica, sobre un pedido sin pagar del mismo cliente:
 *  - agregar productos, quitar productos y cambiar cantidades (montos recalculados por el ARM, stock con el libro de inventario);
 *  - los productos que ya estaban conservan su precio pactado; los agregados toman el precio vigente;
 *  - cambiar recojo ↔ delivery (dirección desde la ficha del cliente);
 *  - stock insuficiente → error y sin ningún cambio (ni líneas ni stock);
 *  - pedido ajeno u otro negocio → no_existe; pagado, por validar, cancelado → lo atiende una persona; rechazado sí se modifica;
 *  - historial_pedido y auditoría;
 *  - API v1: Idempotency-Key obligatoria, replay idéntico, 409 stock_insuficiente, 404 ajeno, 409 ya_pagado,
 *    y `estadoDePedido` devuelve las líneas con precio.
 *
 * Uso: npm run prueba:modificar-pedido
 */
import { and, desc, eq } from "drizzle-orm";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { db, pool, schema } from "../arm/src/models/db";
import { altaProducto } from "../arm/src/casos-de-uso/alta-producto";
import { crearCredencialApi } from "../arm/src/models/api-arm";
import { cancelarPedido, crearPedidoDe, leerHistorialPedido, modificarPedido } from "../arm/src/models/pedidos";
import { manejarOperacionApiV1 } from "../arm/src/controllers/api-arm";

let fallos = 0;
function ok(cond: boolean, msg: string) {
  if (cond) console.log(`  ✅ ${msg}`);
  else {
    fallos++;
    console.log(`  ❌ ${msg}`);
  }
}

function reqApi(operacion: string, opts: { token: string; tenantId: string; idempotencyKey?: string; body?: unknown }) {
  const headers = new Headers({ "content-type": "application/json" });
  headers.set("authorization", `Bearer ${opts.token}`);
  headers.set("x-tenant-id", opts.tenantId);
  if (opts.idempotencyKey) headers.set("idempotency-key", opts.idempotencyKey);
  return manejarOperacionApiV1(
    new Request(`http://localhost:3000/api/arm/v1/${operacion}`, {
      method: "POST",
      headers,
      body: JSON.stringify(opts.body ?? {}),
    }),
    operacion,
  );
}

async function limpiarTenant(tenantId: string) {
  await db.delete(schema.auditoria).where(eq(schema.auditoria.tenantId, tenantId));
  await db.delete(schema.movimientosStock).where(eq(schema.movimientosStock.tenantId, tenantId));
  await db.delete(schema.cotizacionesEnvio).where(eq(schema.cotizacionesEnvio.tenantId, tenantId));
  await db.delete(schema.comprobantes).where(eq(schema.comprobantes.tenantId, tenantId));
  await db.delete(schema.pedidos).where(eq(schema.pedidos.tenantId, tenantId));
  await db.delete(schema.contadoresPedido).where(eq(schema.contadoresPedido.tenantId, tenantId));
  await db.delete(schema.productos).where(eq(schema.productos.tenantId, tenantId));
  await db.delete(schema.categorias).where(eq(schema.categorias.tenantId, tenantId));
  await db.delete(schema.clientes).where(eq(schema.clientes.tenantId, tenantId));
  await db.delete(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantId));
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
}

async function stockDe(tenantId: string, id: string): Promise<number> {
  const [f] = await db
    .select({ stock: schema.productos.stock })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.id, id)));
  return f.stock;
}

async function lineasDe(tenantId: string, codigo: string) {
  const filas = await db
    .select()
    .from(schema.pedidoItems)
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));
  return Object.fromEntries(filas.map((f) => [f.productoId, f.cantidad]));
}

async function main() {
  const suf = Date.now();
  const crearNeg = async (letra: string) => {
    const r = await crearNegocioYCuenta({
      nombreNegocio: `Ferretería Modif ${letra} ${suf}`,
      rubro: "ferretería",
      nombre: `Dueño ${letra}`,
      email: `modif-${letra.toLowerCase()}-${suf}@ejemplo.test`,
      clave: "clave-larga-123",
      plan: "prueba",
    });
    if (!r.ok) throw new Error(r.error);
    return r.tenantId;
  };
  const A = await crearNeg("A");
  const B = await crearNeg("B");
  const cli = `wa:5917${suf % 1_000_000}`;
  const otro = `wa:5916${suf % 1_000_000}`;

  try {
    for (const p of [
      { id: "MART-01", nombre: "Martillo Carpintero 16oz", precioBs: 85, stock: 10 },
      { id: "SIER-01", nombre: "Sierra de mano 22in", precioBs: 120, stock: 5 },
      { id: "CLAV-01", nombre: "Clavos 2in caja", precioBs: 15.5, stock: 3 },
    ]) {
      const r = await altaProducto(A, { ...p, categoria: "Herramientas" }, "dueno-a");
      if (!r.ok) throw new Error(`No se pudo crear ${p.id}: ${r.error}`);
    }
    const [negFila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, A));
    await db
      .update(schema.negocios)
      .set({ config: { ...((negFila.config as Record<string, unknown>) ?? {}), entrega: { delivery: true } } })
      .where(eq(schema.negocios.tenantId, A));
    await db.insert(schema.clientes).values({ tenantId: A, resourceId: cli, nombre: "Cliente Prueba", direccion: "Av. Banzer 123" }).onConflictDoNothing();

    const nuevo = (items: Array<{ productoId: string; cantidad: number }>, resourceId = cli) =>
      crearPedidoDe(A, { resourceId, tipoEntrega: "recojo", zona: null, items });

    console.log("1) Agregar, cambiar cantidad y quitar");
    const p1 = await nuevo([{ productoId: "MART-01", cantidad: 2 }]);
    ok(p1.total_bs === 170 && (await stockDe(A, "MART-01")) === 8, "pedido base: 2 martillos, Bs 170, stock 8");

    const r1 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, agregar: [{ productoId: "sier-01", cantidad: 1 }] });
    ok(r1.ok && r1.pedido.total_bs === 290 && r1.pedido.items.length === 2, "agregar un producto nuevo (id sin importar mayúsculas) recalcula el total: Bs 290");
    ok((await stockDe(A, "SIER-01")) === 4, "agregar reserva stock del producto nuevo (5 → 4)");
    ok(r1.ok && r1.cambios.length === 1 && r1.cambios[0].antes === 0 && r1.cambios[0].despues === 1, "informa el cambio (0 → 1)");

    const r2 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, agregar: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(r2.ok && (await lineasDe(A, p1.codigo))["MART-01"] === 3 && (await stockDe(A, "MART-01")) === 7, "agregar un producto que ya estaba suma a su línea (2 → 3) y reserva solo la diferencia");

    const r3 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, cantidades: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(r3.ok && r3.pedido.total_bs === 205 && (await stockDe(A, "MART-01")) === 9, "cambiar cantidad 3 → 1 libera 2 unidades y el total baja a Bs 205");
    const [movLib] = await db
      .select()
      .from(schema.movimientosStock)
      .where(and(eq(schema.movimientosStock.tenantId, A), eq(schema.movimientosStock.productoId, "MART-01")))
      .orderBy(desc(schema.movimientosStock.id))
      .limit(1);
    ok(movLib?.tipo === "liberacion" && movLib.cantidad === 2 && movLib.referencia === p1.codigo && movLib.usuario === `cliente:${cli}`, "la liberación queda en el libro de inventario con referencia y usuario");

    const r4 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, quitar: ["SIER-01"] });
    ok(r4.ok && r4.pedido.items.length === 1 && r4.pedido.total_bs === 85 && (await stockDe(A, "SIER-01")) === 5, "quitar un producto lo saca del pedido y devuelve su stock");

    const r5 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, cantidades: [{ productoId: "MART-01", cantidad: 0 }] });
    ok(!r5.ok && r5.motivo === "pedido_invalido" && (await lineasDe(A, p1.codigo))["MART-01"] === 1, "no deja un pedido sin productos (y no cambia nada)");

    const r6 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, quitar: ["CLAV-01"] });
    ok(!r6.ok && r6.motivo === "pedido_invalido", "quitar un producto que no está en el pedido → pedido_invalido");

    const r7 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo });
    ok(!r7.ok && r7.motivo === "pedido_invalido", "sin ningún cambio → pedido_invalido");

    const r8 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, agregar: [{ productoId: "NO-EXISTE", cantidad: 1 }] });
    ok(!r8.ok && r8.motivo === "pedido_invalido", "producto inexistente → pedido_invalido");

    console.log("2) Precio pactado vs. precio vigente");
    await db.update(schema.productos).set({ precioBs: 100 }).where(and(eq(schema.productos.tenantId, A), eq(schema.productos.id, "MART-01")));
    await db.update(schema.productos).set({ precioBs: 130 }).where(and(eq(schema.productos.tenantId, A), eq(schema.productos.id, "SIER-01")));
    const r9 = await modificarPedido(A, {
      resourceId: cli,
      codigo: p1.codigo,
      agregar: [
        { productoId: "MART-01", cantidad: 1 },
        { productoId: "SIER-01", cantidad: 1 },
      ],
    });
    const lm = r9.ok ? r9.pedido.items.find((i) => i.productoId === "MART-01") : undefined;
    const ls = r9.ok ? r9.pedido.items.find((i) => i.productoId === "SIER-01") : undefined;
    ok(lm?.precio_unitario_bs === 85 && lm.subtotal_bs === 170, "el producto que ya estaba conserva su precio pactado (Bs 85)");
    ok(ls?.precio_unitario_bs === 130 && r9.ok && r9.pedido.total_bs === 300, "el producto agregado toma el precio vigente (Bs 130); total Bs 300");

    console.log("3) Cambiar la entrega");
    const r10 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, tipoEntrega: "delivery" });
    ok(
      r10.ok && r10.pedido.tipoEntrega === "delivery" && r10.pedido.direccion === "Av. Banzer 123" && r10.pedido.envio_bs === 0 && r10.pedido.total_bs === 300,
      "recojo → delivery: toma la dirección de la ficha y no cobra envío (se cotiza después del pago)",
    );
    ok(r10.ok && r10.entrega?.antes === "recojo" && r10.entrega.despues === "delivery", "informa el cambio de entrega");
    const r11 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, tipoEntrega: "recojo" });
    ok(r11.ok && r11.pedido.tipoEntrega === "recojo" && r11.pedido.direccion === null, "delivery → recojo: quita la dirección");
    await db
      .update(schema.negocios)
      .set({ config: { ...((negFila.config as Record<string, unknown>) ?? {}), entrega: { delivery: false } } })
      .where(eq(schema.negocios.tenantId, A));
    const r12 = await modificarPedido(A, { resourceId: cli, codigo: p1.codigo, tipoEntrega: "delivery" });
    ok(!r12.ok && r12.motivo === "pedido_invalido", "negocio sin delivery → no deja pasar a delivery");
    await db
      .update(schema.negocios)
      .set({ config: { ...((negFila.config as Record<string, unknown>) ?? {}), entrega: { delivery: true } } })
      .where(eq(schema.negocios.tenantId, A));

    console.log("4) Stock insuficiente: error y sin cambios");
    const lineasAntes = await lineasDe(A, p1.codigo);
    const [cabAntes] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, A), eq(schema.pedidos.codigo, p1.codigo)));
    const stockMartAntes = await stockDe(A, "MART-01");
    const stockClavAntes = await stockDe(A, "CLAV-01");
    const r13 = await modificarPedido(A, {
      resourceId: cli,
      codigo: p1.codigo,
      agregar: [{ productoId: "CLAV-01", cantidad: 1 }],
      cantidades: [{ productoId: "MART-01", cantidad: 50 }],
    });
    ok(!r13.ok && r13.motivo === "stock_insuficiente" && r13.productoId === "MART-01" && r13.disponibles === stockMartAntes, "pedir más de lo disponible → stock_insuficiente con disponibles");
    const [cabDesp] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, A), eq(schema.pedidos.codigo, p1.codigo)));
    ok(
      JSON.stringify(await lineasDe(A, p1.codigo)) === JSON.stringify(lineasAntes) &&
        cabDesp.totalBs === cabAntes.totalBs &&
        (await stockDe(A, "MART-01")) === stockMartAntes &&
        (await stockDe(A, "CLAV-01")) === stockClavAntes,
      "sin stock no cambia nada: líneas, total ni stock (tampoco del otro producto del mismo cambio)",
    );
    // Producto agotado mientras el pedido seguía sin pagar.
    const p2 = await nuevo([{ productoId: "CLAV-01", cantidad: 1 }]);
    await db.update(schema.productos).set({ stock: 0 }).where(and(eq(schema.productos.tenantId, A), eq(schema.productos.id, "SIER-01")));
    const r14 = await modificarPedido(A, { resourceId: cli, codigo: p2.codigo, agregar: [{ productoId: "SIER-01", cantidad: 1 }] });
    ok(!r14.ok && r14.motivo === "stock_insuficiente" && (await stockDe(A, "SIER-01")) === 0, "producto agotado → stock_insuficiente y el stock sigue en 0");
    await db.update(schema.productos).set({ stock: 5 }).where(and(eq(schema.productos.tenantId, A), eq(schema.productos.id, "SIER-01")));

    console.log("5) Pedido ajeno y otro negocio");
    const r15 = await modificarPedido(A, { resourceId: otro, codigo: p1.codigo, agregar: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(!r15.ok && r15.motivo === "no_existe" && r15.mensaje === "No se encontró ese pedido." && !r15.requierePersona, "pedido de otro cliente → no_existe sin filtrar datos");
    const r16 = await modificarPedido(B, { resourceId: cli, codigo: p1.codigo, agregar: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(!r16.ok && r16.motivo === "no_existe", "otro negocio → no_existe");

    console.log("6) Estados que atiende una persona");
    const fijarPago = (codigo: string, pagoEstado: string) =>
      db.update(schema.pedidos).set({ pagoEstado }).where(and(eq(schema.pedidos.tenantId, A), eq(schema.pedidos.codigo, codigo)));
    const p3 = await nuevo([{ productoId: "MART-01", cantidad: 1 }]);
    await fijarPago(p3.codigo, "pagado");
    const r17 = await modificarPedido(A, { resourceId: cli, codigo: p3.codigo, agregar: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(!r17.ok && r17.motivo === "ya_pagado" && r17.requierePersona && /persona/.test(r17.mensaje), "pedido pagado → ya_pagado, lo atiende una persona");
    await fijarPago(p3.codigo, "por_validar");
    const r18 = await modificarPedido(A, { resourceId: cli, codigo: p3.codigo, quitar: ["MART-01"] });
    ok(!r18.ok && r18.motivo === "pago_en_revision" && r18.requierePersona, "comprobante por validar → pago_en_revision, lo atiende una persona");
    await fijarPago(p3.codigo, "rechazado");
    const r19 = await modificarPedido(A, { resourceId: cli, codigo: p3.codigo, agregar: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(r19.ok && r19.pedido.items[0].cantidad === 2, "comprobante rechazado → el pedido sí se puede modificar");
    await db.update(schema.pedidos).set({ entregaEstado: "preparando" }).where(and(eq(schema.pedidos.tenantId, A), eq(schema.pedidos.codigo, p3.codigo)));
    const r20 = await modificarPedido(A, { resourceId: cli, codigo: p3.codigo, agregar: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(!r20.ok && r20.motivo === "ya_despachado" && r20.requierePersona, "pedido en preparación o despachado → ya_despachado");
    const p4 = await nuevo([{ productoId: "MART-01", cantidad: 1 }]);
    await cancelarPedido(A, { codigo: p4.codigo, resourceId: cli, motivo: "prueba", usuario: `cliente:${cli}` });
    const r21 = await modificarPedido(A, { resourceId: cli, codigo: p4.codigo, agregar: [{ productoId: "MART-01", cantidad: 1 }] });
    ok(!r21.ok && r21.motivo === "ya_cancelado" && r21.requierePersona, "pedido cancelado → ya_cancelado");

    console.log("7) Historial y auditoría");
    const hist = (await leerHistorialPedido(A, p1.codigo)).filter((h) => h.nota?.startsWith("Pedido modificado"));
    ok(hist.length === 7 && hist.every((h) => h.carril === "pedido" && h.usuario === `cliente:${cli}`), "cada modificación exitosa deja una línea en historial_pedido");
    ok(hist.some((h) => /entrega: recojo → delivery/.test(h.nota ?? "")) && hist.some((h) => /total: Bs 170 → Bs 290/.test(h.nota ?? "")), "el historial describe el cambio y el total antes/después");
    const aud = await db
      .select()
      .from(schema.auditoria)
      .where(and(eq(schema.auditoria.tenantId, A), eq(schema.auditoria.entidadId, p1.codigo), eq(schema.auditoria.accion, "pedido_modificado")));
    ok(aud.length === 7, "cada modificación exitosa deja una línea en auditoría (y las fallidas ninguna)");

    console.log("8) API HTTP v1");
    const cred = await crearCredencialApi(A, { nombre: "Agente prueba", limitePorMinuto: 500 });
    const p5 = await nuevo([{ productoId: "MART-01", cantidad: 1 }]);
    const cuerpo = { resourceId: cli, codigo: p5.codigo, agregar: [{ productoId: "CLAV-01", cantidad: 1 }] };
    const sinClave = await reqApi("modificarPedido", { token: cred.clave, tenantId: A, body: cuerpo });
    ok(sinClave.status === 400 && (await sinClave.json()).codigo === "idempotency_key_requerida", "sin Idempotency-Key → 400");

    const h1 = await reqApi("modificarPedido", { token: cred.clave, tenantId: A, idempotencyKey: `mod-${suf}-1`, body: cuerpo });
    const b1 = await h1.json();
    ok(h1.status === 200 && b1.ok === true && b1.pedido.total_bs === 115.5 && b1.cambios.length === 1, "modificarPedido → 200 con el pedido recalculado (Bs 100 + 15.5)");
    const stockClav = await stockDe(A, "CLAV-01");
    const h1b = await reqApi("modificarPedido", { token: cred.clave, tenantId: A, idempotencyKey: `mod-${suf}-1`, body: cuerpo });
    ok(h1b.status === 200 && h1b.headers.get("x-idempotency-replay") === "true" && (await stockDe(A, "CLAV-01")) === stockClav, "repetir la misma clave no vuelve a reservar (replay)");

    const hMonto = await reqApi("modificarPedido", {
      token: cred.clave,
      tenantId: A,
      idempotencyKey: `mod-${suf}-monto`,
      body: { ...cuerpo, agregar: [{ productoId: "CLAV-01", cantidad: 1, precio_unitario_bs: 0.01 }], total_bs: 1 },
    });
    const bMonto = await hMonto.json();
    ok(hMonto.status === 200 && bMonto.pedido.total_bs === 131 && bMonto.pedido.items.find((i: { productoId: string }) => i.productoId === "CLAV-01").precio_unitario_bs === 15.5, "los montos que mande el cliente se ignoran");

    const hStock = await reqApi("modificarPedido", {
      token: cred.clave,
      tenantId: A,
      idempotencyKey: `mod-${suf}-2`,
      body: { resourceId: cli, codigo: p5.codigo, cantidades: [{ productoId: "MART-01", cantidad: 999 }] },
    });
    const bStock = await hStock.json();
    ok(hStock.status === 409 && bStock.codigo === "stock_insuficiente" && bStock.detalles?.productoId === "MART-01", "sin stock → 409 stock_insuficiente");

    const hAjeno = await reqApi("modificarPedido", { token: cred.clave, tenantId: A, idempotencyKey: `mod-${suf}-3`, body: { ...cuerpo, resourceId: otro } });
    ok(hAjeno.status === 404 && (await hAjeno.json()).codigo === "pedido_no_existe", "pedido ajeno → 404 pedido_no_existe");

    await fijarPago(p5.codigo, "pagado");
    const hPag = await reqApi("modificarPedido", { token: cred.clave, tenantId: A, idempotencyKey: `mod-${suf}-4`, body: cuerpo });
    const bPag = await hPag.json();
    ok(hPag.status === 409 && bPag.codigo === "ya_pagado" && bPag.detalles?.requierePersona === true, "pedido pagado → 409 ya_pagado con requierePersona");

    const hVacio = await reqApi("modificarPedido", { token: cred.clave, tenantId: A, idempotencyKey: `mod-${suf}-5`, body: { resourceId: cli, codigo: p1.codigo } });
    ok(hVacio.status === 422 && (await hVacio.json()).codigo === "pedido_invalido", "sin cambios → 422 pedido_invalido");

    const hEst = await reqApi("estadoDePedido", { token: cred.clave, tenantId: A, body: { resourceId: cli, codigo: p1.codigo } });
    const bEst = await hEst.json();
    const linea = bEst.pedidos?.[0]?.items?.find((i: { productoId: string }) => i.productoId === "MART-01");
    ok(
      hEst.status === 200 && linea?.precio_unitario_bs === 85 && linea.subtotal_bs === 170 && bEst.pedidos[0].subtotal_bs === 300,
      "estadoDePedido devuelve las líneas con producto, cantidad, precio y subtotal",
    );
  } finally {
    await limpiarTenant(A);
    await limpiarTenant(B);
  }

  console.log(`\nResultado prueba:modificar-pedido: ${fallos === 0 ? "✅ TODO OK" : `❌ ${fallos} fallo(s)`}`);
  process.exitCode = fallos === 0 ? 0 : 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
