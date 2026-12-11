/**
 * PRUEBA DEL MÓDULO PEDIDOS (Fase 3 · docs/plan-modulos-arm.md §4).
 * Verifica:
 *  - Función única `transicionarPedido`: valida transiciones válidas e inválidas en los 3 carriles,
 *    escribe siempre `historial_pedido` y `auditoria` en la misma transacción.
 *  - `crearPedidoManual`: calcula montos desde el catálogo, reserva stock con inventario,
 *    y asigna el cliente genérico «mostrador» (D10) cuando no se indica cliente.
 *  - La columna legada `pedidos.estado` ya no existe en Postgres (migración 0022).
 *  - Aislamiento entre negocios.
 *
 * Uso: npm run prueba:pedidos-modulo
 */
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { leerCatalogo } from "../arm/src/models/datos";
import {
  RESOURCE_MOSTRADOR,
  cancelarPedido,
  crearPedidoManual,
  leerHistorialPedido,
  transicionEntregaValida,
  transicionPagoValida,
  transicionPedidoValida,
  transicionarPedido,
} from "../arm/src/models/pedidos";
import { leerMovimientos } from "../arm/src/models/inventario";

const A = "demo-ped-mod-a";
const B = "demo-ped-mod-b";

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

async function main() {
  // 1) Funciones puras de validación de transiciones
  ok(transicionPedidoValida("creado", "confirmado") && !transicionPedidoValida("cancelado", "confirmado"), "transiciones de carril pedido (válidas e inválidas)");
  ok(transicionPagoValida("pendiente", "por_validar") && transicionPagoValida("pagado", "reembolsado") && !transicionPagoValida("reembolsado", "pagado"), "transiciones de carril pago (válidas e inválidas)");
  ok(transicionEntregaValida("por_preparar", "preparando") && !transicionEntregaValida("entregado", "preparando"), "transiciones de carril envío (válidas e inválidas)");

  // 2) Confirmar en Postgres que la columna legada `pedidos.estado` ya no existe (migración 0022)
  const colRes = await db.execute(
    sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'pedidos' and column_name = 'estado'`,
  );
  ok(colRes.rows.length === 0, "migración 0022: la columna legada pedidos.estado ya no existe");

  await sembrar(A, "demo");
  await sembrar(B, "demo");
  const catA = await leerCatalogo(A);
  const prod = catA[0];
  const stockAntes = prod.stock;

  // 3) Crear pedido manual sin cliente → asigna cliente genérico «mostrador» (D10) y calcula montos
  const m1 = await crearPedidoManual(A, {
    items: [{ productoId: prod.id, cantidad: 2 }],
    tipoEntrega: "recojo",
    usuario: "dueno@a",
  });
  ok(m1.ok && m1.pedido.total_bs === Math.round(prod.precio_bs * 2 * 100) / 100, "crearPedidoManual calcula montos desde el catálogo");
  const cod1 = m1.ok ? m1.pedido.codigo : "";

  const [ped1] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, A), eq(schema.pedidos.codigo, cod1)));
  ok(ped1.resourceId === RESOURCE_MOSTRADOR, "pedido manual sin cliente queda con resourceId = 'mostrador' (D10)");

  const [cliMostrador] = await db
    .select()
    .from(schema.clientes)
    .where(and(eq(schema.clientes.tenantId, A), eq(schema.clientes.resourceId, RESOURCE_MOSTRADOR)));
  ok(!!cliMostrador && cliMostrador.nombre === "Mostrador", "el cliente genérico «Mostrador» se creó automáticamente");

  const [prodDesp] = await db
    .select({ stock: schema.productos.stock })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, A), eq(schema.productos.id, prod.id)));
  ok(prodDesp.stock === stockAntes - 2, "crearPedidoManual reserva stock a través de inventario");
  const movs = await leerMovimientos(A, { productoId: prod.id, limite: 5 });
  ok(movs[0]?.tipo === "reserva" && movs[0]?.referencia === cod1 && movs[0]?.usuario === "dueno@a", "la reserva manual registra movimiento con usuario y referencia");

  // Segundo pedido manual sin cliente reutiliza «mostrador» sin error
  const m2 = await crearPedidoManual(A, {
    items: [{ productoId: prod.id, cantidad: 1 }],
    tipoEntrega: "recojo",
    usuario: "dueno@a",
  });
  ok(m2.ok, "segundo pedido manual sin cliente reutiliza «mostrador» sin duplicar");

  // Rechaza sin persona identificada o sin productos
  let sinPersona = false;
  try {
    await crearPedidoManual(A, { items: [{ productoId: prod.id, cantidad: 1 }], tipoEntrega: "recojo", usuario: "   " });
  } catch {
    sinPersona = true;
  }
  ok(sinPersona, "crearPedidoManual exige una persona identificada");
  const vacio = await crearPedidoManual(A, { items: [], tipoEntrega: "recojo", usuario: "dueno@a" });
  ok(!vacio.ok && vacio.motivo === "datos_invalidos", "crearPedidoManual rechaza lista vacía");

  // 4) transicionarPedido: transición válida escribe historial + auditoría; transición inválida se rechaza
  const trOk = await db.transaction((tx) =>
    transicionarPedido(tx, A, cod1, {
      pagoEstado: "pagado",
      pedidoEstado: "confirmado",
      pagadoEn: new Date(),
      usuario: "dueno@a",
      nota: "cobro verificado",
    }),
  );
  ok(trOk.ok && trOk.cambiado && trOk.despues.pagoEstado === "pagado" && trOk.despues.pedidoEstado === "confirmado", "transicionarPedido aplica transición válida");

  const hist1 = await leerHistorialPedido(A, cod1);
  ok(
    hist1.some((h) => h.carril === "pago" && h.estadoAnterior === "pendiente" && h.estadoNuevo === "pagado" && h.usuario === "dueno@a") &&
      hist1.some((h) => h.carril === "pedido" && h.estadoAnterior === "creado" && h.estadoNuevo === "confirmado"),
    "transicionarPedido guarda historial inmutable en cada carril modificado",
  );
  const aud1 = await db
    .select()
    .from(schema.auditoria)
    .where(and(eq(schema.auditoria.tenantId, A), eq(schema.auditoria.entidadId, cod1), eq(schema.auditoria.accion, "pedido_estado_actualizado")));
  ok(aud1.length >= 1 && aud1[0].quien === "dueno@a", "transicionarPedido registra auditoría en la misma transacción");

  const trBad = await db.transaction((tx) =>
    transicionarPedido(tx, A, cod1, {
      pagoEstado: "pendiente",
      usuario: "dueno@a",
    }),
  );
  ok(!trBad.ok && trBad.motivo === "transicion_invalida", "transicionarPedido rechaza retroceso inválido (pagado → pendiente)");

  const trBadEnt = await db.transaction((tx) =>
    transicionarPedido(tx, A, cod1, {
      entregaEstado: "entregado",
      usuario: "dueno@a",
    }),
  );
  ok(!trBadEnt.ok && trBadEnt.motivo === "transicion_invalida", "transicionarPedido rechaza salto de entrega (por_preparar → entregado)");

  // 5) Aislamiento entre negocios: B no puede transicionar ni cancelar pedidos de A
  const trAjeno = await db.transaction((tx) =>
    transicionarPedido(tx, B, cod1, {
      pedidoEstado: "cancelado",
      usuario: "dueno@b",
    }),
  );
  ok(!trAjeno.ok && trAjeno.motivo === "no_existe", "aislamiento: otro negocio no puede transicionar el pedido");
  const canAjeno = await cancelarPedido(B, { codigo: cod1, motivo: "intento", usuario: "dueno@b" });
  ok(!canAjeno.ok && canAjeno.motivo === "no_existe", "aislamiento: otro negocio no puede cancelar el pedido");

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
