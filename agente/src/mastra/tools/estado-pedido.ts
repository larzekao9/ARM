import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { arm } from "../../arm-cliente";
import { tenantDe } from "./tenant";

/** Consulta el estado de los pedidos de ESTE cliente. El cliente lo decide el servidor (resourceId de la conversación), no el modelo. */
export const estadoPedido = createTool({
  id: "estado_pedido",
  description: "Muestra el estado real de los pedidos del cliente con el que hablas (o de uno que nombre, si es suyo). Úsala cuando pregunte por su pedido, su pago o cómo va su compra.",
  inputSchema: z.object({ codigo: z.string().regex(/^P-\d{3,}$/i).optional().describe("Código del pedido, ej. P-0004. Omítelo para ver los más recientes.") }),
  execute: async ({ codigo }, ctx) => {
    const tenantId = tenantDe(ctx);
    const resourceId = ctx.agent?.resourceId;
    if (!resourceId) return { encontrados: 0, pedidos: [], nota: "No hay cliente identificado." };
    const pedidos = await arm.estadoPedido({ tenantId }, { resourceId, codigo: codigo ?? null });
    return pedidos.length
      ? { encontrados: pedidos.length, pedidos, nota: "Solo diga que el pago está confirmado si el estado es «pagado»." }
      : { encontrados: 0, pedidos: [], nota: "No hay pedidos a nombre de este cliente. No dé datos de pedidos de otros." };
  },
});
