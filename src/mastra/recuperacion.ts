import type { RequestContext } from "@mastra/core/request-context";
import { buscarProductos, buscarProductosVarios, categoriasDe, sinTildes, unidadDeVenta } from "./busqueda";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db";
import { armarCarrito, describirCarrito } from "./carrito";
import { leerCatalogo, leerTarifas, pedidosSinPagarDe, type Producto } from "./datos";
import { cargarNegocio } from "./negocio";
import { entregaDicha, esConfirmacionSimple, pideArmarPedido } from "./intencion";
import { contextoPoliticas } from "./conocimiento";
import { contextoEstadoPedido } from "./estado-pedido";
import { buscarZona } from "./tools/calcular-envio";
import { mastra } from "./index";

/**
 * Recuperación PREVIA del catálogo (estilo RAG, RF-02): antes de llamar al modelo, el código busca en el
 * catálogo lo que el cliente nombró y se lo entrega en las instrucciones de ESE turno (no se guarda en la memoria).
 * Así Nova tiene los datos reales aunque el modelo pequeño "se olvide" de llamar a ver_catalogo.
 * La herramienta sigue disponible para búsquedas nuevas en la conversación.
 */

const PARECE_CONSULTA = /\b(tienen|tiene|tendran|venden|vende|hay|cuesta|cuanto|cuanta|precio|valor|busco|necesito|quiero|ofrecen|manejan)\b/;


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
  const [catalogo, negocio, tarifas] = await Promise.all([leerCatalogo(tenantId), cargarNegocio(tenantId), leerTarifas(tenantId)]);
  // Catálogo vacío: se le dice al modelo ANTES de que responda, para que no invente productos ni categorías.
  if (catalogo.length === 0) {
    return "El negocio AÚN NO TIENE PRODUCTOS CARGADOS: no existe ningún producto ni categoría. No inventes ninguno (ni «herramientas», ni «accesorios», ni nada). Si el cliente pregunta por productos, dile con amabilidad que el catálogo se está preparando y que una persona del equipo le ayudará. Háblale SIEMPRE de USTED (nunca «tú», «contigo», «espera», «necesitas»).";
  }
  const sinonimos = negocio.sinonimos ?? {};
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
    // Si el cliente YA pidió armar el pedido (y dijo recojo/delivery), la acción correcta es crear_pedido, no volver a listar.
    const cierra = pideArmarPedido(texto) || (esConfirmacionSimple(texto) && (!!zonaEnHistorial || entregaDicha(mensajesHistorial)));
    const instruccion = cierra
      ? "EL CLIENTE YA PIDIÓ ARMAR EL PEDIDO y dijo cómo lo recibirá. NO vuelvas a listar opciones ni preguntes si desea comprar: llama AHORA a crear_pedido con los productos que pidió (los de la lista de arriba que nombró; si cambió de opinión o quitó alguno, respeta lo último que dijo) y las cantidades que dijo (1 si no dijo), productoId = el id de arriba; tipoEntrega recojo o delivery" +
        (zonaEnHistorial ? ` (zona dicha por el cliente: ${zonaEnHistorial.nombre}, costo Bs ${zonaEnHistorial.costo_bs})` : "") +
        "; y comunica lo que devuelva. Solo si falta la zona de un delivery o hay dos productos posibles, pregunta únicamente eso. El id es SOLO para la herramienta: nunca lo muestres al cliente. Háblale de USTED."
      : null;
    return [
      delHistorial ? "Productos REALES del catálogo que el cliente nombró antes en esta conversación:" : "Productos REALES del catálogo que coinciden con el mensaje del cliente:",
      ...encontrados.map(
        (p) =>
          `* (id ${p.id}) ${p.nombre}, marca ${p.marca}: Bs ${p.precio_bs} por ${p.se_vende_por}; ` +
          (p.disponible ? (p.controla_stock ? `hay ${p.stock} en stock` : "disponible (no se informa la cantidad)") : "AGOTADO, no se puede vender") +
          `; mayoreo desde ${p.mayoreo_desde_unidades} unidades. ${p.descripcion}` +
          (Object.keys(p.atributos).length ? ` Atributos: ${Object.entries(p.atributos).map(([k, v]) => `${k}: ${v}`).join(", ")}.` : "") +
          avisosDeFicha(p.atributos),
      ),
      "",
      instruccion ??
        "CÓMO RESPONDER: háblale de USTED (nunca \"tienes\", \"aquí tienes\", \"te\"); muestra YA estos productos al cliente (los disponibles primero, máximo 3) con nombre, marca, precio por su unidad y stock, en frases naturales y en un solo mensaje. No preguntes si quiere ver opciones: dáselas. El id es SOLO para usarlo en crear_pedido (productoId): nunca lo muestres al cliente ni inventes otros ids. " +
        (disponibles.length < encontrados.length ? "Si alguno está AGOTADO, dilo en una línea aparte y no lo ofrezcas como opción. " : "") +
        "Si el cliente dice que quiere comprar algo pero aún no dijo si será recojo en tienda o delivery, pregúnteselo en una frase (y la zona si es delivery) antes de armar nada. No uses números ni datos que no estén arriba.",
    ].join("\n");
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
  // ¿El cliente ya dijo recojo o delivery? crear_pedido lo exige: Nova pregunta, nunca supone.
  requestContext.set("entregaDicha", entregaDicha([...recientes.cliente, texto]));
  requestContext.set("textoCliente", [...recientes.cliente.slice(-3), texto].join(" . "));
  const [catalogo, politicas, estado] = await Promise.all([
    contextoCatalogo(tenantId, texto, recientes.cliente.slice(-4)),
    contextoPoliticas(tenantId, texto),
    resourceId ? contextoEstadoPedido(tenantId, resourceId, texto) : Promise.resolve(null),
  ]);
  // CARRITO por código: lo que el cliente pidió (agregar, cambiar cantidad, quitar), leído de lo que ÉL escribió. Un pedido ya en revisión o pagado cierra el carrito.
  let carritoTexto: string | null = null;
  if (resourceId && textoDelCliente !== undefined) {
    try {
      const [productos, negocio, cerrado] = await Promise.all([
        leerCatalogo(tenantId),
        cargarNegocio(tenantId),
        db.select({ creado: schema.pedidos.creado }).from(schema.pedidos)
          .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.resourceId, resourceId), inArray(schema.pedidos.estado, ["por_validar", "pagado"])))
          .orderBy(desc(schema.pedidos.numero)).limit(1),
      ]);
      const corte = cerrado[0]?.creado ?? null;
      const mensajes = recientes.clienteConFecha.filter((m) => !corte || !m.fecha || m.fecha > corte).map((m) => m.texto);
      const carrito = armarCarrito(productos, [...mensajes, textoDelCliente], negocio.sinonimos ?? {});
      requestContext.set("carrito", carrito);
      carritoTexto = describirCarrito(carrito);
    } catch {
      /* el carrito nunca bloquea la conversación */
    }
  }
  if (catalogo || carritoTexto) requestContext.set("contextoCatalogo", [catalogo, carritoTexto].filter(Boolean).join("\n\n"));
  if (catalogo) {
    // Productos de la lista con un voltaje distinto de 220 V: la guardia exige que la respuesta lo diga.
    const alertas = [...catalogo.matchAll(/marca ([^:,]+): .*?voltaje: ([^,.]*(?:110)[^,.]*)/g)].map((m) => ({ marca: m[1].trim(), voltaje: m[2].trim() }));
    if (alertas.length) requestContext.set("alertasVoltaje", alertas);
  }
  if (politicas) {
    requestContext.set("contextoPoliticas", politicas.contexto);
    requestContext.set("politicasPermitidas", politicas.textoPermitido);
  }
  // Si el cliente ya tiene un pedido sin pagar, el modelo lo sabe: agregar o quitar algo = UN pedido nuevo con todo (reemplaza al anterior).
  const abiertos = resourceId ? await pedidosSinPagarDe(tenantId, resourceId) : [];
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
