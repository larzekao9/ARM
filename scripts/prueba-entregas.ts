// Prueba (sin modelo) de DATOS DEL CLIENTE y ESTADOS DE ENTREGA. Uso: npm run prueba:entregas
import { RequestContext } from "@mastra/core/request-context";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db";
import { sembrar } from "../src/db/seed";
import { extraerDatosDelCliente, fichaDeCliente, registrarDatosDelCliente } from "../src/mastra/clientes";
import { avanzarEntrega, entregasPendientes, siguienteEntrega } from "../src/mastra/entregas";
import { contextoEstadoPedido, pedidosDeCliente } from "../src/mastra/estado-pedido";
import { crearPedido } from "../src/mastra/tools/crear-pedido";
import { puede } from "../src/panel/permisos";

const TENANT = "demo-entregas";
const ctx = (resourceId: string) => {
  const requestContext = new RequestContext();
  requestContext.set("tenantId", TENANT);
  requestContext.set("entregaDicha", true);
  return { requestContext, agent: { resourceId, threadId: "hilo" } };
};
const pedir = (cliente: string, tipoEntrega: "recojo" | "delivery", zona?: string) =>
  (crearPedido as any).execute({ items: [{ productoId: "PL-001", cantidad: 1 }], tipoEntrega, zona }, ctx(cliente));
const pedido = async (codigo: string) => (await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, codigo))))[0];
const pagar = (codigo: string) => db.update(schema.pedidos).set({ estado: "pagado" }).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, codigo)));

let fallos = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "✅" : "❌"} ${msg}`); if (!cond) fallos++; };

async function main() {
  // ---------- lectura de nombre y dirección (función pura) ----------
  const x = extraerDatosDelCliente;
  ok(x("Me llamo Carlos Mamani y quiero una lavadora").nombre === "Carlos Mamani", "nombre: «me llamo Carlos Mamani y quiero…»");
  ok(x("hola soy maria").nombre === "Maria", "nombre: «soy maria»");
  ok(!x("soy de Santa Cruz").nombre && !x("soy cliente antiguo").nombre, "«soy de…» y «soy cliente» NO son nombres");
  ok(x("mi dirección es Av. Banzer 4to anillo #345, casa verde. Gracias").direccion === "Av. Banzer 4to anillo #345, casa verde", "dirección: «mi dirección es…» (corta en el punto final)");
  ok(!!x("vivo en Equipetrol, calle 5 casa 12").direccion?.startsWith("Equipetrol"), "dirección: «vivo en…»");
  ok(!!x("mándenlo a calle Los Pinos 120 por favor").direccion?.startsWith("calle Los Pinos 120"), "dirección: empieza con «calle»");
  ok(!x("quiero delivery a la zona norte").direccion && !x("¿tienen lavadoras?").direccion, "una pregunta o solo la zona NO es una dirección");
  ok(!x("mi dirección es http://malo.com/robar").direccion && !x("dirección: escribeme a x@y.com").direccion, "enlaces y correos NO se guardan como dirección");

  // ---------- ficha y pedidos ----------
  await sembrar(TENANT, "demo");
  const zona = (await db.select().from(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, TENANT)))[0];
  const d1 = await pedir("cli-1", "delivery", zona.id);
  ok(d1.ok && /falta|dirección o una referencia|Escríbanos/i.test(d1.mensaje_para_el_cliente), "pedido de delivery sin dirección: el mensaje le pide su dirección");
  await registrarDatosDelCliente(TENANT, "cli-1", "Me llamo Ana Rojas, mi dirección es calle Sucre 45 esquina Warnes");
  const f = await fichaDeCliente(TENANT, "cli-1");
  ok(f?.nombre === "Ana Rojas" && f?.direccion === "calle Sucre 45 esquina Warnes", "la ficha guarda nombre y dirección");
  ok((await pedido(d1.codigo)).direccion === "calle Sucre 45 esquina Warnes", "…y la dirección llega al pedido de delivery que ya estaba abierto");
  await registrarDatosDelCliente(TENANT, "cli-2", "mi dirección es calle Falsa 1 piso 3");
  ok((await pedido(d1.codigo)).direccion === "calle Sucre 45 esquina Warnes", "la dirección de OTRO cliente no toca mi pedido");
  await registrarDatosDelCliente(TENANT, "cli-1", "gracias, que tengan buen día");
  ok((await fichaDeCliente(TENANT, "cli-1"))?.nombre === "Ana Rojas", "un mensaje sin datos no borra la ficha");

  const d2 = await pedir("cli-1", "delivery", zona.id);
  ok(d2.ok && (await pedido(d2.codigo)).direccion === "calle Sucre 45 esquina Warnes" && /Dirección: calle Sucre/.test(d2.mensaje_para_el_cliente), "un pedido nuevo del mismo cliente ya nace con su dirección");

  // ---------- entregas ----------
  const r1 = await pedir("cli-3", "recojo");
  ok(!(await avanzarEntrega(TENANT, r1.codigo, "dueno@x")).ok, "un pedido SIN pagar no se puede entregar");
  await pagar(r1.codigo);
  ok(siguienteEntrega("recojo", "preparando") === "listo_para_recoger" && siguienteEntrega("delivery", "preparando") === "en_camino" && siguienteEntrega("recojo", "entregado") === null, "ruta de estados: recojo y delivery");
  let r = await avanzarEntrega(TENANT, r1.codigo, "dueno@x", "por_preparar");
  ok(r.ok && r.estado === "preparando", "por preparar → preparando");
  const doble = await avanzarEntrega(TENANT, r1.codigo, "otro@x", "por_preparar");
  ok(!doble.ok && (await pedido(r1.codigo)).entregaEstado === "preparando", "doble clic / dos personas: el segundo NO avanza otra vez");
  r = await avanzarEntrega(TENANT, r1.codigo, "dueno@x", "preparando");
  ok(r.ok && r.estado === "listo_para_recoger", "recojo: preparando → listo para recoger");
  const est = await contextoEstadoPedido(TENANT, "cli-3", "¿cómo va mi pedido?");
  ok(!!est && /LISTO para recoger/.test(est.contexto), "Nova le puede decir al cliente que está listo para recoger (dato real)");
  r = await avanzarEntrega(TENANT, r1.codigo, "dueno@x", "listo_para_recoger");
  ok(r.ok && r.estado === "entregado" && !!(await pedido(r1.codigo)).entregadoEn, "listo → entregado (queda la fecha)");
  ok(!(await avanzarEntrega(TENANT, r1.codigo, "dueno@x")).ok, "un pedido entregado ya no avanza");
  ok(!(await entregasPendientes(TENANT)).some((e) => e.codigo === r1.codigo), "…y sale de «entregas por atender»");

  // delivery sin dirección no sale
  const d3 = await pedir("cli-4", "delivery", zona.id);
  await pagar(d3.codigo);
  await avanzarEntrega(TENANT, d3.codigo, "dueno@x");
  const sinDir = await avanzarEntrega(TENANT, d3.codigo, "dueno@x");
  ok(!sinDir.ok && sinDir.motivo === "falta_direccion", "delivery sin dirección NO pasa a «en camino»");
  const est2 = await pedidosDeCliente(TENANT, "cli-4");
  ok(/FALTA la dirección/.test(est2[0].situacion), "…y Nova sabe que tiene que pedirla");
  await registrarDatosDelCliente(TENANT, "cli-4", "vivo en avenida Cañoto 777");
  r = await avanzarEntrega(TENANT, d3.codigo, "dueno@x");
  ok(r.ok && r.estado === "en_camino", "con la dirección, delivery: preparando → en camino");
  ok(/EN CAMINO/.test((await pedidosDeCliente(TENANT, "cli-4"))[0].situacion), "Nova dice «en camino» solo porque una persona lo marcó");
  const pend = await entregasPendientes(TENANT);
  ok(pend.some((e) => e.codigo === d3.codigo && e.items.length === 1), "«entregas por atender» lista el pedido con sus productos");

  // aislamiento y permisos
  ok(!(await avanzarEntrega("otro-negocio", d3.codigo, "x")).ok, "otro negocio no puede mover mis entregas");
  let sinPersona = false;
  try { await avanzarEntrega(TENANT, d3.codigo, " "); } catch { sinPersona = true; }
  ok(sinPersona, "sin persona identificada no se mueve nada");
  ok(puede("dueno", "entregas") && !puede("vendedor", "entregas"), "solo el dueño mueve entregas");

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
