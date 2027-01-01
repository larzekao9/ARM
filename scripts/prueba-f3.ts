/**
 * Pruebas F3 — Casos de uso del ARM (§8–9):
 *   1. Devoluciones y reembolsos (solicitar, aprobar, recibir con reintegro de stock, rechazar, reembolso con tope).
 *   2. Envíos con transportista y guía, envíos parciales e incidencias.
 *   3. Cancelación del pedido antes de despacharlo (cliente y dueño; bloqueada tras despacho).
 *   4. Alta de producto suelto y alertas de stock mínimo por producto.
 *   5. Variantes (talla/color) e imágenes de producto.
 *   6. Direcciones múltiples por cliente.
 * Uso: npm run prueba:f3
 */
import { and, eq } from "drizzle-orm";
import { agregarImagenProducto, crearVariante, eliminarImagenProducto, listarImagenesProducto, listarVariantes } from "../arm/src/models/catalogo";
import { agregarDireccionCliente, eliminarDireccionCliente, fichaDeCliente, fijarDireccionPrincipal, listarDireccionesCliente } from "../arm/src/models/clientes";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import { alertasStockBajo, fijarStockMinimo } from "../arm/src/models/inventario";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import {
  aprobarDevolucion,
  cancelarPedido,
  crearEnvio,
  crearPedidoDe,
  leerHistorialPedido,
  listarDevoluciones,
  listarEnviosDePedido,
  marcarEnvioEntregado,
  rechazarDevolucion,
  recibirDevolucion,
  registrarIncidenciaEnvio,
  registrarReembolso,
  solicitarDevolucion,
} from "../arm/src/models/pedidos";

const TENANT = "demo-f3";
const OTRO = "demo-f3-otro";
const CLI = "cli-f3-1";

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

const stockDe = async (id: string) =>
  (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, id))))[0].stock;

async function crearYPagar(resourceId: string, items: Array<{ productoId: string; cantidad: number }>, nroOp: string) {
  const ped = await crearPedidoDe(TENANT, { resourceId, tipoEntrega: "delivery", zona: "Norte", items });
  const comp = await registrarComprobante(TENANT, {
    resourceId,
    imagenRef: `comprobantes/test/${nroOp}.png`,
    imagenMime: "image/png",
    extraido: { montoBs: ped.total_bs, nroOperacion: nroOp, destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) },
  });
  if (!comp.ok) throw new Error(`comp failed: ${comp.motivo}`);
  const apr = await aprobarComprobante(TENANT, comp.comprobanteId, "dueno@tienda.test");
  if (!apr.ok) throw new Error(`apr failed: ${apr.motivo}`);
  return ped;
}

async function main() {
  await sembrar(TENANT, "demo");
  await sembrar(OTRO, "demo");

  // ---------- 1. Alta de producto suelto + stock mínimo + alertas ----------
  const pNuevo = await crearProducto(
    TENANT,
    { id: "EL-900", nombre: "Taladro percutor 750W", categoria: "Herramientas", marca: "Bosch", precioBs: 620, stock: 3, stockMinimo: 5 },
    "dueno@tienda.test",
  );
  ok(pNuevo.ok && pNuevo.id === "EL-900", "1. crearProducto crea un producto suelto con stock y stockMinimo");
  const pDup = await crearProducto(TENANT, { id: "EL-900", nombre: "Duplicado", categoria: "Herramientas", precioBs: 100, stock: 1 }, "dueno@tienda.test");
  ok(!pDup.ok, "2. crearProducto rechaza código duplicado");

  await fijarStockMinimo(TENANT, "HE-001", 2, "dueno@tienda.test"); // HE-001 tiene stock 6 → NO alerta
  const alertas = await alertasStockBajo(TENANT);
  ok(
    alertas.some((a) => a.id === "EL-900") && !alertas.some((a) => a.id === "HE-001"),
    "3. alertasStockBajo incluye EL-900 (stock 3 ≤ mínimo 5) y excluye HE-001 (stock 6 > mínimo 2)",
  );

  // ---------- 2. Variantes e imágenes de producto ----------
  const v1 = await crearVariante(TENANT, { productoId: "EL-900", sku: "EL-900-AZUL", nombre: "Azul 220V", atributos: { color: "azul", voltaje: "220V" }, stock: 2, usuario: "dueno@tienda.test" });
  const v2 = await crearVariante(TENANT, { productoId: "EL-900", sku: "EL-900-ROJO", nombre: "Rojo 220V", atributos: { color: "rojo" }, precioBs: 650, stock: 1, usuario: "dueno@tienda.test" });
  const vDup = await crearVariante(TENANT, { productoId: "EL-900", sku: "EL-900-AZUL", nombre: "Dup", usuario: "dueno@tienda.test" });
  const vars = await listarVariantes(TENANT, "EL-900");
  ok(v1.ok && v2.ok && !vDup.ok && vars.length === 2, "4. variantes: crea 2 variantes (precio propio o heredado) y rechaza SKU duplicado");

  const img1 = await agregarImagenProducto(TENANT, { productoId: "EL-900", imagenRef: "productos/el-900-1.jpg", orden: 1, alt: "Frente", usuario: "dueno@tienda.test" });
  const img2 = await agregarImagenProducto(TENANT, { productoId: "EL-900", imagenRef: "productos/el-900-2.jpg", orden: 2, alt: "Caja", usuario: "dueno@tienda.test" });
  const imgs = await listarImagenesProducto(TENANT, "EL-900");
  const borrada = img2.ok ? await eliminarImagenProducto(TENANT, img2.id) : false;
  ok(img1.ok && img2.ok && imgs.length === 2 && borrada && (await listarImagenesProducto(TENANT, "EL-900")).length === 1, "5. imagenes_producto: agrega, ordena y elimina imágenes");

  // ---------- 3. Direcciones múltiples por cliente ----------
  const d1 = await agregarDireccionCliente(TENANT, CLI, { etiqueta: "Casa", direccion: "Av. Banzer 4to anillo #120" });
  const d2 = await agregarDireccionCliente(TENANT, CLI, { etiqueta: "Trabajo", direccion: "Calle Sucre #45, Centro", referencia: "Frente a la plaza" });
  const ficha1 = await fichaDeCliente(TENANT, CLI);
  ok(d1.ok && d2.ok && d1.esPrincipal && !d2.esPrincipal && ficha1?.direccion === "Av. Banzer 4to anillo #120", "6. direcciones múltiples: primera queda como principal y sincronizada con ficha");

  if (d2.ok) await fijarDireccionPrincipal(TENANT, CLI, d2.id);
  const ficha2 = await fichaDeCliente(TENANT, CLI);
  ok(ficha2?.direccion === "Calle Sucre #45, Centro", "7. fijarDireccionPrincipal actualiza la principal y la ficha del cliente");
  if (d1.ok) await eliminarDireccionCliente(TENANT, CLI, d1.id);
  ok((await listarDireccionesCliente(TENANT, CLI)).length === 1, "8. eliminarDireccionCliente borra la dirección secundaria");

  // ---------- 4. Cancelación antes de despachar ----------
  const stockPlAntes = await stockDe("PL-001");
  const pedCancel = await crearPedidoDe(TENANT, { resourceId: CLI, tipoEntrega: "recojo", zona: null, items: [{ productoId: "PL-001", cantidad: 2 }] });
  const ajenoCancel = await cancelarPedido(TENANT, { codigo: pedCancel.codigo, resourceId: "otro-cliente", motivo: "error", usuario: "cliente" });
  ok(!ajenoCancel.ok && ajenoCancel.motivo === "no_existe", "9. un cliente no puede cancelar el pedido de otro");

  const okCancel = await cancelarPedido(TENANT, { codigo: pedCancel.codigo, resourceId: CLI, motivo: "Cambié de opinión", usuario: "cliente" });
  const stockPlDespues = await stockDe("PL-001");
  const histCancel = await leerHistorialPedido(TENANT, pedCancel.codigo);
  ok(
    okCancel.ok && okCancel.stockRestaurado && stockPlDespues === stockPlAntes && histCancel.some((h) => h.carril === "pedido" && h.estadoNuevo === "cancelado"),
    `10. cancelarPedido antes de despachar cancela, registra historial y devuelve stock (${stockPlAntes} → ${stockPlDespues})`,
  );

  // ---------- 5. Envíos con transportista, guía, envíos parciales e incidencias ----------
  const pedEnv = await crearYPagar(CLI, [{ productoId: "PL-001", cantidad: 3 }, { productoId: "HE-001", cantidad: 1 }], "OP-F3-ENV-1");
  const env1 = await crearEnvio(TENANT, {
    pedidoCodigo: pedEnv.codigo,
    transportista: "Moto Express",
    nroGuia: "ME-1001",
    items: [{ productoId: "PL-001", cantidad: 2 }],
    usuario: "dueno@tienda.test",
  });
  ok(env1.ok && env1.parcial === true, "11. crearEnvio parcial despacha 2 de 3 PL-001 con transportista y guía");

  // Ya despachado (en_camino) → NO se puede cancelar
  const cancelDespachado = await cancelarPedido(TENANT, { codigo: pedEnv.codigo, resourceId: CLI, motivo: "tarde", usuario: "cliente" });
  ok(!cancelDespachado.ok && cancelDespachado.motivo === "ya_despachado", "12. cancelarPedido se rechaza una vez que el pedido fue despachado");

  // Incidencia en envío 1 + entrega
  const inc = env1.ok ? await registrarIncidenciaEnvio(TENANT, env1.envioId, { incidencia: "Portón cerrado, se reprograma", usuario: "dueno@tienda.test" }) : { ok: false };
  const ent1 = env1.ok ? await marcarEnvioEntregado(TENANT, env1.envioId, "dueno@tienda.test") : { ok: false, pedidoCompletado: true };
  ok(inc.ok && ent1.ok && !ent1.pedidoCompletado, "13. incidencia registrada y entrega del envío parcial NO completa todavía el pedido");

  // Segundo envío con el resto (1 PL-001 + 1 HE-001) → al entregarse completa el pedido
  const env2 = await crearEnvio(TENANT, { pedidoCodigo: pedEnv.codigo, transportista: "Moto Express", nroGuia: "ME-1002", usuario: "dueno@tienda.test" });
  const envExceso = await crearEnvio(TENANT, { pedidoCodigo: pedEnv.codigo, transportista: "Moto Express", usuario: "dueno@tienda.test" });
  const ent2 = env2.ok ? await marcarEnvioEntregado(TENANT, env2.envioId, "dueno@tienda.test") : { ok: false, pedidoCompletado: false };
  const [pedEnvFinal] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, pedEnv.codigo)));
  ok(
    env2.ok && !env2.parcial && !envExceso.ok && ent2.ok && ent2.pedidoCompletado && pedEnvFinal.pedidoEstado === "completado" && (await listarEnviosDePedido(TENANT, pedEnv.codigo)).length === 2,
    "14. segundo envío parcial despacha el resto, impide sobre-despacho y al entregarse completa el pedido",
  );

  // ---------- 6. Devoluciones y reembolsos ----------
  const stockHeAntesDev = await stockDe("HE-001");
  const solExceso = await solicitarDevolucion(TENANT, { pedidoCodigo: pedEnv.codigo, resourceId: CLI, motivo: "defecto", items: [{ productoId: "HE-001", cantidad: 2 }] });
  ok(!solExceso.ok && solExceso.motivo === "cantidad_excedida", "15. solicitarDevolucion impide devolver más unidades de las compradas");

  const sol1 = await solicitarDevolucion(TENANT, { pedidoCodigo: pedEnv.codigo, resourceId: CLI, motivo: "Llegó con golpe", items: [{ productoId: "HE-001", cantidad: 1 }] });
  ok(sol1.ok && sol1.montoEstimadoBs === 1450, "16. solicitarDevolucion calcula monto a devolver (1450 Bs) y crea tarea humana");

  const aprDev = sol1.ok ? await aprobarDevolucion(TENANT, sol1.devolucionId, "dueno@tienda.test") : { ok: false };
  ok(aprDev.ok, "17. aprobarDevolucion aprueba la devolución");

  const recDev = sol1.ok ? await recibirDevolucion(TENANT, sol1.devolucionId, "dueno@tienda.test", true) : { ok: false };
  const stockHeDespuesDev = await stockDe("HE-001");
  ok(recDev.ok && stockHeDespuesDev === stockHeAntesDev + 1, `18. recibirDevolucion con reintegro devuelve el stock (${stockHeAntesDev} → ${stockHeDespuesDev})`);

  // Reembolso: rechaza exceso, parcial mantiene `pagado` y al completar el total pasa a `reembolsado`
  const reemExceso = await registrarReembolso(TENANT, { pedidoCodigo: pedEnv.codigo, devolucionId: sol1.ok ? sol1.devolucionId : null, montoBs: 99999, metodo: "transferencia", usuario: "dueno@tienda.test" });
  const reemParcial = await registrarReembolso(TENANT, { pedidoCodigo: pedEnv.codigo, devolucionId: sol1.ok ? sol1.devolucionId : null, montoBs: 1450, metodo: "transferencia", referencia: "REF-REEM-1", usuario: "dueno@tienda.test" });
  const [pedReemParcial] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, pedEnv.codigo)));
  const resto = Math.round((pedEnv.total_bs - 1450) * 100) / 100;
  const reemTotal = await registrarReembolso(TENANT, { pedidoCodigo: pedEnv.codigo, montoBs: resto, metodo: "transferencia", referencia: "REF-REEM-2", usuario: "dueno@tienda.test" });
  const [pedReem] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, pedEnv.codigo)));
  ok(!reemExceso.ok && reemParcial.ok && pedReemParcial.pagoEstado === "pagado" && reemTotal.ok && pedReem.pagoEstado === "reembolsado", "19. registrarReembolso valida tope, parcial deja `pagado` y al completar el total pasa a `reembolsado`");

  // Rechazo de devolución sobre otra línea + aislamiento entre tenants
  const sol2 = await solicitarDevolucion(TENANT, { pedidoCodigo: pedEnv.codigo, resourceId: CLI, motivo: "Sin caja", items: [{ productoId: "PL-001", cantidad: 1 }] });
  const rejOtro = sol2.ok ? await rechazarDevolucion(OTRO, sol2.devolucionId, "intruder", "x") : { ok: true };
  const rejOk = sol2.ok ? await rechazarDevolucion(TENANT, sol2.devolucionId, "dueno@tienda.test", "Producto usado") : { ok: false };
  ok(sol2.ok && !rejOtro.ok && rejOk.ok && (await listarDevoluciones(TENANT, pedEnv.codigo)).length === 2, "20. rechazarDevolucion con motivo + aislamiento entre negocios");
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
