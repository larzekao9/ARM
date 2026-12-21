/**
 * PRUEBA DEL MÓDULO OFERTAS (A8 · PLAN_OFERTAS_ARM_Y_AGENTE.md).
 *
 * Puras (sin BD):
 *  1. Cada tipo de D2 (porcentaje, monto, precio_especial, lleva_paga) con redondeo a 2 decimales.
 *  2. Gana la mejor para el cliente; empate por id menor; nunca se acumulan dos ofertas.
 *  3. `desde_unidades`: con 2 no aplica, con 3 sí.
 *  4. Vigencia en la zona horaria del negocio: antes de `inicia`, el mismo día, `termina` 23:59 y al día siguiente.
 *  5. Pausada no aplica. Alcance producto, categoría y tienda.
 *  6. Descuento nunca mayor que el precio; precio final nunca negativo.
 *
 * Integración (BD de prueba, negocios aislados creados por la prueba):
 *  7. `cotizarCarrito` y `crearPedido` dan el mismo total con oferta.
 *  8. Pedido creado con oferta conserva precio cuando la oferta se pausa o vence.
 *  9. Modificar pedido (D9): línea previa con oferta vencida mantiene su descuento al cambiar cantidad; línea nueva toma la vigente.
 * 10. Venta del pedido (D10): totales coherentes y `motivoDescuento` con el nombre de la oferta.
 * 11. Devolución de una unidad con oferta devuelve el neto (D8).
 * 12. Otro negocio no ve ni aplica las ofertas.
 * 13. `consultarOfertas` por texto y por productos; producto oculto no aparece.
 * 14. Permisos: un rol sin `ofertas` no puede crear.
 *
 * Uso: npm run prueba:ofertas
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { asegurarCategoria, fijarVisibleClientes } from "../arm/src/models/catalogo";
import {
  activarOferta,
  aplicarOfertas,
  buscarOfertas,
  crearOferta,
  etiquetaDeOferta,
  pausarOferta,
  type OfertaParaCalculo,
} from "../arm/src/models/ofertas";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import {
  cotizarCarritoDe,
  crearPedidoDe,
  modificarPedido,
  solicitarDevolucion,
} from "../arm/src/models/pedidos";
import { crearOfertaConPermiso } from "../arm/src/controllers/ofertas";
import { listarVentas } from "../arm/src/models/ventas";

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

const dUtc = (iso: string) => new Date(iso);

function ofertaBase(extra: Partial<OfertaParaCalculo>): OfertaParaCalculo {
  return {
    id: 1,
    nombre: "Promo",
    tipo: "porcentaje",
    valor: 10,
    lleva: null,
    paga: null,
    alcance: "tienda",
    desdeUnidades: 1,
    inicia: dUtc("2026-12-01T04:00:00Z"),
    termina: dUtc("2026-12-31T23:59:59Z"),
    activa: true,
    productoIds: [],
    categoriaIds: [],
    ...extra,
  };
}

function pruebasPuras() {
  console.log("--- Pruebas puras (aplicarOfertas) ---");
  const ahora = dUtc("2026-12-15T15:00:00Z");

  // 1) Cada tipo de D2 con redondeo a 2 decimales
  {
    const [pct] = aplicarOfertas(
      [{ productoId: "EL-01", categoriaId: 1, precio_bs: 450, cantidad: 2 }],
      [ofertaBase({ id: 1, tipo: "porcentaje", valor: 15 })],
      ahora,
    );
    ok(
      pct.descuento_bs === 135 && pct.subtotal_bs === 765 && pct.precio_unitario_bs === 382.5 && pct.oferta?.etiqueta === "15% menos",
      "1a. porcentaje 15% sobre 2 × 450 = desc 135, unit 382.50, sub 765",
    );

    const [mnt] = aplicarOfertas(
      [{ productoId: "EL-01", categoriaId: 1, precio_bs: 199.99, cantidad: 3 }],
      [ofertaBase({ id: 2, tipo: "monto", valor: 25 })],
      ahora,
    );
    ok(
      mnt.descuento_bs === 75 && mnt.subtotal_bs === 524.97 && mnt.precio_unitario_bs === 174.99 && mnt.oferta?.etiqueta === "Bs 25 menos",
      "1b. monto Bs 25 menos sobre 3 × 199.99 = desc 75, sub 524.97",
    );

    const [esp] = aplicarOfertas(
      [{ productoId: "EL-01", categoriaId: 1, precio_bs: 1450, cantidad: 1 }],
      [ofertaBase({ id: 3, tipo: "precio_especial", valor: 1199 })],
      ahora,
    );
    ok(
      esp.descuento_bs === 251 && esp.subtotal_bs === 1199 && esp.precio_unitario_bs === 1199,
      "1c. precio_especial a Bs 1.199 sobre 1450 = desc 251, sub 1199",
    );

    const [lp] = aplicarOfertas(
      [{ productoId: "EL-01", categoriaId: 1, precio_bs: 100, cantidad: 3 }],
      [ofertaBase({ id: 4, tipo: "lleva_paga", valor: null, lleva: 3, paga: 2 })],
      ahora,
    );
    ok(
      lp.descuento_bs === 100 && lp.subtotal_bs === 200 && lp.precio_unitario_bs === 66.67 && etiquetaDeOferta({ tipo: "lleva_paga", valor: null, lleva: 3, paga: 2 }) === "lleva 3, paga 2",
      "1d. lleva 3, paga 2 sobre 3 × 100 = desc 100, sub 200, unit 66.67",
    );
  }

  // 2) Gana la mejor para el cliente; empate por id menor; nunca se acumulan
  {
    const o1 = ofertaBase({ id: 10, nombre: "10%", tipo: "porcentaje", valor: 10 });
    const o2 = ofertaBase({ id: 20, nombre: "25%", tipo: "porcentaje", valor: 25 });
    const [res] = aplicarOfertas(
      [{ productoId: "EL-01", categoriaId: 1, precio_bs: 200, cantidad: 1 }],
      [o1, o2],
      ahora,
    );
    ok(res.oferta?.id === 20 && res.descuento_bs === 50 && res.subtotal_bs === 150, "2a. gana mayor descuento (25% vs 10%) y no se acumulan");

    const e1 = ofertaBase({ id: 5, nombre: "Empate A", tipo: "monto", valor: 40 });
    const e2 = ofertaBase({ id: 3, nombre: "Empate B", tipo: "porcentaje", valor: 20 });
    const [resEmp] = aplicarOfertas(
      [{ productoId: "EL-01", categoriaId: 1, precio_bs: 200, cantidad: 1 }],
      [e1, e2],
      ahora,
    );
    ok(resEmp.oferta?.id === 3 && resEmp.descuento_bs === 40, "2b. empate de descuento elige id menor");
  }

  // 3) desde_unidades: con 2 no aplica, con 3 sí
  {
    const o = ofertaBase({ id: 1, tipo: "porcentaje", valor: 20, desdeUnidades: 3 });
    const [con2] = aplicarOfertas([{ productoId: "EL-01", categoriaId: 1, precio_bs: 100, cantidad: 2 }], [o], ahora);
    const [con3] = aplicarOfertas([{ productoId: "EL-01", categoriaId: 1, precio_bs: 100, cantidad: 3 }], [o], ahora);
    ok(con2.descuento_bs === 0 && con2.oferta === null && con3.descuento_bs === 60 && con3.oferta?.id === 1, "3. desde_unidades=3: con 2 no aplica, con 3 sí");
  }

  // 4) Vigencia en America/La_Paz (UTC-4): antes de inicia, mismo día, termina 23:59 y día siguiente
  {
    const o = ofertaBase({
      id: 1,
      tipo: "porcentaje",
      valor: 10,
      inicia: dUtc("2026-12-10T04:00:00Z"), // 2026-12-10 00:00 La Paz
      termina: dUtc("2026-12-20T04:00:00Z"), // 2026-12-20 00:00 La Paz (válido hasta 23:59:59)
    });
    const linea = [{ productoId: "EL-01", categoriaId: 1, precio_bs: 100, cantidad: 1 }];
    const [antes] = aplicarOfertas(linea, [o], dUtc("2026-12-10T03:59:00Z"), "America/La_Paz"); // 2026-12-09 23:59 La Paz
    const [mismoDia] = aplicarOfertas(linea, [o], dUtc("2026-12-10T04:01:00Z"), "America/La_Paz"); // 2026-12-10 00:01 La Paz
    const [fin2359] = aplicarOfertas(linea, [o], dUtc("2026-12-21T03:59:00Z"), "America/La_Paz"); // 2026-12-20 23:59 La Paz
    const [diaSig] = aplicarOfertas(linea, [o], dUtc("2026-12-21T04:00:00Z"), "America/La_Paz"); // 2026-12-21 00:00 La Paz
    ok(
      antes.descuento_bs === 0 && mismoDia.descuento_bs === 10 && fin2359.descuento_bs === 10 && diaSig.descuento_bs === 0,
      "4. vigencia en zona horaria America/La_Paz (inicia incluido, termina hasta 23:59)",
    );
  }

  // 5) Pausada no aplica; alcance producto, categoría y tienda
  {
    const pausada = ofertaBase({ id: 1, activa: false, tipo: "porcentaje", valor: 50 });
    const [resP] = aplicarOfertas([{ productoId: "EL-01", categoriaId: 1, precio_bs: 100, cantidad: 1 }], [pausada], ahora);
    ok(resP.descuento_bs === 0, "5a. oferta pausada no aplica");

    const porProd = ofertaBase({ id: 2, alcance: "producto", productoIds: ["EL-01"], valor: 10 });
    const porCat = ofertaBase({ id: 3, alcance: "categoria", categoriaIds: [7], valor: 15 });
    const porTienda = ofertaBase({ id: 4, alcance: "tienda", valor: 5 });
    const res = aplicarOfertas(
      [
        { productoId: "EL-01", categoriaId: 1, precio_bs: 100, cantidad: 1 },
        { productoId: "EL-02", categoriaId: 7, precio_bs: 100, cantidad: 1 },
        { productoId: "EL-03", categoriaId: 9, precio_bs: 100, cantidad: 1 },
      ],
      [porProd, porCat, porTienda],
      ahora,
    );
    ok(res[0].oferta?.id === 2 && res[1].oferta?.id === 3 && res[2].oferta?.id === 4, "5b. alcance producto, categoría y tienda");
  }

  // 6) Descuento nunca mayor que el precio; precio final nunca negativo
  {
    const [m] = aplicarOfertas(
      [{ productoId: "EL-01", categoriaId: 1, precio_bs: 50, cantidad: 2 }],
      [ofertaBase({ id: 1, tipo: "monto", valor: 999 })],
      ahora,
    );
    ok(m.descuento_bs === 100 && m.subtotal_bs === 0 && m.precio_unitario_bs === 0, "6. monto mayor al precio se topa en el precio (nunca negativo)");
  }
}

async function crearNegocioAislado(tenantId: string, nombre: string) {
  await db.insert(schema.negocios).values({
    tenantId,
    nombre,
    config: {
      negocio: { nombre, rubro: "electrodomésticos", ciudad: "La Paz", pais: "Bolivia", moneda: "Bs", zona_horaria: "America/La_Paz" },
      horario_atencion: { texto: "Lun-Sáb 9:00-19:00", fuera_de_horario: "Cerrado" },
      metodos_pago: [{ tipo: "qr", nombre: "QR", detalle: "Cuenta prueba" }],
      destinatarios_validos: [nombre],
      politicas: { mayoreo_desde_unidades_default: 10, mayoreo: "", descuentos: "", pago: "" },
      entrega: { delivery: true },
    },
    moneda: "Bs",
    estado: "publicado",
  });
  const catCocina = await asegurarCategoria(db, tenantId, "Cocina");
  const catAudio = await asegurarCategoria(db, tenantId, "Audio");
  await db.insert(schema.productos).values([
    { tenantId, id: "LIC-01", nombre: "Licuadora Pro 1200W", categoriaId: catCocina, marca: "Andina", descripcion: "Vaso vidrio", precioBs: 450, stock: 20, mayoreoDesdeUnidades: 0, activo: true, visibleClientes: true },
    { tenantId, id: "PAR-01", nombre: "Parlante Bluetooth 40W", categoriaId: catAudio, marca: "Andina", descripcion: "Recargable", precioBs: 300, stock: 20, mayoreoDesdeUnidades: 0, activo: true, visibleClientes: true },
    { tenantId, id: "OCU-01", nombre: "Licuadora Interna Oculta", categoriaId: catCocina, marca: "Andina", descripcion: "Solo mostrador", precioBs: 500, stock: 10, mayoreoDesdeUnidades: 0, activo: true, visibleClientes: false },
  ]);
  return { catCocina, catAudio };
}

async function limpiarTenant(tenantId: string) {
  await db.delete(schema.ventaItems).where(eq(schema.ventaItems.tenantId, tenantId));
  await db.delete(schema.ventas).where(eq(schema.ventas.tenantId, tenantId));
  await db.delete(schema.contadoresVenta).where(eq(schema.contadoresVenta.tenantId, tenantId));
  await db.delete(schema.devolucionLineas).where(eq(schema.devolucionLineas.tenantId, tenantId));
  await db.delete(schema.devoluciones).where(eq(schema.devoluciones.tenantId, tenantId));
  await db.delete(schema.comprobantes).where(eq(schema.comprobantes.tenantId, tenantId));
  await db.delete(schema.tareasHumanas).where(eq(schema.tareasHumanas.tenantId, tenantId));
  await db.delete(schema.pedidoItems).where(eq(schema.pedidoItems.tenantId, tenantId));
  await db.delete(schema.pedidos).where(eq(schema.pedidos.tenantId, tenantId));
  await db.delete(schema.contadoresPedido).where(eq(schema.contadoresPedido.tenantId, tenantId));
  await db.delete(schema.movimientosStock).where(eq(schema.movimientosStock.tenantId, tenantId));
  await db.delete(schema.ofertas).where(eq(schema.ofertas.tenantId, tenantId));
  await db.delete(schema.productos).where(eq(schema.productos.tenantId, tenantId));
  await db.delete(schema.categorias).where(eq(schema.categorias.tenantId, tenantId));
  await db.delete(schema.clientes).where(eq(schema.clientes.tenantId, tenantId));
  await db.delete(schema.auditoria).where(eq(schema.auditoria.tenantId, tenantId));
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
}

async function main() {
  pruebasPuras();

  console.log("--- Pruebas de integración (BD de prueba, negocio aislado) ---");
  const suf = randomUUID().slice(0, 8);
  const T1 = `prueba-ofertas-a-${suf}`;
  const T2 = `prueba-ofertas-b-${suf}`;
  const cliente = "wa:+59170001122";

  try {
    const { catCocina } = await crearNegocioAislado(T1, "Casa Electro Prueba A");
    await crearNegocioAislado(T2, "Casa Electro Prueba B");

    const ayer = new Date(Date.now() - 86_400_000);
    const manana = new Date(Date.now() + 86_400_000 * 10);

    const oLic = await crearOferta(
      T1,
      {
        nombre: "15% en Cocina",
        descripcion: "Promo en electrodomésticos de cocina",
        tipo: "porcentaje",
        valor: 15,
        alcance: "categoria",
        categoriaIds: [catCocina],
        desdeUnidades: 1,
        inicia: ayer,
        termina: manana,
      },
      "dueno@casaelectro.test",
    );
    ok(oLic.ok, "crea oferta 15% en Cocina");
    const ofertaId = oLic.ok ? oLic.id : 0;

    // 7) cotizarCarrito y crearPedido dan el mismo total con oferta
    const cot = await cotizarCarritoDe(T1, { items: [{ productoId: "LIC-01", cantidad: 2 }], entrega: "recojo" });
    const ped = await crearPedidoDe(T1, {
      resourceId: cliente,
      tipoEntrega: "recojo",
      zona: null,
      items: [{ productoId: "LIC-01", cantidad: 2 }],
    });
    ok(
      cot.ok && cot.total_bs === 765 && cot.descuento_bs === 135 && ped.total_bs === 765 && ped.descuento_bs === 135,
      "7. cotizarCarrito y crearPedido dan el mismo total (Bs 765, ahorro Bs 135)",
    );

    // 8) Pedido creado con oferta conserva precio cuando la oferta se pausa o vence
    await pausarOferta(T1, ofertaId, "dueno@casaelectro.test");
    const [pedDb] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, T1), eq(schema.pedidos.codigo, ped.codigo)));
    const itemsDb = await db.select().from(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, T1), eq(schema.pedidoItems.pedidoCodigo, ped.codigo)));
    ok(
      pedDb.totalBs === 765 && itemsDb[0].precioListaBs === 450 && itemsDb[0].descuentoBs === 135 && itemsDb[0].precioUnitarioBs === 382.5,
      "8. pedido creado conserva precio congelado tras pausar la oferta",
    );

    // 9) Modificar pedido (D9): línea previa con oferta pausada/vencida mantiene su descuento; línea nueva toma la vigente
    const oPar = await crearOferta(
      T1,
      {
        nombre: "Bs 50 en Parlante",
        tipo: "monto",
        valor: 50,
        alcance: "producto",
        productoIds: ["PAR-01"],
        desdeUnidades: 1,
        inicia: ayer,
        termina: manana,
      },
      "dueno@casaelectro.test",
    );
    ok(oPar.ok, "crea oferta vigente para PAR-01");

    const mod = await modificarPedido(T1, {
      resourceId: cliente,
      codigo: ped.codigo,
      cantidades: [{ productoId: "LIC-01", cantidad: 3 }], // previa (oferta pausada): 3 * 450 * 0.85 = 1147.50
      agregar: [{ productoId: "PAR-01", cantidad: 1 }], // nueva (oferta vigente): 300 - 50 = 250.00
    });
    ok(
      mod.ok && mod.pedido.total_bs === 1397.5 && mod.pedido.descuento_bs === 252.5,
      `9. modificarPedido (D9) respeta oferta guardada en previa y aplica vigente en nueva (total ${mod.ok ? mod.pedido.total_bs : "err"})`,
    );

    // 10) Venta del pedido (D10): totales coherentes y motivoDescuento con nombres de ofertas
    const png1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const regComp = await registrarComprobante(T1, {
      resourceId: cliente,
      imagenRef: "db:comprobante",
      imagenMime: "image/png",
      imagenBytes: png1x1,
      pedidoCodigo: ped.codigo,
      concepto: "pedido",
      extraido: { montoBs: 1397.5, fechaOperacion: new Date().toISOString().slice(0, 10), nroOperacion: `OP-${suf}`, destinatario: "Casa Electro Prueba A" },
    });
    ok(regComp.ok, "registra comprobante del pedido con oferta");
    if (regComp.ok) {
      const aprob = await aprobarComprobante(T1, regComp.comprobanteId, "dueno@casaelectro.test");
      ok(aprob.ok, "aprueba comprobante y genera venta");
    }
    const ventas = await listarVentas(T1);
    const vPed = ventas.find((v) => v.pedidoCodigo === ped.codigo);
    ok(
      Boolean(vPed) && vPed!.totalBs === 1397.5 && vPed!.descuentoBs === 0 && Boolean(vPed!.motivoDescuento?.includes("15% en Cocina")),
      `10. venta del pedido coherente (total ${vPed?.totalBs}, motivo: ${vPed?.motivoDescuento})`,
    );

    // 11) Devolución de una unidad con oferta devuelve el neto (382.50, no 450)
    const dev = await solicitarDevolucion(T1, {
      resourceId: cliente,
      pedidoCodigo: ped.codigo,
      motivo: "Producto defectuoso",
      items: [{ productoId: "LIC-01", cantidad: 1 }],
    });
    ok(dev.ok && dev.montoEstimadoBs === 382.5, `11. devolución devuelve el neto con oferta (Bs ${dev.ok ? dev.montoEstimadoBs : "err"})`);

    // 12) Otro negocio no ve ni aplica las ofertas
    await activarOferta(T1, ofertaId, "dueno@casaelectro.test");
    const cotT2 = await cotizarCarritoDe(T2, { items: [{ productoId: "LIC-01", cantidad: 1 }], entrega: "recojo" });
    const ofT2 = await buscarOfertas(T2);
    ok(cotT2.ok && cotT2.total_bs === 450 && ofT2.length === 0, "12. otro negocio no ve ni aplica ofertas de T1");

    // 13) consultarOfertas por texto y por productos; producto oculto no aparece
    await fijarVisibleClientes(T1, "OCU-01", false, "dueno@casaelectro.test");
    const porTexto = await buscarOfertas(T1, { texto: "cocina" });
    const porProd = await buscarOfertas(T1, { productoIds: ["PAR-01"] });
    const tieneOculto = porTexto.some((o) => o.productos.some((p) => p.id === "OCU-01"));
    ok(
      porTexto.length === 1 && porTexto[0].nombre === "15% en Cocina" && !tieneOculto && porProd.length === 1 && porProd[0].nombre === "Bs 50 en Parlante",
      "13. consultarOfertas filtra por texto/productos y excluye productos ocultos",
    );

    // 14) Permisos: un rol sin `ofertas` no puede crear
    const sinPerm = await crearOfertaConPermiso(
      "invitado",
      T1,
      { nombre: "No deberia", tipo: "porcentaje", valor: 10, alcance: "tienda", desdeUnidades: 1, inicia: ayer, termina: manana },
      "nadie@test",
    );
    ok(!sinPerm.ok, "14. rol sin permiso `ofertas` no puede crear ofertas");
  } finally {
    await limpiarTenant(T1);
    await limpiarTenant(T2);
    await pool.end();
  }

  console.log(`\nResultado prueba:ofertas: ${fallos === 0 ? "✅ TODO OK" : `❌ ${fallos} fallo(s)`}`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
