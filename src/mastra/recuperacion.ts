import type { RequestContext } from "@mastra/core/request-context";
import { buscarProductos, categoriasDe, sinTildes } from "./busqueda";
import { leerCatalogo } from "./datos";
import { cargarNegocio } from "./negocio";
import { pideArmarPedido } from "./intencion";
import { contextoPoliticas } from "./conocimiento";
import { contextoEstadoPedido } from "./estado-pedido";

/**
 * Recuperación PREVIA del catálogo (estilo RAG, RF-02): antes de llamar al modelo, el código busca en el
 * catálogo lo que el cliente nombró y se lo entrega en las instrucciones de ESE turno (no se guarda en la memoria).
 * Así Nova tiene los datos reales aunque el modelo pequeño "se olvide" de llamar a ver_catalogo.
 * La herramienta sigue disponible para búsquedas nuevas en la conversación.
 */

const PARECE_CONSULTA = /\b(tienen|tiene|tendran|venden|vende|hay|cuesta|cuanto|cuanta|precio|valor|busco|necesito|quiero|ofrecen|manejan)\b/;

/** Texto con los resultados reales para este mensaje, o null si el mensaje no trata de productos. */
export async function contextoCatalogo(tenantId: string, texto: string): Promise<string | null> {
  const [catalogo, negocio] = await Promise.all([leerCatalogo(tenantId), cargarNegocio(tenantId)]);
  // Catálogo vacío: se le dice al modelo ANTES de que responda, para que no invente productos ni categorías.
  if (catalogo.length === 0) {
    return "El negocio AÚN NO TIENE PRODUCTOS CARGADOS: no existe ningún producto ni categoría. No inventes ninguno (ni «herramientas», ni «accesorios», ni nada). Si el cliente pregunta por productos, dile con amabilidad que el catálogo se está preparando y que una persona del equipo le ayudará. Háblale SIEMPRE de USTED (nunca «tú», «contigo», «espera», «necesitas»).";
  }
  const encontrados = buscarProductos(catalogo, texto, negocio.sinonimos ?? {});

  if (encontrados.length > 0) {
    const disponibles = encontrados.filter((p) => p.disponible);
    // Si el cliente YA pidió armar el pedido (y dijo recojo/delivery), la acción correcta es crear_pedido, no volver a listar.
    const instruccion = pideArmarPedido(texto)
      ? "EL CLIENTE YA PIDIÓ ARMAR EL PEDIDO y dijo cómo lo recibirá. NO vuelvas a listar opciones ni preguntes si desea comprar: llama AHORA a crear_pedido con los productos y cantidades que pidió (productoId = el id de arriba; tipoEntrega recojo o delivery; zona si es delivery) y comunica lo que devuelva. Solo si falta la zona de un delivery o hay dos productos posibles, pregunta únicamente eso. El id es SOLO para la herramienta: nunca lo muestres al cliente. Háblale de USTED."
      : null;
    return [
      "Productos REALES del catálogo que coinciden con el mensaje del cliente:",
      ...encontrados.map(
        (p) =>
          `* (id ${p.id}) ${p.nombre}, marca ${p.marca}: Bs ${p.precio_bs} por ${p.se_vende_por}; ` +
          (p.disponible ? (p.controla_stock ? `hay ${p.stock} en stock` : "disponible (no se informa la cantidad)") : "AGOTADO, no se puede vender") +
          `; mayoreo desde ${p.mayoreo_desde_unidades} unidades. ${p.descripcion}` +
          (Object.keys(p.atributos).length ? ` Atributos: ${Object.entries(p.atributos).map(([k, v]) => `${k}: ${v}`).join(", ")}.` : ""),
      ),
      "",
      instruccion ??
        "CÓMO RESPONDER: háblale de USTED (nunca \"tienes\", \"aquí tienes\", \"te\"); muestra YA estos productos al cliente (los disponibles primero, máximo 3) con nombre, marca, precio por su unidad y stock, en frases naturales y en un solo mensaje. No preguntes si quiere ver opciones: dáselas. El id es SOLO para usarlo en crear_pedido (productoId): nunca lo muestres al cliente ni inventes otros ids. " +
        (disponibles.length < encontrados.length ? "Si alguno está AGOTADO, dilo en una línea aparte y no lo ofrezcas como opción. " : "") +
        "No uses números ni datos que no estén arriba.",
    ].join("\n");
  }

  // Preguntó por algo y no hubo coincidencia: NO se afirma que no existe (puede ser otra forma de nombrarlo).
  // Se le pide al modelo que busque con otras palabras antes de decir que no lo tenemos.
  if (PARECE_CONSULTA.test(sinTildes(texto))) {
    return `El sistema no encontró coincidencias con las palabras exactas del cliente. Antes de decir que no lo tenemos, llama a ver_catalogo con otras palabras (el nombre del producto o el trabajo que quiere hacer). Si ver_catalogo tampoco encuentra nada, di con claridad que no lo tenemos, NO inventes nombre, precio ni stock, y ofrece categorías reales: ${categoriasDe(catalogo).join(", ")}.`;
  }
  return null;
}

/**
 * Deja el contexto del turno en el RequestContext: catálogo, políticas y estado del pedido del cliente, buscados por CÓDIGO antes
 * del modelo. Devuelve true si se agregó algo. `politicasPermitidas` es el texto del que la guardia deja sacar cifras de política;
 * `pedidoPagadoVerificado` le dice a la guardia que decir «pago confirmado» es cierto (lo confirmó una persona).
 * `resourceId` (el cliente) es opcional: sin él no se consulta el estado de pedidos.
 */
export async function prepararContexto(requestContext: RequestContext, tenantId: string, texto: string, resourceId?: string): Promise<boolean> {
  const [catalogo, politicas, estado] = await Promise.all([
    contextoCatalogo(tenantId, texto),
    contextoPoliticas(tenantId, texto),
    resourceId ? contextoEstadoPedido(tenantId, resourceId, texto) : Promise.resolve(null),
  ]);
  if (catalogo) requestContext.set("contextoCatalogo", catalogo);
  if (politicas) {
    requestContext.set("contextoPoliticas", politicas.contexto);
    requestContext.set("politicasPermitidas", politicas.textoPermitido);
  }
  if (estado) {
    requestContext.set("contextoPedido", estado.contexto);
    requestContext.set("pedidoPagadoVerificado", estado.hayPagadoVerificado);
  }
  return catalogo !== null || politicas !== null || estado !== null;
}
