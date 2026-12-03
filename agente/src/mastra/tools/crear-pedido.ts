import { MARCA_QR } from "@nova/comun/qr";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { buscarProductos } from "@nova/comun/busqueda";
import type { Carrito } from "../carrito";
import { arm } from "../../arm-cliente";
import { hayControlDeStock, PedidoInvalido, StockInsuficiente, type ItemPedido, type Producto } from "@nova/contrato";
import { tenantDe } from "./tenant";


const bs = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** El resumen del pedido para el cliente, escrito por el CÓDIGO (productos, cantidades, montos y cómo pagar salen de los datos, no del modelo). */
/** Horas de reserva solo si el pedido aparta stock de verdad (si el negocio no controla stock, no hay nada que liberar). */
function reservaDe(items: ItemPedido[], catalogo: Producto[], horas: number): number | undefined {
  const conControl = items.some((i) => { const p = catalogo.find((x) => x.id === i.productoId); return p && hayControlDeStock(p.stock); });
  return conControl ? horas : undefined;
}

/** Formas de pago del negocio y si hay QR vigente para mandar (la imagen la pone el canal con la marca). */
async function datosDePago(tenantId: string): Promise<{ pagos: Array<{ nombre: string; detalle: string }>; conQr: boolean }> {
  const n = await arm.obtenerNegocio({ tenantId });
  return { pagos: n.metodos_pago, conQr: !!n.qr_pago && n.metodos_pago.some((m) => m.tipo === "qr") };
}

function mensajeDelPedido(p: { codigo: string; tipoEntrega: string; zona: string | null; items: ItemPedido[]; subtotal_bs: number; envio_bs: number; total_bs: number; direccion?: string | null; entregaEstado?: string; envioPorCotizar?: boolean }, extra: { direccion: string; horario: string; pagos: Array<{ nombre: string; detalle: string }>; conQr?: boolean; reemplaza?: string[]; reservaHoras?: number }): string {
  const lineas = p.items.map((i) => `- ${i.cantidad} x ${i.nombre}: Bs ${bs(i.subtotal_bs)}`);
  const esDelivery = p.tipoEntrega === "delivery";
  // Recojo: horario y número de pedido (el cliente se presenta con ese número). Delivery: primero se paga; el envío se cotiza DESPUÉS.
  const entrega = esDelivery
    ? "Delivery: lo hace una empresa externa y se cotiza aparte. Primero pague su pedido; cuando una persona del equipo confirme el pago, le pediré su ubicación y su teléfono para cotizar el envío y le diré el precio."
    : `Recojo en tienda${extra.direccion ? `: ${extra.direccion}` : ""}.${extra.horario ? ` Horario para pasar: ${extra.horario}.` : ""} No necesita una hora: primero pague su pedido y, cuando el pago esté confirmado, pase en ese horario y diga su número de pedido ${p.codigo} para que lo reconozcan.`;
  const pagar = extra.pagos.length
    ? `Para pagar: ${extra.pagos.map((m) => `${m.nombre}${m.detalle ? ` (${m.detalle})` : ""}`).join(" o ")}. Envíe aquí la captura del comprobante: una persona del equipo lo revisará y le avisará cuando el pago esté confirmado.`
    : "Una persona del equipo le indicará cómo pagar.";
  return [
    `Su pedido ${p.codigo} quedó armado y está pendiente de pago.`,
    ...lineas,
    `${esDelivery ? "Total de productos" : "Total"}: Bs ${bs(p.total_bs)}.`,
    entrega,
    pagar,
    extra.conQr ? MARCA_QR : "",
    extra.reservaHoras ? `Guardamos sus productos por ${extra.reservaHoras} horas: si el pago no llega en ese plazo, el pedido se anula y el stock se libera.` : "",
    extra.reemplaza?.length ? `Este pedido reemplaza al anterior sin pagar (${extra.reemplaza.join(", ")}), que quedó anulado.` : "",
  ].filter(Boolean).join("\n");
}

/**
 * Crea el pedido en estado `pendiente_pago`. Valida stock y calcula subtotal, envío y total EN CÓDIGO.
 * Importante: esta herramienta NO confirma pagos y no existe ninguna que lo haga para el agente.
 */
export const crearPedido = createTool({
  id: "crear_pedido",
  description:
    "Crea el pedido del cliente con productos del catálogo (por id) y el tipo de entrega (recojo o delivery; nunca se pide zona). Calcula y devuelve el resumen con total y código (ej. P-0001). Úsala solo cuando el cliente ya confirmó qué quiere y si es recojo o delivery.",
  inputSchema: z.object({
    items: z
      .array(z.object({ productoId: z.string().describe("Id del producto, ej. HE-001"), cantidad: z.number().int().positive() }))
      .min(1),
    tipoEntrega: z.enum(["recojo", "delivery"]),
    zona: z.string().optional().describe("Ignorada: el delivery se cotiza después del pago, no hay zonas."),
  }),
  execute: async ({ items: itemsDelModelo, tipoEntrega, zona }, ctx) => {
    const tenantId = tenantDe(ctx);
    // El pedido no se arma hasta que el CLIENTE haya dicho si es recojo o delivery: Nova pregunta, no supone (lo calcula el código).
    if (ctx.requestContext?.get("entregaDicha") === false) {
      return {
        ok: false,
        falta_entrega: true,
        mensaje: "TODAVÍA NO se creó ningún pedido: el cliente aún no dijo cómo recibirá su compra. Pregúntele en una sola frase si será recojo en tienda o delivery (no pida zona). No diga que el pedido está listo.",
      };
    }
    // El CARRITO lo arma el código leyendo lo que escribió el cliente: manda sobre la lista que arme el modelo (que se equivoca de producto o cantidad).
    // Si algo es ambiguo («la licuadora» y hay varias), no se elige por el cliente: se le pregunta.
    const carrito = ctx.requestContext?.get("carrito") as Carrito | undefined;
    if (carrito && carrito.ambiguos.length > 0) {
      return {
        ok: false,
        falta_elegir: true,
        mensaje: `TODAVÍA NO se creó ningún pedido: falta que el cliente elija. ${carrito.ambiguos.map((a) => `Para «${a.pedido}» hay varias opciones: ${a.opciones.map((o) => o.nombre).join(" · ")}.`).join(" ")} Pregúntele cuál prefiere, en una sola frase, y no diga que el pedido está listo.`,
      };
    }
    const items = carrito && carrito.lineas.length > 0 ? carrito.lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })) : itemsDelModelo;
    const catalogo = await arm.buscarProductos({ tenantId: tenantId });
    const tarifas = await arm.obtenerTarifas({ tenantId: tenantId });
    const negocio = await arm.obtenerNegocio({ tenantId: tenantId });
    const umbralDefault = negocio.politicas.mayoreo_desde_unidades_default;

    const errores: string[] = [];
    // Solo qué y cuánto: los precios, el envío y el total los calcula el ARM al crear el pedido (Nova nunca manda montos).
    const lineas: Array<{ productoId: string; nombre: string; cantidad: number }> = [];
    // Si el cliente nombró marcas («lavadora Mabe») y el modelo eligió un producto de OTRA marca, no se crea el pedido (lo decide el código).
    const textoCliente = ctx.requestContext?.get("textoCliente");
    const sinT = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const marcasNombradas = typeof textoCliente === "string" && !(carrito && carrito.lineas.length > 0)
      ? [...new Set(catalogo.map((c) => sinT(c.marca)).filter((m) => m.length >= 3 && m !== "generico" && new RegExp(`\\b${m.replace(/[^a-z0-9]/g, "")}`).test(sinT(textoCliente).replace(/[^a-z0-9 ]/g, ""))))]
      : [];
    let pideMayoreo = false;

    for (const it of items) {
      const p = catalogo.find((x) => x.id.toLowerCase() === it.productoId.trim().toLowerCase());
      if (!p) {
        const parecidos = buscarProductos(catalogo, it.productoId).slice(0, 3).map((x) => `${x.id} = ${x.nombre}`);
        errores.push(`El id "${it.productoId}" no existe en el catálogo.${parecidos.length ? ` Ids reales parecidos: ${parecidos.join("; ")}.` : " Use el id exacto del catálogo que se le dio."}`);
        continue;
      }
      if (marcasNombradas.length > 0 && !marcasNombradas.includes(sinT(p.marca)) && sinT(p.marca) !== "generico") {
        const buenos = buscarProductos(catalogo, `${p.nombre.split(" ")[0]} ${marcasNombradas.join(" ")}`).slice(0, 3).map((x) => `${x.id} = ${x.nombre}`);
        errores.push(`"${p.nombre}" es de la marca ${p.marca}, pero el cliente nombró ${marcasNombradas.join(" / ")}. Revise el id: ${buenos.length ? buenos.join("; ") : "use el id del producto que el cliente pidió"}.`);
        continue;
      }
      if (p.stock <= 0) {
        errores.push(`"${p.nombre}" no tiene stock.`);
        continue;
      }
      if (it.cantidad > p.stock) {
        errores.push(`De "${p.nombre}" solo hay ${p.stock} unidades y se pidieron ${it.cantidad}.`);
        continue;
      }
      if (it.cantidad >= (p.precio_mayoreo_desde_unidades || umbralDefault)) pideMayoreo = true;
      lineas.push({ productoId: p.id, nombre: p.nombre, cantidad: it.cantidad });
    }

    // Mayoreo lo decide una persona: no se crea el pedido ni se fija un precio especial.
    if (pideMayoreo) {
      // Se escala desde el código (no depende de que el modelo se acuerde): la persona recibe el resumen.
      const detalle = lineas.map((l) => `${l.cantidad} x ${l.nombre}`).join("; ");
      await arm.crearTareaHumana({ tenantId }, {
        resourceId: ctx.agent?.resourceId ?? "sin-cliente",
        threadId: ctx.agent?.threadId,
        motivo: "mayoreo",
        resumen: `Pedido de mayoreo (${tipoEntrega}${zona ? `, ${zona}` : ""}): ${detalle}. Falta definir precio y condiciones.`,
      });
      return {
        ok: false,
        requiere_persona: true,
        motivo: "mayoreo",
        mensaje: "La cantidad alcanza el umbral de mayoreo. Lo decide una persona del equipo: no fijes precio, avisa que le escribirán.",
      };
    }

    // El delivery es de una empresa externa: no hay zona ni precio ahora. Se cotiza después de que el cliente pague.
    const zonaNombre: string | null = null;
    if (tipoEntrega === "delivery" && negocio.entrega?.delivery === false) errores.push("Este negocio no hace delivery: solo recojo en tienda.");

    if (errores.length > 0) return { ok: false, errores };

    const resourceId = ctx.agent?.resourceId ?? null;

    // Un cliente tiene UN pedido sin pagar a la vez. Si repite exactamente el mismo, se le devuelve ese (no se descuenta stock otra vez);
    // si es distinto, el nuevo REEMPLAZA al anterior (se anula y su stock vuelve), para no dejar pedidos fantasma reservando productos.
    const huella = (xs: Array<{ productoId: string; cantidad: number }>) => xs.map((x) => `${x.productoId}x${x.cantidad}`).sort().join("|");
    const previos = resourceId ? await arm.pedidosSinPagar({ tenantId }, { resourceId }) : [];
    const igual = previos.find((p) => huella(p.items) === huella(lineas) && p.tipoEntrega === tipoEntrega && (p.zona ?? null) === (zonaNombre ?? null));
    if (igual) {
      return {
        ok: true,
        ya_existia: true,
        codigo: igual.codigo,
        estado: igual.estado,
        tipoEntrega: igual.tipoEntrega,
        zona: igual.zona,
        items: igual.items,
        subtotal_bs: igual.subtotal_bs,
        envio_bs: igual.envio_bs,
        total_bs: igual.total_bs,
        moneda: tarifas.moneda,
        mensaje_para_el_cliente: mensajeDelPedido(igual, { direccion: tarifas.recojo.direccion, horario: tarifas.recojo.horario, ...(await datosDePago(tenantId)), reservaHoras: reservaDe(igual.items, catalogo, tarifas.reservaHoras ?? 24) }),
        siguiente_paso: "Ese pedido ya estaba armado (no se creó otro). Envía al cliente el texto de mensaje_para_el_cliente.",
      };
    }
    let pedido;
    try {
      // Descuenta el stock y crea el pedido en una sola transacción.
      pedido = await arm.crearPedido({ tenantId }, {
        resourceId,
        reemplazar: previos.map((p) => p.codigo),
        tipoEntrega,
        zona: zonaNombre,
        items: lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })),
      });
    } catch (e) {
      if (e instanceof PedidoInvalido) return { ok: false, errores: e.errores };
      if (e instanceof StockInsuficiente) {
        return { ok: false, errores: [`Otro cliente acaba de llevarse el stock de ${e.productoId}. Vuelve a consultar el catálogo.`] };
      }
      throw e;
    }

    return {
      ok: true,
      codigo: pedido.codigo,
      estado: pedido.estado,
      tipoEntrega: pedido.tipoEntrega,
      zona: pedido.zona,
      items: pedido.items,
      subtotal_bs: pedido.subtotal_bs,
      envio_bs: pedido.envio_bs,
      total_bs: pedido.total_bs,
      moneda: tarifas.moneda,
      recojo: tipoEntrega === "recojo" ? tarifas.recojo : undefined,
      reemplaza: previos.length ? previos.map((p) => p.codigo) : undefined,
      mensaje_para_el_cliente: mensajeDelPedido(pedido, { direccion: tarifas.recojo.direccion, horario: tarifas.recojo.horario, ...(await datosDePago(tenantId)), reemplaza: previos.map((p) => p.codigo), reservaHoras: reservaDe(pedido.items, catalogo, tarifas.reservaHoras ?? 24) }) + (carrito?.noEncontrados?.length ? `\n\nNo pude incluir: ${carrito.noEncontrados.join("; ")}, porque no lo encuentro en nuestro catálogo.` : ""),
      siguiente_paso: "Envía al cliente el texto de mensaje_para_el_cliente (puedes ajustar el tono, sin cambiar productos, cantidades ni montos). Si trae la marca [[QR_PAGO]], déjala tal cual en su propia línea: ahí el cliente ve el QR.",
      ...(carrito?.noEncontrados?.length ? { no_disponibles: `NO se incluyó (no figura en el catálogo): ${carrito.noEncontrados.join("; ")}. Avise al cliente con sus palabras que ese producto no lo manejamos o no lo encuentra en el catálogo.` } : {}),
    };
  },
});
