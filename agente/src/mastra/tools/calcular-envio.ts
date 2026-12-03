import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { arm } from "../../arm-cliente";
import { buscarZona } from "@nova/comun/zonas";
import type { Carrito } from "../carrito";
import { tenantDe } from "./tenant";

export { buscarZona };

/**
 * El delivery es de una empresa externa: NO hay precios por zona. Se cotiza siempre, después de que el cliente paga el pedido.
 * Esta herramienta solo devuelve el subtotal de productos (calculado por el ARM) y recuerda cómo es el proceso. Nunca inventa un costo.
 */
export const calcularEnvio = createTool({
  id: "calcular_envio",
  description:
    "El delivery lo hace una empresa externa y se cotiza SIEMPRE después de que el cliente pague su pedido: NO hay un precio de envío que dar. Úsala si el cliente pregunta cuánto cuesta el delivery; devuelve el subtotal de productos y cómo es el proceso.",
  inputSchema: z.object({
    zona: z.string().optional().describe("Zona o barrio que dijo el cliente (solo informativo)."),
  }),
  execute: async (_entrada, ctx) => {
    const tenantId = tenantDe(ctx);
    const carrito = ctx.requestContext?.get("carrito") as Carrito | undefined;
    const items = carrito && carrito.ambiguos.length === 0 ? carrito.lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })) : [];
    const proceso =
      "El delivery lo hace una empresa externa y se cotiza después del pago: 1) el cliente paga su pedido, 2) cuando una persona valida el pago le pides su ubicación y teléfono, 3) una persona cotiza el envío con la empresa y se lo dices, 4) el cliente elige pagar el envío él directo a la empresa o que la tienda lo pague y se le cobre aparte. NO inventes ningún precio de envío ni zona.";
    if (items.length > 0) {
      const c = await arm.cotizarCarrito({ tenantId }, { items, entrega: "delivery" });
      if (c.ok) return { envio_por_cotizar: true, subtotal_bs: c.subtotal_bs, moneda: c.moneda, mensaje: proceso };
    }
    return { envio_por_cotizar: true, mensaje: proceso };
  },
});
