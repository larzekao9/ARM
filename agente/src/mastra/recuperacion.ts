import type { RequestContext } from "@mastra/core/request-context";
import { buscarProductos, buscarProductosVarios, categoriasDe, extraerPresupuesto, sinTildes, unidadDeVenta } from "@nova/comun/busqueda";
import { arm } from "../arm-cliente";
import { armarCarrito, describirCarrito } from "./carrito";
import type { Producto } from "@nova/contrato";
import { entregaDicha, esConfirmacionSimple, pideArmarPedido, pideCambiarEntrega } from "./intencion";
import { buscarZona } from "@nova/comun/zonas";
import { mastra } from "./index";

/**
 * Recuperación PREVIA del catálogo (estilo RAG, RF-02): antes de llamar al modelo, el código busca en el
 * catálogo lo que el cliente nombró y se lo entrega en las instrucciones de ESE turno (no se guarda en la memoria).
 * Así Nova tiene los datos reales aunque el modelo pequeño "se olvide" de llamar a ver_catalogo.
 * La herramienta sigue disponible para búsquedas nuevas en la conversación.
 */

const PIDE_CATEGORIAS = /\b(categorias?|catalogo|que (ofreces|ofrecen|vendes|venden|manejas|manejan|tienes|tienen|productos)|que (hay|mas hay)|que (puedo|se puede) (comprar|pedir)|tipos? de productos?)\b/;
const PARECE_CONSULTA =/\b(tienen|tiene|tendran|venden|vende|hay|cuesta|cuanto|cuanta|precio|valor|busco|necesito|quiero|ofrecen|manejan)\b/;


/** Avisos de la ficha que el modelo no debe pasar por alto: voltaje distinto de 220 V y notas del producto. */
const avisosDeFicha = (atributos: Record<string, string>): string => {
  const partes: string[] = [];
  const v = atributos?.voltaje;
  if (v && !/220/.test(v)) partes.push(`¡ATENCIÓN! Funciona con ${v}, NO con la red de 220 V de Bolivia: avíselo SIEMPRE al cliente.`);
  if (atributos?.nota) partes.push(`Nota de la ficha: ${atributos.nota}.`);
  if (atributos?.reposicion) partes.push(`Reposición (estimada, no es promesa): ${atributos.reposicion}.`);
  return partes.length ? ` ${partes.join(" ")}` : "";
};

/** Busca el producto activo más reciente recorriendo los mensajes desde el último hacia atrás. */
function buscarProductoEnHistorial(catalogo: Producto[], mensajes: string[], sinonimos: Record<string, string[]>): Producto | null {
  for (const texto of [...mensajes].reverse()) {
    const prods = buscarProductos(catalogo, texto, sinonimos);
    if (prods.length > 0) {
      const real = catalogo.find((c) => c.id === prods[0].id);
      if (real) return real;
    }
  }
  return null;
}

/** Texto con los resultados reales para este mensaje, o null si el mensaje no trata de productos. */
export async function contextoCatalogo(tenantId: string, texto: string, mensajesHistorial: string[] = []): Promise<string | null> {
  const [catalogo, negocio, tarifas] = await Promise.all([arm.buscarProductos({ tenantId: tenantId }), arm.obtenerNegocio({ tenantId: tenantId }), arm.obtenerTarifas({ tenantId: tenantId })]);
  // Catálogo vacío: se le dice al modelo ANTES de que responda, para que no invente productos ni categorías.
  if (catalogo.length === 0) {
    return "El negocio AÚN NO TIENE PRODUCTOS CARGADOS: no existe ningún producto ni categoría. No inventes ninguno (ni «herramientas», ni «accesorios», ni nada). Si el cliente pregunta por productos, dile con amabilidad que el catálogo se está preparando y que una persona del equipo le ayudará. Háblale SIEMPRE de USTED (nunca «tú», «contigo», «espera», «necesitas»).";
  }
  const sinonimos = negocio.sinonimos ?? {};
  // «Qué categorías tienen»: la palabra «productos» no es un producto. Si, quitando las palabras de la pregunta, no queda nada que nombre uno, se responde con las categorías.
  if (PIDE_CATEGORIAS.test(sinTildes(texto))) {
    const resto = sinTildes(texto).replace(PIDE_CATEGORIAS, " ").replace(/\b(hola|buenas?|buenos|dias|tardes|noches|quiero|quisiera|ver|saber|conocer|me|gustaria|por favor|que|de|los|las|sus|tienen|tienes|hay|productos?|lista|dame|dime|y|el|la)\b/g, " ").trim();
    if (!resto || buscarProductosVarios(catalogo, resto, sinonimos).length === 0) {
      const porCategoria = new Map<string, number>();
      for (const p of catalogo) porCategoria.set(p.categoria, (porCategoria.get(p.categoria) ?? 0) + 1);
      const lista = [...porCategoria.entries()].map(([c, n]) => `${c} (${n} producto${n === 1 ? "" : "s"})`).join(", ");
      return `El cliente pregunta qué vende el negocio o por sus categorías. Las categorías REALES del catálogo son: ${lista}. Menciónelas TODAS (solo estas, sin inventar otras) en una frase natural y pregúntele cuál le interesa o qué necesita. No dé precios ni productos sueltos todavía. Háblele SIEMPRE de USTED.`;
    }
  }
  let encontrados = buscarProductosVarios(catalogo, texto, sinonimos);

  // `mensajesHistorial` son SOLO lo que escribió el cliente: lo que dijo Nova antes no sirve para saber qué producto quiere
  // (Nova mencionaba «costo», «zona»... y eso se confundía con productos).
  const historialTexto = mensajesHistorial.join(" . ");
  const zonaEnTexto = buscarZona(tarifas.zonas, texto);
  const zonaEnHistorial = zonaEnTexto ?? (historialTexto ? buscarZona(tarifas.zonas, historialTexto) : undefined);

  // Si en el mensaje actual no nombró el producto («recojo, armen el pedido», «sí», «equipetrol»), se rescata de lo que el cliente
  // pidió antes en la conversación (puede ser más de un producto).
  let delHistorial = false;
  if (encontrados.length === 0 && mensajesHistorial.length > 0) {
    encontrados = buscarProductosVarios(catalogo, historialTexto, sinonimos);
    delHistorial = encontrados.length > 0;
  }

  if (encontrados.length > 0) {
    const disponibles = encontrados.filter((p) => p.disponible);
    // Si el cliente pregunta por una cantidad concreta ("¿si quiero 3 aires?") que supera el stock real, avisar explícitamente al modelo.
    const mCant = !delHistorial
      ? sinTildes(texto).match(/\b(?:quiero|necesito|comprar|llevar|pedir|son|hay|tiene[ns]?|si quiero|para)\s+(\d{1,3})\s+(?!btu\b|v\b|w\b|kg\b|cm\b|mm\b|l\b|litros?\b|pulgadas?\b|bs\b|meses?\b|dias?\b|anos?\b|horas?\b)[a-z]{3,}/)
      : null;
    const cantPedida = mCant ? Number(mCant[1]) : null;
    const tope = !delHistorial ? extraerPresupuesto(texto) : null;
    const todosSuperanTope = tope !== null && encontrados.every((p) => p.precio_bs > tope);
    const notaPresupuesto =
      tope !== null
        ? todosSuperanTope
          ? `PRESUPUESTO: el cliente indicó un tope de Bs ${tope}, pero NINGÚN producto encontrado cuesta Bs ${tope} o menos. Dígalo con claridad y muestre estas opciones más cercanas en precio, sin inventar productos ni precios.`
          : `PRESUPUESTO: el cliente indicó un máximo de Bs ${tope}. Muestre ÚNICAMENTE estos productos que SÍ entran en su presupuesto (con nombre completo, marca, precio y stock). No invente ni ofrezca equipos fuera de Bs ${tope}.`
        : "";

    // B12 (H-19): solo si el cliente preguntó por 110 V o el primer resultado es 110 V, incluir hasta 2 equivalentes reales de 220 V.
    const pide110v = /\b110\s*v?\b/i.test(texto) || !!(encontrados[0]?.atributos?.voltaje && !/220/.test(encontrados[0].atributos.voltaje));
    let bloque220v = "";
    if (pide110v) {
      const idsYa = new Set(encontrados.map((p) => p.id));
      const cats110 = new Set(encontrados.filter((p) => p.atributos?.voltaje && !/220/.test(p.atributos.voltaje)).map((p) => p.categoria));
      const eq220 = catalogo
        .filter((p) => p.stock > 0 && !idsYa.has(p.id) && cats110.has(p.categoria) && /220/.test(p.atributos?.voltaje ?? ""))
        .sort((a, b) => a.precio_bs - b.precio_bs)
        .slice(0, 2);
      if (eq220.length > 0) {
        bloque220v =
          "\nAlternativas REALES compatibles con 220 V (sugiéralas al avisar sobre el equipo de 110 V):\n" +
          eq220.map((p) => `* (id ${p.id}) ${p.nombre}, marca ${p.marca}: Bs ${p.precio_bs}; hay ${p.stock} en stock. Voltaje: ${p.atributos.voltaje}.`).join("\n");
      }
    }

    // Si el cliente YA pidió armar el pedido (y dijo recojo/delivery), la acción correcta es crear_pedido, no volver a listar.
    const cierra = pideArmarPedido(texto) || pideCambiarEntrega(texto) || (esConfirmacionSimple(texto) && (!!zonaEnHistorial || entregaDicha(mensajesHistorial)));
    const instruccion = cierra
      ? "EL CLIENTE YA PIDIÓ ARMAR EL PEDIDO y dijo cómo lo recibirá. NO vuelvas a listar opciones ni preguntes si desea comprar: llama AHORA a crear_pedido con los productos que pidió (los de la lista de arriba que nombró; si cambió de opinión o quitó alguno, respeta lo último que dijo) y las cantidades que dijo (1 si no dijo), productoId = el id de arriba; tipoEntrega recojo o delivery" +
        "" +
        "; y comunica lo que devuelva. Nunca pidas una zona (el delivery se cotiza después del pago). Solo si hay dos productos posibles, pregunta únicamente eso. El id es SOLO para la herramienta: nunca lo muestres al cliente. Háblale de USTED."
      : null;
    return [
      delHistorial ? "Productos REALES del catálogo que el cliente nombró antes en esta conversación:" : "Productos REALES del catálogo que coinciden con el mensaje del cliente:",
      ...encontrados.map(
        (p) =>
          `* (id ${p.id}) ${p.nombre}, marca ${p.marca}: Bs ${p.precio_bs} por ${p.se_vende_por}; ` +
          (p.disponible ? (p.controla_stock ? `hay ${p.stock} en stock` : "disponible (no se informa la cantidad)") : "AGOTADO, no se puede vender") +
          (cantPedida && p.disponible && p.controla_stock && cantPedida > p.stock
            ? ` [¡ATENCIÓN STOCK INSUFICIENTE! El cliente preguntó por ${cantPedida}, pero SOLO hay ${p.stock} en stock: diga claramente que solo hay ${p.stock} y NO alcanza para ${cantPedida}]`
            : "") +
          `; mayoreo desde ${p.mayoreo_desde_unidades} unidades. ${p.descripcion}` +
          (Object.keys(p.atributos).length ? ` Atributos: ${Object.entries(p.atributos).map(([k, v]) => `${k}: ${v}`).join(", ")}.` : "") +
          avisosDeFicha(p.atributos),
      ),
      bloque220v,
      notaPresupuesto,
      "",
      instruccion ??
        "CÓMO RESPONDER: háblale de USTED (nunca \"tienes\", \"aquí tienes\", \"te\"); muestra YA estos productos al cliente (los disponibles primero, máximo 3) con nombre, marca, precio por su unidad y stock, en frases naturales y en un solo mensaje. No preguntes si quiere ver opciones: dáselas. El id es SOLO para usarlo en crear_pedido (productoId): nunca lo muestres al cliente ni inventes otros ids. " +
        (disponibles.length < encontrados.length ? "Si alguno está AGOTADO, dilo en una línea aparte y no lo ofrezcas como opción (no inventes códigos ni frases como 'no se puede vender individualmente'). " : "") +
        "Solo pregunte si será recojo en tienda o delivery cuando el cliente muestre intención de comprar (no en simples consultas de precio). No uses números ni datos que no estén arriba.",
    ].filter((x) => x !== "").join("\n");
  }

  // Pregunta general («qué ofreces», «dame una lista de categorías», «qué venden»): se le dan las categorías REALES con su
  // cantidad de productos, para que no diga que no tiene acceso a ellas ni invente otras.
  if (PIDE_CATEGORIAS.test(sinTildes(texto))) {
    const porCategoria = new Map<string, number>();
    for (const p of catalogo) porCategoria.set(p.categoria, (porCategoria.get(p.categoria) ?? 0) + 1);
    const lista = [...porCategoria.entries()].map(([c, n]) => `${c} (${n} producto${n === 1 ? "" : "s"})`).join(", ");
    return `El cliente pregunta qué vende el negocio o por sus categorías. Las categorías REALES del catálogo son: ${lista}. Menciónelas TODAS (solo estas, sin inventar otras) en una frase natural y pregúntele cuál le interesa o qué necesita. No dé precios ni productos sueltos todavía. Háblele SIEMPRE de USTED.`;
  }

  // Preguntó por algo y no hubo coincidencia: NO se afirma que no existe (puede ser otra forma de nombrarlo).
  // Se le pide al modelo que busque con otras palabras antes de decir que no lo tenemos.
  if (PARECE_CONSULTA.test(sinTildes(texto))) {
    return `El sistema no encontró coincidencias con las palabras exactas del cliente. Antes de decir que no lo tenemos, llama a ver_catalogo con otras palabras (el nombre del producto o el trabajo que quiere hacer). Si ver_catalogo tampoco encuentra nada, di con claridad que no lo tenemos, NO inventes nombre, precio ni stock, y ofrece categorías reales: ${categoriasDe(catalogo).join(", ")}.`;
  }
  return null;
}

/** Últimos mensajes de la conversación: todos (para ubicar el producto del que se habla) y solo los del CLIENTE (para saber qué dijo él). */
async function obtenerMensajesRecientes(threadId?: string, resourceId?: string): Promise<{ todos: string[]; cliente: string[]; clienteConFecha: Array<{ texto: string; fecha: Date | null }> }> {
  const vacio = { todos: [] as string[], cliente: [] as string[], clienteConFecha: [] as Array<{ texto: string; fecha: Date | null }> };
  if (!threadId || !resourceId) return vacio;
  try {
    const memory = await mastra.getAgent("nova").getMemory();
    if (!memory) return vacio;
    const res = await memory.recall({ threadId, resourceId });
    const messages = res?.messages ?? [];
    const textoDe = (m: any): string => {
      if (typeof m.content === "string") return m.content;
      if (Array.isArray(m.content)) return m.content.map((c: any) => c.text || "").join(" ");
      if (Array.isArray(m.content?.parts)) return m.content.parts.map((c: any) => c.text || "").join(" ");
      return "";
    };
    const recientes = messages.slice(-10);
    return {
      todos: recientes.slice(-6).map(textoDe).filter(Boolean),
      cliente: recientes.filter((m: any) => m.role === "user").map(textoDe).filter(Boolean),
      // Todo lo que el cliente escribió en esta conversación (para armar su carrito), con la hora de cada mensaje.
      clienteConFecha: messages
        .filter((m: any) => m.role === "user")
        .slice(-30)
        .map((m: any) => ({ texto: textoDe(m), fecha: m.createdAt ? new Date(m.createdAt) : null }))
        .filter((m: { texto: string }) => !!m.texto),
    };
  } catch {
    return vacio;
  }
}

/**
 * Deja el contexto del turno en el RequestContext: catálogo, políticas y estado del pedido del cliente, buscados por CÓDIGO antes
 * del modelo. Devuelve true si se agregó algo. `politicasPermitidas` es el texto del que la guardia deja sacar cifras de política;
 * `pedidoPagadoVerificado` le dice a la guardia que decir «pago confirmado» es cierto (lo confirmó una persona).
 * `resourceId` (el cliente) es opcional: sin él no se consulta el estado de pedidos.
 */
export async function prepararContexto(
  requestContext: RequestContext,
  tenantId: string,
  texto: string,
  resourceId?: string,
  threadId?: string,
  /** Lo que el CLIENTE escribió (o dijo en un audio), sin el texto de PDFs ni imágenes: solo eso puede armar su carrito. */
  textoDelCliente?: string,
): Promise<boolean> {
  const recientes = await obtenerMensajesRecientes(threadId, resourceId);
  requestContext.set("huboTurnosPrevios", recientes.todos.length > 0);
  // ¿El cliente ya dijo recojo o delivery? crear_pedido lo exige: Nova pregunta, nunca supone.
  requestContext.set("entregaDicha", entregaDicha([...recientes.cliente, texto]));
  requestContext.set("textoCliente", [...recientes.cliente.slice(-3), texto].join(" . "));
  const [catalogo, politicas, estado] = await Promise.all([
    contextoCatalogo(tenantId, texto, recientes.cliente.slice(-4)),
    arm.contextoPoliticas({ tenantId }, { texto }),
    resourceId ? arm.contextoEstadoPedido({ tenantId }, { resourceId, texto }) : Promise.resolve(null),
  ]);
  // CARRITO por código: lo que el cliente pidió (agregar, cambiar cantidad, quitar), leído de lo que ÉL escribió. Un pedido ya en revisión o pagado cierra el carrito.
  let carritoTexto: string | null = null;
  if (resourceId && textoDelCliente !== undefined) {
    try {
      const [productos, negocio, cerrado] = await Promise.all([
        arm.buscarProductos({ tenantId: tenantId }),
        arm.obtenerNegocio({ tenantId: tenantId }),
        arm.ultimoPedidoEnRevision({ tenantId }, { resourceId }),
      ]);
      const corte = cerrado?.creado ? new Date(cerrado.creado) : null;
      const mensajes = recientes.clienteConFecha.filter((m) => !corte || !m.fecha || m.fecha > corte).map((m) => m.texto);
      const carrito = armarCarrito(productos, [...mensajes, textoDelCliente], negocio.sinonimos ?? {});
      requestContext.set("carrito", carrito);
      carritoTexto = describirCarrito(carrito);
    } catch {
      /* el carrito nunca bloquea la conversación */
    }
  }
  if (catalogo || carritoTexto) requestContext.set("contextoCatalogo", [catalogo, carritoTexto].filter(Boolean).join("\n\n"));
  // Instalación de un aire: el kit de instalación sí se vende (con su precio de catálogo); la INSTALACIÓN la cotiza una persona.
  if (/\binstal\w*/i.test(sinTildes(texto)) && /\b(aire|split|acondicionado|btu)\b/.test(sinTildes(texto))) {
    const kits = (await arm.buscarProductos({ tenantId }, { texto: "kit de instalación split" })).filter((p) => /kit de instalaci/i.test(sinTildes(p.nombre)) && p.stock > 0).slice(0, 2);
    if (kits.length) {
      const bloque = ["Para instalar un aire el cliente necesita un KIT DE INSTALACIÓN (oféceselo, con estos datos reales):", ...kits.map((k) => `* (id ${k.id}) ${k.nombre}: Bs ${k.precio_bs}. ${k.descripcion}`), "El precio de la INSTALACIÓN en sí NO existe: la cotiza una persona del equipo después de una visita. No des ningún precio de instalación."].join("\n");
      requestContext.set("contextoCatalogo", [String(requestContext.get("contextoCatalogo") ?? ""), bloque].filter(Boolean).join("\n\n"));
    }
  }
  if (catalogo) {
    // Productos de la lista con un voltaje distinto de 220 V: la guardia exige que la respuesta lo diga.
    const alertas = [...catalogo.matchAll(/marca ([^:,]+): .*?voltaje: ([^,.]*(?:110)[^,.]*)/g)].map((m) => ({ marca: m[1].trim(), voltaje: m[2].trim() }));
    if (alertas.length) requestContext.set("alertasVoltaje", alertas);
    // Stock insuficiente explícito en el primer producto: la guardia exige comunicar la cantidad real disponible.
    const mStock = catalogo.match(/\* \(id [^)]+\) ([^,]+),.*?El cliente preguntó por (\d+), pero SOLO hay (\d+) en stock/);
    if (mStock) requestContext.set("alertaStock", { nombre: mStock[1].trim(), pedida: Number(mStock[2]), disponible: Number(mStock[3]) });
  }
  if (politicas) {
    requestContext.set("contextoPoliticas", politicas.contexto);
    requestContext.set("politicasPermitidas", politicas.textoPermitido);
  }
  // Si el cliente ya tiene un pedido sin pagar, el modelo lo sabe: agregar o quitar algo = UN pedido nuevo con todo (reemplaza al anterior).
  const abiertos = resourceId ? await arm.pedidosSinPagar({ tenantId }, { resourceId }) : [];
  const notaAbierto = abiertos.length
    ? "PEDIDO SIN PAGAR de este cliente (datos del sistema):\n" +
      abiertos.map((p) => `* ${p.codigo} (${p.tipoEntrega}${p.zona ? ` a ${p.zona}` : ""}): ${p.items.map((i) => `${i.cantidad} x ${i.nombre} [id ${i.productoId}]`).join("; ")}; total Bs ${p.total_bs}`).join("\n") +
      "\nSi el cliente quiere AGREGAR, QUITAR o CAMBIAR algo, llame a crear_pedido UNA sola vez con la lista COMPLETA (lo que ya tenía + lo nuevo): el pedido nuevo reemplaza al anterior, y avíseselo. No cree un pedido aparte solo con lo nuevo. Si solo conversa o pide información (catálogo, precios), NO cree ningún pedido."
    : null;
  if (estado || notaAbierto) {
    requestContext.set("contextoPedido", [estado?.contexto, notaAbierto].filter(Boolean).join("\n\n"));
    if (estado) requestContext.set("pedidoPagadoVerificado", estado.hayPagadoVerificado);
  }
  return catalogo !== null || politicas !== null || estado !== null || notaAbierto !== null || carritoTexto !== null;
}
