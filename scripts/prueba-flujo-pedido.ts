// Prueba (sin modelo) del FLUJO DE PEDIDO y de la búsqueda tras los fallos vistos en el chat real. Uso: npm run prueba:flujo
// Cubre: entrega explícita antes de crear el pedido, un solo pedido sin pagar por cliente (repetir = mismo pedido; cambiar = reemplazo con stock devuelto),
// ids inventados con sugerencias reales, negocio sin control de stock, búsqueda de varios productos, errores de tipeo y presupuesto.
import { RequestContext } from "@mastra/core/request-context";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db";
import { sembrar } from "../src/db/seed";
import { buscarProductos, buscarProductosVarios, extraerPresupuesto } from "../src/mastra/busqueda";
import type { Producto } from "../src/mastra/datos";
import { detectarEscalamiento } from "../src/mastra/entrada";
import { entregaDicha, pideArmarPedido } from "../src/mastra/intencion";
import { crearPedido } from "../src/mastra/tools/crear-pedido";
import { procesarMensaje, lectoresReales } from "../src/mastra/pipeline";

const TENANT = "demo-flujo";
const ctx = (resourceId: string, entrega: boolean | undefined) => {
  const requestContext = new RequestContext();
  requestContext.set("tenantId", TENANT);
  if (entrega !== undefined) requestContext.set("entregaDicha", entrega);
  return { requestContext, agent: { resourceId, threadId: "hilo" } };
};
const pedirDicho = (cliente: string, textoCliente: string, items: Array<{ productoId: string; cantidad: number }>) => {
  const c = ctx(cliente, true);
  c.requestContext.set("textoCliente", textoCliente);
  return (crearPedido as any).execute({ items, tipoEntrega: "recojo" }, c);
};
const pedir = (cliente: string, entrega: boolean | undefined, items: Array<{ productoId: string; cantidad: number }>, tipoEntrega: "recojo" | "delivery" = "recojo", zona?: string) =>
  (crearPedido as any).execute({ items, tipoEntrega, zona }, ctx(cliente, entrega));
const stockDe = async (id: string) => (await db.select().from(schema.productos).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, id))))[0].stock;
const pedidosDe = (cliente: string) => db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.resourceId, cliente)));

let fallos = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "✅" : "❌"} ${msg}`); if (!cond) fallos++; };

const prod = (id: string, nombre: string, categoria: string, precio: number, atributos: Record<string, string> = {}): Producto => ({ id, nombre, categoria, marca: "X", descripcion: "", precio_bs: precio, stock: 5, precio_mayoreo_desde_unidades: 5, atributos });
const CAT: Producto[] = [
  prod("L1", "Lavadora Samsung 8kg", "línea blanca", 2850), prod("L2", "Lavadora LG 12kg Inverter", "línea blanca", 4390),
  prod("L3", "Lavadora Electrolux 6kg semiautomática", "línea blanca", 1190), prod("L4", "Lavadora Mabe 7kg", "línea blanca", 1790),
  prod("L5", "Lavadora LG 16kg", "línea blanca", 5690), prod("L6", "Lavasecadora Whirlpool 9kg", "línea blanca", 5290),
  prod("C1", "Licuadora Oster 600W", "cocina", 450), prod("C2", "Licuadora Philips 1000W", "cocina", 690),
  prod("T1", "Televisor LG 55\" Smart 4K", "tecnología", 4590, { pantalla: "55 pulgadas" }), prod("T2", "Televisor Hisense 75\" QLED", "tecnología", 9990, { pantalla: "75 pulgadas" }), prod("T3", "Televisor TCL 32\" HD", "tecnología", 1290, { pantalla: "32 pulgadas" }),
];

async function main() {
  // ---------- intención y entrega ----------
  ok(!entregaDicha(["quiero la oster"]), "entrega: «quiero la oster» NO dice cómo la recibirá");
  ok(entregaDicha(["quiero la oster", "la recojo en tienda"]), "entrega: «la recojo en tienda» sí");
  ok(entregaDicha(["delivery a Equipetrol"]) && entregaDicha(["ya mandame mi luadora"]), "entrega: delivery o «mándame» sí");
  ok(!entregaDicha(["enviame el catalogo"]) && !pideArmarPedido("enviame el catalogo"), "«envíame el catálogo» NO es delivery ni una orden de armar pedido");
  ok(pideArmarPedido("la recojo, armen el pedido") && pideArmarPedido("mandamela a equipetrol"), "«armen el pedido» y «mándamela a…» sí son órdenes");

  // ---------- el pedido no se crea sin entrega dicha ----------
  await sembrar(TENANT, "demo");
  const s0 = await stockDe("PL-001");
  const sinEntrega = await pedir("cli-a", false, [{ productoId: "PL-001", cantidad: 2 }]);
  ok(sinEntrega.ok === false && sinEntrega.falta_entrega === true, "crear_pedido: si el cliente no dijo recojo/delivery, no se crea y se le pide preguntar");
  ok((await pedidosDe("cli-a")).length === 0 && (await stockDe("PL-001")) === s0, "…y no se descontó stock");

  // ---------- un pedido sin pagar por cliente ----------
  const a = await pedir("cli-a", true, [{ productoId: "PL-001", cantidad: 2 }]);
  ok(a.ok && a.codigo && (await stockDe("PL-001")) === s0 - 2, `pedido ${a.codigo} creado: stock ${s0} → ${s0 - 2}`);
  ok(/Total: Bs/.test(a.mensaje_para_el_cliente) && /Para pagar|indicar[aá] c[oó]mo pagar/.test(a.mensaje_para_el_cliente) && new RegExp(a.codigo).test(a.mensaje_para_el_cliente), "el pedido trae el mensaje para el cliente escrito por el código (código, total y cómo pagar)");
  const repetido = await pedir("cli-a", true, [{ productoId: "PL-001", cantidad: 2 }]);
  ok(repetido.ok && repetido.ya_existia === true && repetido.codigo === a.codigo, "repetir el mismo pedido devuelve el MISMO (no crea otro)");
  ok((await pedidosDe("cli-a")).length === 1 && (await stockDe("PL-001")) === s0 - 2, "…sin descontar el stock dos veces");

  const b = await pedir("cli-a", true, [{ productoId: "PL-001", cantidad: 3 }]);
  const todos = await pedidosDe("cli-a");
  ok(b.ok && b.codigo !== a.codigo && b.reemplaza?.includes(a.codigo), `un pedido distinto REEMPLAZA al anterior (${a.codigo} → ${b.codigo})`);
  ok(todos.find((p) => p.codigo === a.codigo)?.estado === "cancelado" && todos.filter((p) => p.estado === "pendiente_pago").length === 1, "el anterior quedó cancelado y solo hay 1 pedido sin pagar");
  ok((await stockDe("PL-001")) === s0 - 3, `el stock volvió y se descontó lo nuevo (queda ${s0 - 3})`);

  // un pedido que ya tiene comprobante por validar NO se reemplaza
  await db.update(schema.pedidos).set({ estado: "por_validar" }).where(and(eq(schema.pedidos.tenantId, TENANT), eq(schema.pedidos.codigo, b.codigo)));
  const c = await pedir("cli-a", true, [{ productoId: "PL-001", cantidad: 1 }]);
  const estados = Object.fromEntries((await pedidosDe("cli-a")).map((p) => [p.codigo, p.estado]));
  ok(c.ok && estados[b.codigo] === "por_validar" && estados[c.codigo] === "pendiente_pago", "un pedido por validar o pagado NO se toca; el nuevo queda aparte");

  // otro cliente no afecta a este
  const d = await pedir("cli-b", true, [{ productoId: "PL-001", cantidad: 1 }]);
  ok(d.ok && (await pedidosDe("cli-a")).length === 3, "los pedidos de otro cliente no se reemplazan");

  // ---------- ids inventados ----------
  const malId = await pedir("cli-c", true, [{ productoId: "rotomartillo", cantidad: 1 }]);
  ok(malId.ok === false && /HE-001/.test(malId.errores.join(" ")), "id inventado → el error sugiere los ids reales parecidos (HE-001)");

  // ---------- marca distinta a la que dijo el cliente ----------
  const marcaMal = await pedirDicho("cli-e", "quiero la bisagra Hafele y la cerradura", [{ productoId: "HE-003", cantidad: 1 }]);
  ok(marcaMal.ok === false && /hafele/i.test(marcaMal.errores.join(" ")), "el cliente dijo «Hafele» y el modelo eligió un producto Black+Decker → no se crea el pedido");
  const marcaBien = await pedirDicho("cli-e", "quiero la bisagra Hafele", [{ productoId: "BI-001", cantidad: 1 }]);
  ok(marcaBien.ok === true, "si el producto es de la marca que nombró el cliente, el pedido se crea");
  const sinMarca = await pedirDicho("cli-f", "quiero el taladro", [{ productoId: "HE-003", cantidad: 1 }]);
  ok(sinMarca.ok === true, "si el cliente no nombró ninguna marca, no se exige ninguna");

  // ---------- el carrito armado por código manda sobre lo que arme el modelo ----------
  const conCarrito = (cliente: string, carrito: unknown, items: Array<{ productoId: string; cantidad: number }>) => {
    const c = ctx(cliente, true);
    c.requestContext.set("carrito", carrito);
    return (crearPedido as any).execute({ items, tipoEntrega: "recojo" }, c);
  };
  const delCarrito = await conCarrito("cli-g", { lineas: [{ productoId: "BI-001", nombre: "Bisagra", cantidad: 2 }], ambiguos: [] }, [{ productoId: "CE-001", cantidad: 5 }]);
  const itemsG = delCarrito.ok ? delCarrito.items : [];
  ok(delCarrito.ok && itemsG.length === 1 && itemsG[0].productoId === "BI-001" && itemsG[0].cantidad === 2, "carrito: el pedido sale con la lista del CARRITO (2 x BI-001), no con la que armó el modelo (5 x CE-001)");
  const ambiguoG = await conCarrito("cli-h", { lineas: [], ambiguos: [{ pedido: "la cerradura", opciones: [{ id: "CE-001", nombre: "Cerradura A" }, { id: "CE-002", nombre: "Cerradura B" }] }] }, [{ productoId: "CE-001", cantidad: 1 }]);
  ok(ambiguoG.ok === false && ambiguoG.falta_elegir === true && /Cerradura A/.test(ambiguoG.mensaje) && (await pedidosDe("cli-h")).length === 0, "carrito ambiguo: no se crea pedido y se le pregunta al cliente cuál prefiere");
  const vacioG = await conCarrito("cli-i", { lineas: [], ambiguos: [] }, [{ productoId: "BI-002", cantidad: 1 }]);
  ok(vacioG.ok === true && vacioG.items[0].productoId === "BI-002", "carrito vacío: se usa lo que pidió el modelo (comportamiento de siempre)");

  // ---------- negocio sin control de stock ----------
  await db.update(schema.productos).set({ stock: 100_000 }).where(and(eq(schema.productos.tenantId, TENANT), eq(schema.productos.id, "PL-001")));
  const e1 = await pedir("cli-d", true, [{ productoId: "PL-001", cantidad: 4 }]);
  ok(e1.ok && (await stockDe("PL-001")) === 100_000, "sin control de stock: vender NO baja la marca de 100000");
  await pedir("cli-d", true, [{ productoId: "PL-001", cantidad: 1 }]);
  ok((await stockDe("PL-001")) === 100_000, "…ni al reemplazar el pedido (no sube de 100000)");

  // ---------- búsqueda ----------
  const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id);
  const dos = ids(buscarProductosVarios(CAT, "osea , quier la licudaor ay la lavadora"));
  ok(dos.some((x) => x.startsWith("C")) && dos.some((x) => x.startsWith("L")), `«licudaor ay la lavadora» trae licuadora Y lavadora (${dos.join(",")})`);
  const dos2 = ids(buscarProductosVarios(CAT, "quiero la licuadora y la lavadora"));
  ok(dos2.some((x) => x.startsWith("C")) && dos2.some((x) => x.startsWith("L")), "«la licuadora y la lavadora» trae las dos");
  ok(ids(buscarProductosVarios(CAT, "lavadora electrolux")).join() === ids(buscarProductos(CAT, "lavadora electrolux")).join() && ids(buscarProductosVarios(CAT, "lavadora electrolux"))[0] === "L3", "un solo producto («lavadora electrolux») da la misma búsqueda de siempre, con la Electrolux primero");
  ok(buscarProductos(CAT, "licudaor")[0]?.id.startsWith("C"), "«licudaor» (letras cambiadas) encuentra la licuadora");
  ok(extraerPresupuesto("Tengo hasta 3000 Bs, ¿qué lavadora?") === 3000 && extraerPresupuesto("menos de Bs 1.500") === 1500, "presupuesto: «hasta 3000» y «menos de Bs 1.500»");
  ok(extraerPresupuesto("televisor de 55 pulgadas") === null && extraerPresupuesto("quiero 2 licuadoras") === null && extraerPresupuesto("lavadora de 12 kg") === null, "un número suelto NO es presupuesto");
  const bajoPresupuesto = buscarProductos(CAT, "Tengo hasta 3000 Bs, ¿qué lavadora me recomienda?");
  ok(bajoPresupuesto.length > 0 && bajoPresupuesto.every((p) => p.precio_bs <= 3000), `con «hasta 3000» solo propone lo que entra (${ids(bajoPresupuesto).join(",")})`);

  // «el más grande / más barato»: lo ordena el código
  ok(ids(buscarProductosVarios(CAT, "¿Cuál es el televisor más grande que tienen?"))[0] === "T2", "«el televisor más grande» → el de 75 pulgadas primero");
  ok(ids(buscarProductosVarios(CAT, "el televisor más barato"))[0] === "T3", "«el televisor más barato» → el de Bs 1290 primero");
  ok(ids(buscarProductosVarios(CAT, "la lavadora más barata"))[0] === "L3", "«la lavadora más barata» → solo entre lavadoras (L3)");
  ok(ids(buscarProductosVarios(CAT, "la lavadora más cara"))[0] === "L5", "«la lavadora más cara» → L5");
  ok(ids(buscarProductosVarios(CAT, "Quiero la lavadora Mabe de 7 kg con delivery a Plan 3000, armen el pedido"))[0] === "L4", "«Mabe de 7 kg … Plan 3000» no se desvía por «plan» ni «3000»");

  // ---------- pase a persona ----------
  const esc = (t: string) => detectarEscalamiento(t);
  ok(esc("Compré un microondas hace 3 meses y dejó de calentar, quiero que me lo cambien") === "reclamo", "«dejó de calentar» → reclamo");
  ok(esc("Necesito 12 ventiladores de pie para mi hotel") === "mayoreo", "12 ventiladores para un hotel → mayoreo");
  ok(esc("¿Tienen algún refrigerador de exhibición más barato?") === null, "«algún refrigerador más barato» es una búsqueda, no un descuento");
  ok(esc("¿Me lo dejan más barato si pago hoy?") === "descuento" && esc("igualen el precio de la otra tienda") === "descuento", "pedir rebaja o igualar precio → descuento");

  // ---------- B11 (H-06): modelo lento / caído → timeout y mensaje amable (sin mencionar Ollama) ----------
  const lento = await procesarMensaje(
    { tenantId: TENANT, resourceId: `${TENANT}:cli-timeout`, threadId: "t-timeout", texto: "busco una bisagra especial" },
    {
      ...lectoresReales(),
      timeoutMs: 120,
      llamarModelo: () => new Promise(() => {}),
    },
  );
  ok(lento.tipo === "codigo" && lento.origen === "error" && !/ollama|500|exception/i.test(lento.texto) && /demanda|repetir/i.test(lento.texto), `B11 timeout: responde mensaje amable sin infraestructura: «${lento.tipo === "codigo" ? lento.texto : ""}»`);

  let intentos = 0;
  const transitorio = await procesarMensaje(
    { tenantId: TENANT, resourceId: `${TENANT}:cli-retry`, threadId: "t-retry", texto: "busco una bisagra especial" },
    {
      ...lectoresReales(),
      timeoutMs: 500,
      llamarModelo: async () => {
        intentos++;
        if (intentos === 1) throw new Error("ECONNRESET");
        return { text: "Tenemos bisagras disponibles.", steps: [] } as any;
      },
    },
  );
  ok(transitorio.tipo === "agente" && intentos === 2 && transitorio.texto.includes("bisagras"), "B11 error transitorio: reintenta 1 vez automáticamente y responde");

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
