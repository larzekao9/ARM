// Prueba (sin modelo) del FLUJO DE PEDIDO y de la búsqueda tras los fallos vistos en el chat real. Uso: npm run prueba:flujo
// Cubre: entrega explícita antes de crear el pedido, un solo pedido sin pagar por cliente (repetir = mismo pedido; cambiar = reemplazo con stock devuelto),
// ids inventados con sugerencias reales, negocio sin control de stock, búsqueda de varios productos, errores de tipeo y presupuesto.
import "./_arm-local";
import { RequestContext } from "@mastra/core/request-context";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { buscarProductos, buscarProductosVarios, extraerPresupuesto } from "@nova/comun/busqueda";
import type { Producto } from "../arm/src/models/datos";
import { detectarEscalamiento } from "../agente/src/mastra/entrada";
import { entregaDicha, pideArmarPedido } from "../agente/src/mastra/intencion";
import { crearPedido } from "../agente/src/mastra/tools/crear-pedido";
import { procesarMensaje, lectoresReales } from "../agente/src/mastra/pipeline";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import { listarDevoluciones } from "../arm/src/models/postventa";
import { escalamientoAbierto, leerTareasHumanas } from "../arm/src/models/datos";
import { cotizarPorCodigo } from "../agente/src/mastra/cotizacion";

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
const escalamientoAbiertoDe = (cliente: string) => escalamientoAbierto(TENANT, cliente);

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

  // ---------- Punto 1: devolución estructurada en Nova (pregunta faltantes, llama a solicitarDevolucion y avisa revisión humana) ----------
  const cliDev = `${TENANT}:cli-dev-nova`;
  const pedParaDev = await pedir(cliDev, true, [{ productoId: "HE-003", cantidad: 1 }, { productoId: "BI-001", cantidad: 2 }]);
  const compParaDev = await registrarComprobante(TENANT, {
    resourceId: cliDev,
    imagenRef: "comprobantes/test/flujo-dev.png",
    imagenMime: "image/png",
    extraido: { montoBs: pedParaDev.total_bs, nroOperacion: "OP-FLUJO-DEV-1", destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) },
  });
  if (compParaDev.ok) await aprobarComprobante(TENANT, compParaDev.comprobanteId, "dueno@tienda.test");

  // Turno 1: pide devolver sin decir qué producto ni motivo → Nova pregunta
  const dT1 = await procesarMensaje({ tenantId: TENANT, resourceId: cliDev, threadId: "t-dev-1", texto: `Quiero devolver algo de mi pedido ${pedParaDev.codigo}` });
  ok(dT1.tipo === "codigo" && /producto|cantidad/i.test(dT1.texto) && (await listarDevoluciones(TENANT, pedParaDev.codigo)).length === 0, "devolución T1: pregunta producto/cantidad antes de registrar");

  // Turno 2: dice producto con cantidad > 1 sin decir cuántas ni motivo → Nova pregunta cantidad
  const dT2 = await procesarMensaje({ tenantId: TENANT, resourceId: cliDev, threadId: "t-dev-1", texto: "Las bisagras" });
  ok(dT2.tipo === "codigo" && /cu[aá]ntas unidades/i.test(dT2.texto), "devolución T2: pregunta cuántas unidades desea devolver");

  // Turno 3: dice cantidad sin motivo → Nova pregunta motivo
  const dT3 = await procesarMensaje({ tenantId: TENANT, resourceId: cliDev, threadId: "t-dev-1", texto: "1 unidad" });
  ok(dT3.tipo === "codigo" && /motivo/i.test(dT3.texto), "devolución T3: pregunta el motivo de la devolución");

  // Turno 4: da el motivo (incluso con palabras como 'llegó rota' que antes se iban a reclamo genérico) → crea solicitud en el ARM
  const dT4 = await procesarMensaje({ tenantId: TENANT, resourceId: cliDev, threadId: "t-dev-1", texto: "Llegó doblada en la bolsa" });
  const devsCreadas = await listarDevoluciones(TENANT, pedParaDev.codigo);
  const tareasDev = (await leerTareasHumanas(TENANT, true)).filter((t) => t.pedidoCodigo === pedParaDev.codigo && t.motivo === "devolucion");
  ok(
    dT4.tipo === "codigo" &&
      /revisar[aá] su solicitud/i.test(dT4.texto) &&
      !/aprobad|reembolsado/i.test(dT4.texto) &&
      devsCreadas.length === 1 &&
      tareasDev.length === 1 &&
      tareasDev[0].silenciaAgente === false,
    "devolución T4: crea solicitud estructurada y tarea 'devolucion', avisa revisión humana y nunca promete aprobación ni reembolso",
  );

  // Intento sobre pedido ajeno desde Nova → rechazado sin filtrar datos
  const dAjeno = await procesarMensaje({ tenantId: TENANT, resourceId: `${TENANT}:cli-ajeno`, threadId: "t-dev-ajeno", texto: `Quiero devolver todo el pedido ${pedParaDev.codigo} porque me equivoqué` });
  ok(
    dAjeno.tipo === "codigo" && /no encuentro el pedido/i.test(dAjeno.texto) && !/bisagra|taladro/i.test(dAjeno.texto),
    "devolución ajena en Nova: rechaza sin filtrar productos ni datos del pedido",
  );

  // Reclamo sin pedido sigue escalando a persona como antes
  const cliReclamo = `${TENANT}:cli-reclamo-puro`;
  const dReclamo = await procesarMensaje({ tenantId: TENANT, resourceId: cliReclamo, threadId: "t-rec", texto: "Compré una amoladora el mes pasado y dejó de funcionar, quiero que me la cambien" });
  ok(dReclamo.tipo === "codigo" && dReclamo.origen === "escalado", "reclamo sin pedido sigue escalando a humano");

  // ---------- Punto 2: cancelar un pedido desde Nova (confirma antes y comunica el resultado real del ARM) ----------
  const cliCan = `${TENANT}:cli-cancel-nova`;
  const stockCan0 = await stockDe("PL-003");
  const pedCan = await pedir(cliCan, true, [{ productoId: "PL-003", cantidad: 2 }]);
  const cT1 = await procesarMensaje({ tenantId: TENANT, resourceId: cliCan, threadId: "t-can", texto: "ya no lo quiero, cancela mi pedido" });
  const sigueAbierto = (await pedidosDe(cliCan)).find((x) => x.codigo === pedCan.codigo)?.estado === "pendiente_pago";
  ok(cT1.tipo === "codigo" && /confirma/i.test(cT1.texto) && new RegExp(pedCan.codigo).test(cT1.texto) && sigueAbierto, "cancelar T1: pide CONFIRMAR antes de cancelar (el pedido sigue abierto)");
  const cT2 = await procesarMensaje({ tenantId: TENANT, resourceId: cliCan, threadId: "t-can", texto: "no" });
  ok(cT2.tipo === "codigo" && /no cancel/i.test(cT2.texto) && (await pedidosDe(cliCan)).find((x) => x.codigo === pedCan.codigo)?.estado === "pendiente_pago", "cancelar T2: «no» → no se cancela nada");
  await procesarMensaje({ tenantId: TENANT, resourceId: cliCan, threadId: "t-can", texto: `Cancela mi pedido ${pedCan.codigo}` });
  const cT4 = await procesarMensaje({ tenantId: TENANT, resourceId: cliCan, threadId: "t-can", texto: "sí" });
  ok(
    cT4.tipo === "codigo" && /cancelado/i.test(cT4.texto) && (await pedidosDe(cliCan)).find((x) => x.codigo === pedCan.codigo)?.estado === "cancelado" && (await stockDe("PL-003")) === stockCan0,
    "cancelar T4: tras el «sí» el ARM cancela y Nova lo comunica; el stock vuelve",
  );

  // Pedido PAGADO: Nova no cancela; el ARM lo rechaza y se deriva a una persona (tarea humana)
  const cliCanPag = `${TENANT}:cli-cancel-pagado`;
  const pedCanPag = await pedir(cliCanPag, true, [{ productoId: "PL-003", cantidad: 1 }]);
  const compCanPag = await registrarComprobante(TENANT, { resourceId: cliCanPag, imagenRef: "comprobantes/test/flujo-can.png", imagenMime: "image/png", extraido: { montoBs: pedCanPag.total_bs, nroOperacion: "OP-FLUJO-CAN-1", destinatario: "Ferretería El Maestro", fechaOperacion: new Date().toISOString().slice(0, 10) } });
  if (compCanPag.ok) await aprobarComprobante(TENANT, compCanPag.comprobanteId, "dueno@tienda.test");
  const cPag = await procesarMensaje({ tenantId: TENANT, resourceId: cliCanPag, threadId: "t-can-pag", texto: `Quiero cancelar mi pedido ${pedCanPag.codigo}` });
  ok(
    cPag.tipo === "codigo" && /ya est[aá] pagado/i.test(cPag.texto) && /persona/i.test(cPag.texto) &&
      (await pedidosDe(cliCanPag)).find((x) => x.codigo === pedCanPag.codigo)?.estado === "pagado" &&
      !!(await escalamientoAbiertoDe(cliCanPag)),
    "cancelar pagado: Nova NO cancela, avisa que una persona lo revisará y queda una tarea humana",
  );

  // Pedido ajeno: sin datos
  const cAjeno = await procesarMensaje({ tenantId: TENANT, resourceId: `${TENANT}:cli-cancel-intruso`, threadId: "t-can-ajeno", texto: `Cancela mi pedido ${pedCan.codigo}` });
  ok(cAjeno.tipo === "codigo" && /no encuentro el pedido/i.test(cAjeno.texto) && !/PL-003|Total|Bs/.test(cAjeno.texto), "cancelar pedido ajeno: «no lo encuentro a su nombre», sin datos");

  // «Cancela la sandwichera» (quitar algo del carrito) NO es cancelar un pedido
  const cCarrito = await procesarMensaje({ tenantId: TENANT, resourceId: `${TENANT}:cli-cancel-carrito`, threadId: "t-can-carrito", texto: "mejor cancela la tostadora, solo la licuadora" }, { ...lectoresReales(), llamarModelo: async () => ({ text: "ok", steps: [] }) as any });
  ok(cCarrito.tipo === "agente", "«cancela la tostadora» (carrito) NO se toma como cancelar un pedido");

  // ---------- Punto 3: cotizaciones por código con arm.cotizarCarrito (sin modelo) ----------
  const cotA = await cotizarPorCodigo({ tenantId: TENANT, texto: "¿Cuánto me saldría el rotomartillo SDS Plus con delivery a zona norte?" });
  ok(!!cotA && /1450/.test(cotA.texto) && /persona/i.test(cotA.texto) && !/Total: Bs/.test(cotA.texto) && cotA.montos.join() === "1450", `cotización con delivery: da solo el subtotal 1450 y avisa que el envío lo cotiza una persona («${cotA?.texto.slice(0, 90)}»)`);
  const cotR = await cotizarPorCodigo({ tenantId: TENANT, texto: "¿Cuánto saldría el rotomartillo SDS Plus si lo recojo en tienda?" });
  ok(!!cotR && /Total: Bs 1450/.test(cotR.texto), "cotización con recojo: total = subtotal");
  const cotSinZona = await cotizarPorCodigo({ tenantId: TENANT, texto: "¿Cuánto me saldría el rotomartillo SDS Plus con delivery?" });
  ok(!!cotSinZona && cotSinZona.montos.join() === "1450", "delivery sin zona: se responde igual (subtotal; el envío se cotiza después del pago)");
  const cotNoEsPregunta = await cotizarPorCodigo({ tenantId: TENANT, texto: "Quiero el rotomartillo SDS Plus con delivery a zona norte, armen el pedido" });
  ok(cotNoEsPregunta === null, "una orden de armar pedido NO es una cotización");
  // Envío por cotizar: nunca se inventa el costo ni el total
  await db.delete(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, TENANT));
  const cotExt = await cotizarPorCodigo({ tenantId: TENANT, texto: "¿Cuánto me saldría el rotomartillo SDS Plus con delivery a mi casa?" });
  ok(!!cotExt && /persona/i.test(cotExt.texto) && /1450/.test(cotExt.texto) && !/Total: Bs/.test(cotExt.texto) && cotExt.montos.join() === "1450", "envío por cotizar: da el subtotal, avisa que una persona cotizará y NO inventa envío ni total");
  const resExt = await procesarMensaje({ tenantId: TENANT, resourceId: `${TENANT}:cli-cot-ext`, threadId: "t-cot-ext", texto: "¿Cuánto me saldría el rotomartillo SDS Plus con delivery a mi casa?" });
  ok(resExt.tipo === "codigo" && /persona/i.test(resExt.texto), "pipeline: la cotización con envío por cotizar la responde el código (sin modelo)");

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
    process.exit(process.exitCode ?? 0);
  });
