// Prueba (sin modelo) de DATOS DEL CLIENTE y ESTADOS DE ENTREGA. Uso: npm run prueba:entregas
import "./_arm-local";
import { RequestContext } from "@mastra/core/request-context";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { extraerDatosDelCliente, fichaDeCliente, registrarDatosDelCliente } from "../arm/src/models/clientes";
import { avanzarEntrega, entregasPendientes, siguienteEntrega } from "../arm/src/models/entregas";
import { contextoEstadoPedido, pedidosDeCliente } from "../arm/src/models/estado-pedido";
import { crearPedido } from "../agente/src/mastra/tools/crear-pedido";
import { puede } from "../arm/src/controllers/permisos";

const TENANT = "demo-entregas";
const ctx = (resourceId: string) => {
  const requestContext = new RequestContext();
  requestContext.set("tenantId", TENANT);
  requestContext.set("entregaDicha", true);
  return { requestContext, agent: { resourceId, threadId: "hilo" } };
};
const pedir = (cliente: string, tipoEntrega: "recojo" | "delivery") =>
  (crearPedido as any).execute({ items: [{ productoId: "PL-001", cantidad: 1 }], tipoEntrega }, ctx(cliente));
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
  const d1 = await pedir("cli-1", "delivery");
  ok(d1.ok && /Primero pague/.test(d1.mensaje_para_el_cliente) && !/Zona/i.test(d1.mensaje_para_el_cliente), "pedido de delivery: el mensaje dice que primero se paga y luego se pide la ubicación");
  await registrarDatosDelCliente(TENANT, "cli-1", "Me llamo Ana Rojas, mi dirección es calle Sucre 45 esquina Warnes");
  const f = await fichaDeCliente(TENANT, "cli-1");
  ok(f?.nombre === "Ana Rojas" && f?.direccion === "calle Sucre 45 esquina Warnes", "la ficha guarda nombre y dirección");
  ok((await pedido(d1.codigo)).direccion === "calle Sucre 45 esquina Warnes", "…y la dirección llega al pedido de delivery que ya estaba abierto");
  await registrarDatosDelCliente(TENANT, "cli-2", "mi dirección es calle Falsa 1 piso 3");
  ok((await pedido(d1.codigo)).direccion === "calle Sucre 45 esquina Warnes", "la dirección de OTRO cliente no toca mi pedido");
  await registrarDatosDelCliente(TENANT, "cli-1", "gracias, que tengan buen día");
  ok((await fichaDeCliente(TENANT, "cli-1"))?.nombre === "Ana Rojas", "un mensaje sin datos no borra la ficha");

  const d2 = await pedir("cli-1", "delivery");
  ok(d2.ok && (await pedido(d2.codigo)).direccion === "calle Sucre 45 esquina Warnes", "un pedido nuevo del mismo cliente ya nace con su dirección");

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

  // delivery: no sale sin que se haya PEDIDO a la empresa, y tampoco sin dirección
  const d3 = await pedir("cli-4", "delivery");
  await pagar(d3.codigo);
  await avanzarEntrega(TENANT, d3.codigo, "dueno@x");
  const sinPedir = await avanzarEntrega(TENANT, d3.codigo, "dueno@x");
  ok(!sinPedir.ok && sinPedir.motivo === "transicion_invalida", "delivery sin «ya pedí el delivery» NO pasa a «en camino»");
  await db.insert(schema.cotizacionesEnvio).values({ tenantId: TENANT, pedidoCodigo: d3.codigo, estado: "pendiente_datos" });
  const est2 = await pedidosDeCliente(TENANT, "cli-4");
  ok(/ubicación/.test(est2[0].situacion) && est2[0].delivery?.estado === "pendiente_datos", "…y Nova sabe que tiene que pedir ubicación y teléfono");
  await db.update(schema.cotizacionesEnvio).set({ estado: "pedida" }).where(and(eq(schema.cotizacionesEnvio.tenantId, TENANT), eq(schema.cotizacionesEnvio.pedidoCodigo, d3.codigo)));
  await db.update(schema.pedidos).set({ direccion: null }).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, d3.codigo)));
  const sinDir = await avanzarEntrega(TENANT, d3.codigo, "dueno@x");
  ok(!sinDir.ok && sinDir.motivo === "falta_direccion", "delivery pedido pero sin dirección NO pasa a «en camino»");
  await registrarDatosDelCliente(TENANT, "cli-4", "vivo en avenida Cañoto 777");
  r = await avanzarEntrega(TENANT, d3.codigo, "dueno@x");
  ok(r.ok && r.estado === "en_camino", "con la dirección y el delivery pedido: preparando → en camino");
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
