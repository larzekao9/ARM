// Prueba directa (sin modelo) de las herramientas contra Postgres. Uso: npm run prueba:tools
// Usa su propio tenant ("demo-tools", copia de la demo): no toca tus datos de prueba manual.
import { RequestContext } from "@mastra/core/request-context";
import { eq, and } from "drizzle-orm";
import { db, pool, schema } from "../src/db";
import { sembrar } from "../src/db/seed";
import { calcularEnvio } from "../src/mastra/tools/calcular-envio";
import { crearPedido } from "../src/mastra/tools/crear-pedido";
import { verCatalogo } from "../src/mastra/tools/ver-catalogo";
import { pasarAPersona } from "../src/mastra/tools/pasar-a-persona";
import { escalamientoAbierto, cerrarEscalamiento, leerEscalamientos, novaDebeResponder } from "../src/mastra/datos";

const TENANT = "demo-tools";
const ctx = (resourceId = "cliente-1") => {
  const requestContext = new RequestContext();
  requestContext.set("tenantId", TENANT);
  return { requestContext, agent: { resourceId, threadId: "hilo-1" } };
};
const run = (t: any, input: unknown, resourceId?: string) => t.execute(input, ctx(resourceId));
const stockDe = async (id: string) =>
  (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, id))))[0].stock;

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

async function main() {
  await sembrar(TENANT, "demo");

  const r1 = await run(verCatalogo, { texto: "¿Tienen rotomartillos?" });
  ok(r1.productos.map((p: any) => p.id).join() === "HE-001,HE-002", "ver_catalogo: rotomartillos → HE-001 y HE-002");
  ok((await run(verCatalogo, { texto: "generador eléctrico" })).encontrados === 0, "ver_catalogo: producto inexistente → 0");
  ok((await run(calcularEnvio, { zona: "zona norte" })).costo_bs === 20, "calcular_envio: Zona Norte = 20");
  ok((await run(calcularEnvio, { zona: "Luna" })).existe === false, "calcular_envio: zona inexistente");

  const sinStock = await run(crearPedido, { items: [{ productoId: "HE-002", cantidad: 1 }], tipoEntrega: "recojo" });
  ok(sinStock.ok === false, "crear_pedido: stock 0 → rechazado");
  const mayoreo = await run(crearPedido, { items: [{ productoId: "TO-001", cantidad: 200 }], tipoEntrega: "recojo" });
  ok(mayoreo.motivo === "mayoreo", "crear_pedido: 200 cajas → lo decide una persona");
  const sinZona = await run(crearPedido, { items: [{ productoId: "HE-003", cantidad: 1 }], tipoEntrega: "delivery" });
  ok(sinZona.ok === false, "crear_pedido: delivery sin zona → rechazado");
  ok((await db.select().from(schema.pedidos).where(eq(schema.pedidos.tenantId, TENANT))).length === 0, "los rechazos no crearon pedidos");

  // Pedido de 2 productos con delivery: 1450 + 2×38 + 20 = 1546
  const a = await run(crearPedido, { items: [{ productoId: "HE-001", cantidad: 1 }, { productoId: "PL-001", cantidad: 2 }], tipoEntrega: "delivery", zona: "Norte" });
  ok(a.ok && a.codigo === "P-0001" && a.total_bs === 1546 && a.estado === "pendiente_pago", `pedido ${a.codigo}: total ${a.total_bs} (esperado 1546), ${a.estado}`);
  ok((await stockDe("HE-001")) === 5 && (await stockDe("PL-001")) === 58, "el stock se descontó (HE-001: 6→5, PL-001: 60→58)");

  // Concurrencia: queda 1 unidad de HE-001 y 6 clientes la piden a la vez.
  await db.update(schema.productos).set({ stock: 1 }).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, "HE-001")));
  const resultados = await Promise.all(
    Array.from({ length: 6 }, (_, i) => run(crearPedido, { items: [{ productoId: "HE-001", cantidad: 1 }], tipoEntrega: "recojo" }, `cli-conc-${i}`)),
  );
  const ganadores = resultados.filter((r) => r.ok);
  ok(ganadores.length === 1, `concurrencia: 6 clientes por la última unidad → ${ganadores.length} se la lleva`);
  ok((await stockDe("HE-001")) === 0, "concurrencia: el stock queda en 0 (nunca negativo)");

  // Códigos consecutivos y únicos con pedidos simultáneos.
  const rapidos = await Promise.all(
    Array.from({ length: 5 }, (_, i) => run(crearPedido, { items: [{ productoId: "PL-003", cantidad: 1 }], tipoEntrega: "recojo" }, `cli-rapido-${i}`)),
  );
  const codigos = rapidos.map((r) => r.codigo).sort();
  ok(new Set(codigos).size === 5 && codigos.every(Boolean), `5 pedidos simultáneos → códigos únicos: ${codigos.join(", ")}`);

  // Aislamiento entre negocios: otro tenant no ve estos pedidos ni este stock.
  await sembrar("demo-otro", "demo");
  const otros = await db.select().from(schema.pedidos).where(eq(schema.pedidos.tenantId, "demo-otro"));
  ok(otros.length === 0, "aislamiento: otro tenant empieza sin pedidos y con su propio stock");

  // ---- Pase a humano ----
  ok(await novaDebeResponder(TENANT, "cliente-2"), "pase a humano: antes de escalar, Nova responde");
  const mayoreoCli = await run(crearPedido, { items: [{ productoId: "TO-001", cantidad: 200 }], tipoEntrega: "recojo" }, "cliente-2");
  const e1 = await escalamientoAbierto(TENANT, "cliente-2");
  ok(mayoreoCli.requiere_persona === true && e1?.motivo === "mayoreo" && /200 x Tornillo drywall/.test(e1.resumen), `crear_pedido de mayoreo escala solo desde el código: "${e1?.resumen}"`);
  ok(!(await novaDebeResponder(TENANT, "cliente-2")), "pase a humano: con el caso abierto, Nova deja de responder a ese cliente");
  ok(await novaDebeResponder(TENANT, "cliente-3"), "pase a humano: otros clientes siguen atendidos por Nova");
  const dup = await run(pasarAPersona, { motivo: "pide_persona", resumen: "Quiere hablar con una persona" }, "cliente-2");
  ok(dup.ya_estaba_abierto === true && (await leerEscalamientos(TENANT)).filter((e) => e.resourceId === "cliente-2").length === 1, "pasar_a_persona dos veces → un solo escalamiento abierto");
  const nuevo = await run(pasarAPersona, { motivo: "descuento", resumen: "Pide descuento por 3 taladros" }, "cliente-3");
  ok(nuevo.ok && !nuevo.ya_estaba_abierto, "pasar_a_persona: cliente nuevo → escalamiento creado");
  await cerrarEscalamiento(TENANT, e1!.id);
  ok(await novaDebeResponder(TENANT, "cliente-2"), "cuando la persona termina, Nova vuelve a responder");

  (process.env as Record<string, string>).NODE_ENV = "production";
  const sin = await verCatalogo.execute!({ texto: "x" }, { requestContext: new RequestContext() } as any).then(() => false, () => true);
  ok(sin, "sin tenantId en producción → error");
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
