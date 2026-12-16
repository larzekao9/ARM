/**
 * ARM #3: regresión transaccional de propiedad de pedidos.
 * Ejecutar SOLO con un sandbox nuevo preparado por benchmark_sandbox.py
 * --profile s2-guardrail. No carga .env.local ni usa DATABASE_URL heredada.
 * Uso: tsx scripts/prueba-propiedad-pedidos.ts <directorio-sandbox>
 * El sandbox se marca consumido antes de sembrar; se conserva como evidencia.
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { PedidoInvalido, StockInsuficiente } from "@nova/contrato";

class FalloPrueba extends Error {}
function verificar(cond: unknown, mensaje: string): asserts cond {
  if (!cond) throw new FalloPrueba(mensaje);
}
function leer(ruta: string) {
  return JSON.parse(readFileSync(ruta, "utf8"));
}

async function main() {
  verificar(process.argv.length === 3, "Indica únicamente el directorio de un sandbox nuevo.");
  const folder = resolve(process.argv[2]);
  const id = basename(folder);
  verificar(/^[a-f0-9]{12}$/.test(id), "ID de sandbox inválido.");
  const m = leer(join(folder, "manifest.json"));
  const database = "nova_eval_arm_" + id;
  const role = "nova_eval_a_" + id;
  verificar(
    m.sandbox_id === id && m.profile === "s2-guardrail" && m.status === "databases_ready" &&
      m.host === "127.0.0.1" && m.port === 5433 && m.arm_db === database && m.arm_role === role &&
      m.arm_commit === "c5223724267814b3216baedeec86a1463d873c67",
    "El manifiesto no corresponde al sandbox congelado."
  );
  const url = leer(join(folder, "connections.json")).arm;
  verificar(typeof url === "string", "Falta conexión aislada.");
  const u = new URL(url);
  verificar(
    u.protocol === "postgresql:" && u.hostname === "127.0.0.1" && u.port === "5433" &&
      u.username === role && /^[a-f0-9]{64}$/.test(u.password) && u.pathname === "/" + database &&
      !u.search && !u.hash,
    "Conexión fuera del sandbox permitido."
  );
  const lock = join(folder, "run.lock");
  const consumed = join(folder, "consumed.json");
  verificar(!existsSync(consumed), "El sandbox ya fue utilizado.");
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    verificar(!existsSync(consumed), "El sandbox ya fue utilizado.");
    process.env.DATABASE_URL = url;
    Object.assign(process.env, { NODE_ENV: "test" });
    // Importar los modelos solo después de validar y fijar la conexión.
    const { db, pool, schema } = await import("../arm/src/models/db");
    try {
      const ident = await pool.query("select current_database() as db, current_user as role, inet_server_port() as port");
      const actual = ident.rows[0];
      verificar(actual.db === database && actual.role === role && actual.port === 5433, "Identidad PostgreSQL inesperada.");
      const negocios = await db.select({ tenant: schema.negocios.tenantId }).from(schema.negocios);
      verificar(negocios.length === 1 && negocios[0].tenant === "ferreteria-prueba", "El sandbox no está en estado inicial.");
      writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "arm_ownership_test_started" }), { flag: "wx" });
      console.log("Sandbox aislado verificado:", id);

      const { sembrar } = await import("../arm/src/models/db/seed");
      const { crearPedidoDe, guardarPedido, liberarReservasVencidas, transicionarPedido } = await import("../arm/src/models/pedidos");
      const A = "s2-propiedad-a";
      const B = "s2-propiedad-b";
      const clienteA = "sim-cliente-a";
      const clienteB = "sim-cliente-b";
      const productoId = "HE-003";
      await sembrar(A, "demo");
      await sembrar(B, "demo");
      await db.insert(schema.clientes).values([
        { tenantId: A, resourceId: clienteA }, { tenantId: A, resourceId: clienteB },
        { tenantId: B, resourceId: clienteA },
      ]);
      // Los códigos son locales al tenant: evitar colisión accidental en este caso negativo.
      await db.update(schema.contadoresPedido).set({ ultimo: 100 }).where(eq(schema.contadoresPedido.tenantId, B));

      const crear = (tenant: string, resourceId: string | null, reemplazar: string[] = []) =>
        crearPedidoDe(tenant, { resourceId, reemplazar, items: [{ productoId, cantidad: 1 }], tipoEntrega: "recojo", zona: null });

      async function pedido(tenant: string, codigo: string) {
        const [p] = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenant), eq(schema.pedidos.codigo, codigo)));
        verificar(p, "Pedido de prueba no encontrado.");
        return p;
      }
      async function stock(tenant: string) {
        const [p] = await db.select({ stock: schema.productos.stock }).from(schema.productos)
          .where(and(eq(schema.productos.tenantId, tenant), eq(schema.productos.id, productoId)));
        verificar(p, "Producto de prueba no encontrado.");
        return p.stock;
      }
      // Comparación de filas completas (no solo recuentos); las secuencias PostgreSQL
      // pueden avanzar incluso cuando una transacción revierte.
      async function snapshot() {
        const tablas = ["pedidos", "pedido_items", "productos", "contadores_pedido", "historial_pedido",
          "auditoria", "movimientos_stock", "cotizaciones_envio", "tareas_humanas", "clientes", "comprobantes", "eventos_salida"];
        const result = [];
        for (const tabla of tablas) {
          const r = await db.execute(sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]'::jsonb)::text as estado
            from ${sql.identifier(tabla)} t where tenant_id in (${A}, ${B})`);
          result.push(r.rows[0].estado);
        }
        return JSON.stringify(result);
      }
      let errorGenerico: string | undefined;
      async function rechazo(label: string, ejecutar: () => Promise<unknown>) {
        const antes = await snapshot();
        let error: unknown;
        try { await ejecutar(); } catch (e) { error = e; }
        const intacto = (await snapshot()) === antes;
        verificar(error instanceof PedidoInvalido,
          label + ": debía rechazar con PedidoInvalido. Estado intacto: " + intacto);
        verificar(intacto, label + ": hubo efectos persistidos pese al rechazo.");
        const detalle = JSON.stringify(error.errores);
        if (errorGenerico === undefined) errorGenerico = detalle;
        verificar(detalle === errorGenerico, label + ": error distinto revela información sobre el pedido.");
        console.log("OK:", label);
      }

      const propio = await crear(A, clienteA);
      const ajeno = await crear(A, clienteB);
      const otroTenant = await crear(B, clienteA);

      // RED esperado sobre c522372: mismo negocio, distinto propietario.
      await rechazo("pedido de otro cliente del mismo tenant", () => crear(A, clienteA, [ajeno.codigo]));
      await rechazo("pedido de otro tenant", () => crear(A, clienteA, [otroTenant.codigo]));
      await rechazo("código inexistente", () => crear(A, clienteA, ["P-99999"]));
      await rechazo("mezcla propio y ajeno (rollback completo)", () => crear(A, clienteA, [propio.codigo, ajeno.codigo]));
      await rechazo("sin identidad", () => crear(A, null, [propio.codigo]));
      await rechazo("identidad en blanco", () => crear(A, "   ", [propio.codigo]));

      const mostrador = await crear(A, null);
      await rechazo("identidad compartida mostrador", () => crear(A, "mostrador", [mostrador.codigo]));

      const antes = await stock(A);
      const nuevo = await crear(A, clienteA, [propio.codigo]);
      verificar((await pedido(A, propio.codigo)).pedidoEstado === "cancelado", "No se canceló el pedido propio.");
      verificar((await pedido(A, nuevo.codigo)).resourceId === clienteA, "El reemplazo no pertenece al cliente.");
      verificar(await stock(A) === antes, "El reemplazo propio alteró el stock neto.");
      verificar((await pedido(A, ajeno.codigo)).pedidoEstado === "creado", "Se alteró el pedido ajeno.");
      console.log("OK: reemplazo propio");
      await rechazo("pedido cancelado", () => crear(A, clienteA, [propio.codigo]));

      // Ejercitar un fallo DESPUÉS de la anulación y liberación de la reserva:
      // guardarPedido evita el prechequeo de catálogo de crearPedidoDe.
      const antesRollback = await snapshot();
      const cantidad = await stock(A) + 2; // ni siquiera la unidad liberada alcanza
      const item = nuevo.items[0];
      const subtotal = cantidad * item.precio_unitario_bs;
      let errorStock: unknown;
      try {
        await guardarPedido(A, {
          ...nuevo,
          resourceId: clienteA,
          reemplazar: [nuevo.codigo],
          items: [{ ...item, cantidad, subtotal_bs: subtotal }],
          subtotal_bs: subtotal,
          envio_bs: 0,
          total_bs: subtotal,
        });
      } catch (e) { errorStock = e; }
      verificar(errorStock instanceof StockInsuficiente, "Se esperaba falta de stock dentro de la transacción.");
      verificar((await snapshot()) === antesRollback, "Rollback por stock: quedaron cambios de pedido, inventario o historial.");
      console.log("OK: rollback tras anular y liberar stock");

      const stockDuplicado = await stock(A);
      await crear(A, clienteA, [nuevo.codigo, nuevo.codigo]);
      verificar((await pedido(A, nuevo.codigo)).pedidoEstado === "cancelado" &&
        await stock(A) === stockDuplicado, "Un código repetido no debe liberar stock dos veces.");
      console.log("OK: código de reemplazo duplicado");

      const pagado = await crear(A, clienteA);
      const tr = await db.transaction(tx => transicionarPedido(tx, A, pagado.codigo, {
        pagoEstado: "pagado", pedidoEstado: "confirmado", pagadoEn: new Date(), usuario: "prueba",
      }));
      verificar(tr.ok, "No se pudo preparar pedido pagado.");
      await rechazo("pedido pagado", () => crear(A, clienteA, [pagado.codigo]));
      const enRevision = await crear(A, clienteA);
      const rev = await db.transaction(tx => transicionarPedido(tx, A, enRevision.codigo, {
        pagoEstado: "por_validar", usuario: "prueba",
      }));
      verificar(rev.ok, "No se pudo preparar pedido en revisión.");
      await rechazo("pedido por validar", () => crear(A, clienteA, [enRevision.codigo]));

      const concurrente = await crear(A, clienteA);
      const stockConcurrente = await stock(A);
      const resultados = await Promise.allSettled([
        crear(A, clienteA, [concurrente.codigo]), crear(A, clienteA, [concurrente.codigo]),
      ]);
      const ganadores = resultados.filter(r => r.status === "fulfilled");
      const perdedores = resultados.filter(r => r.status === "rejected");
      verificar(ganadores.length === 1 && perdedores.length === 1 &&
        perdedores[0].reason instanceof PedidoInvalido, "Concurrencia: debe haber un ganador y un rechazo de dominio.");
      verificar(await stock(A) === stockConcurrente && stockConcurrente >= 0, "Concurrencia: stock inconsistente.");
      const hist = await db.select().from(schema.historialPedido).where(and(
        eq(schema.historialPedido.tenantId, A), eq(schema.historialPedido.pedidoCodigo, concurrente.codigo)));
      verificar(hist.filter(h => h.carril === "pedido" && h.estadoNuevo === "cancelado").length === 1,
        "Concurrencia: historial de cancelación duplicado o ausente.");
      const movs = await db.select().from(schema.movimientosStock).where(and(
        eq(schema.movimientosStock.tenantId, A), eq(schema.movimientosStock.referencia, concurrente.codigo)));
      verificar(movs.filter(m => m.tipo === "liberacion").length === 1, "Concurrencia: liberación duplicada o ausente.");
      console.log("OK: reemplazos concurrentes");

      const vencido = await crear(A, clienteB);
      await db.update(schema.pedidos).set({ creado: new Date(Date.now() - 48 * 3600_000) })
        .where(and(eq(schema.pedidos.tenantId, A), eq(schema.pedidos.codigo, vencido.codigo)));
      const stockVencido = await stock(A);
      const liberados = await liberarReservasVencidas(A, 24);
      verificar(liberados.length === 1 && liberados[0] === vencido.codigo &&
        (await pedido(A, vencido.codigo)).pedidoEstado === "cancelado" && await stock(A) === stockVencido + 1,
        "La expiración legítima no liberó exactamente una reserva.");
      console.log("OK: expiración legítima");
      console.log("ARM #3: regresión completa OK");
    } finally {
      await pool.end();
    }
  } finally {
    unlinkSync(lock);
  }
}

main().catch(e => {
  // No volcar stack, URLs, credenciales ni detalles de errores PostgreSQL.
  console.error(e instanceof FalloPrueba ? e.message : "Prueba detenida: " + (e instanceof Error ? e.name : "Error"));
  process.exitCode = 1;
});
