// Pruebas de «¿cómo va mi pedido?» y de la guardia de pago confirmado. Uso: npm run prueba:estado (usa la base, sin modelo)
import "./_arm-local";
import { eq } from "drizzle-orm";
import { asegurarCategoria } from "../arm/src/models/categorias";
import { db, pool, schema } from "../arm/src/models/db";
import { construirInstrucciones, herramientasCompletas, nova } from "../agente/src/mastra/agents/nova";
import { contextoEstadoPedido, pareceConsultaDeEstado, pedidosDeCliente } from "../arm/src/models/estado-pedido";
import { decidir } from "../agente/src/mastra/guardia";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

async function limpiar(t: string) {
  for (const tabla of [schema.comprobantes, schema.pedidoItems, schema.pedidos, schema.productos, schema.auditoria, schema.cuentas, schema.contadoresPedido] as const) {
    await db.delete(tabla).where(eq((tabla as typeof schema.pedidos).tenantId, t));
  }
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, t));
}

async function main() {
  ok(pareceConsultaDeEstado("¿cómo va mi pedido?") && pareceConsultaDeEstado("ya me confirmaron el pago?") && pareceConsultaDeEstado("¿ya está pagado mi pedido P-0001?") && pareceConsultaDeEstado("¿ya llegó mi compra?"), "reconoce preguntas por el pedido");
  ok(!pareceConsultaDeEstado("¿tienen rotomartillos?") && !pareceConsultaDeEstado("hola buenas"), "una consulta de productos no es una consulta de estado");

  const r = await crearNegocioYCuenta({ nombreNegocio: "Tienda Estado", rubro: "ferretería", nombre: "Ana", email: `estado-${Date.now()}@ejemplo.test`, clave: "clave-larga-123", plan: "prueba" });
  if (!r.ok) throw new Error(r.error);
  const T = r.tenantId;
  const r2 = await crearNegocioYCuenta({ nombreNegocio: "Tienda Estado Dos", rubro: "ferretería", nombre: "Beto", email: `estado2-${Date.now()}@ejemplo.test`, clave: "clave-larga-123", plan: "prueba" });
  if (!r2.ok) throw new Error(r2.error);
  const T2 = r2.tenantId;
  try {
    const categoriaId = await asegurarCategoria(db, T, "plomería");
    await db.insert(schema.productos).values({ tenantId: T, id: "X-1", nombre: "Llave de paso", categoriaId, marca: "Acme", descripcion: "Llave", precioBs: 40, stock: 10, mayoreoDesdeUnidades: 5 });
    const pedido = (codigo: string, numero: number, resourceId: string, estado: string) =>
      db.insert(schema.pedidos).values({ tenantId: T, codigo, numero, resourceId, estado, tipoEntrega: "recojo", subtotalBs: 80, envioBs: 0, totalBs: 80 });
    const A = `${T}:ana`, B = `${T}:beto`;
    await pedido("P-0001", 1, A, "pendiente_pago");
    await pedido("P-0002", 2, A, "por_validar");
    await pedido("P-0003", 3, B, "pagado");
    for (const [codigo] of [["P-0001"], ["P-0002"], ["P-0003"]]) await db.insert(schema.pedidoItems).values({ tenantId: T, pedidoCodigo: codigo, productoId: "X-1", nombre: "Llave de paso", cantidad: 2, precioUnitarioBs: 40, subtotalBs: 80 });

    const deAna = await pedidosDeCliente(T, A);
    ok(deAna.length === 2 && deAna.every((p) => p.codigo !== "P-0003"), "el cliente solo ve SUS pedidos (no el de otro cliente)");
    ok((await pedidosDeCliente(T, A, "P-0003")).length === 0, "pedir el código de otro cliente no devuelve nada");
    ok((await pedidosDeCliente(T2, A)).length === 0, "otro negocio no ve estos pedidos");

    const ctxA = await contextoEstadoPedido(T, A, "¿cómo va mi pedido?");
    ok(!!ctxA && ctxA.contexto.includes("P-0002") && ctxA.contexto.includes("TODAVÍA NO está confirmado") && ctxA.contexto.includes("esperando el pago"), "el contexto dice la situación real de cada pedido");
    ok(ctxA?.hayPagadoVerificado === false, "con pedidos sin pagar, NO se habilita decir «pago confirmado»");
    const ctxB = await contextoEstadoPedido(T, B, "¿ya está pagado mi pedido?");
    ok(!!ctxB && ctxB.contexto.includes("CONFIRMADO por una persona") && ctxB.hayPagadoVerificado === true, "un pedido aprobado por una persona sí habilita decirlo");
    const ajeno = await contextoEstadoPedido(T, A, "¿cómo va el pedido P-0003?");
    ok(!!ajeno && ajeno.contexto.includes("NO figura ningún pedido") && !ajeno.contexto.includes("80"), "preguntar por un pedido ajeno: «no lo encuentro a su nombre», sin dar datos");
    const nada = await contextoEstadoPedido(T, `${T}:nuevo`, "¿cómo va mi pedido?");
    ok(!!nada && nada.contexto.includes("NO tiene pedidos") && nada.hayPagadoVerificado === false, "un cliente sin pedidos: no se inventa ninguno");
    ok((await contextoEstadoPedido(T, A, "¿tienen rotomartillos?")) === null, "una consulta de productos no trae pedidos");

    // Las instrucciones incluyen el estado y mantienen la regla de pagos
    const ins = await construirInstrucciones(T, { pedido: ctxA?.contexto });
    ok(ins.includes("Estado de los pedidos de este cliente") && ins.includes("NUNCA confirmes ni des por recibido un pago"), "el estado entra a las instrucciones sin romper la regla de pagos");

    // Guardia de pago confirmado
    const d = (pago: boolean) => decidir({ text: "Su pago fue confirmado por el equipo.", llamaHerramientas: false, steps: [], messages: [], retryCount: 0, montosInventados: [], pagoConfirmadoPorPersona: pago });
    ok(d(false).accion === "reintento", "sin respaldo del sistema, decir «pago confirmado» se bloquea (como siempre)");
    ok(d(true).accion === "pasa", "con respaldo (una persona lo aprobó y el sistema lo informó), se permite");

    // Pase por defecto a herramientas básicas
    const antes = process.env.NOVA_HERRAMIENTAS;
    delete process.env.NOVA_HERRAMIENTAS;
    ok(!herramientasCompletas(), "por defecto, herramientas básicas (modelo pequeño)");
    process.env.NOVA_HERRAMIENTAS = "completas";
    ok(herramientasCompletas(), "NOVA_HERRAMIENTAS=completas se reconoce");
    if (antes === undefined) delete process.env.NOVA_HERRAMIENTAS; else process.env.NOVA_HERRAMIENTAS = antes;
    const tools = Object.keys((await nova.listTools()) ?? {});
    ok(!tools.includes("confirmar_pago") && !tools.includes("aprobar_comprobante") && tools.includes("crear_pedido"), `el agente NO tiene ninguna herramienta para confirmar pagos (${tools.join(", ")})`);
  } finally {
    await limpiar(T);
    await limpiar(T2);
  }
}

main()
  .then(async () => {
    console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
    await pool.end();
    process.exit(fallos === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
