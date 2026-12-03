import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { arm } from "../../arm-cliente";
import { tenantDe } from "./tenant";

/**
 * Solicita la devolución total o parcial de un pedido pagado del propio cliente.
 * Reglas: `tenantId` y `resourceId` los fija el servidor (nunca el modelo).
 * Nova SOLO registra la solicitud; una persona del equipo la revisa y decide en el panel.
 */
export const solicitarDevolucionTool = createTool({
  id: "solicitar_devolucion",
  description:
    "Registra una solicitud de devolución sobre un pedido ya pagado del cliente actual. Úsala solo cuando ya tengas el código del pedido, qué producto(s) y cantidad(es) quiere devolver, y el motivo. Nunca prometas aprobación ni reembolso: di que una persona revisará su solicitud.",
  inputSchema: z.object({
    pedidoCodigo: z.string().regex(/^P-\d{3,}$/i).describe("Código del pedido del cliente, ej. P-0001."),
    motivo: z.string().min(3).max(400).describe("Motivo declarado por el cliente para la devolución."),
    items: z
      .array(
        z.object({
          productoId: z.string().min(1).describe("Id del producto en el pedido, ej. HE-001."),
          cantidad: z.number().int().positive(),
        }),
      )
      .min(1),
  }),
  execute: async ({ pedidoCodigo, motivo, items }, ctx) => {
    const tenantId = tenantDe(ctx);
    const resourceId = ctx.agent?.resourceId;
    if (!resourceId) {
      return { ok: false, error: "No hay cliente identificado en la conversación." };
    }
    const res = await arm.solicitarDevolucion(
      { tenantId },
      { resourceId, pedidoCodigo: pedidoCodigo.trim().toUpperCase(), motivo, items },
    );
    if (!res.ok) {
      return {
        ok: false,
        motivo: res.motivo,
        mensaje: res.mensaje,
        instruccion:
          res.motivo === "pedido_no_existe"
            ? "Dígale que no encontró ese pedido registrado a su nombre, sin dar ningún dato adicional."
            : "Comunique el motivo con claridad al cliente sin inventar datos.",
      };
    }
    return {
      ok: true,
      devolucionId: res.devolucionId,
      pedidoCodigo: pedidoCodigo.trim().toUpperCase(),
      siguiente_paso:
        "Informe al cliente que su solicitud de devolución quedó registrada y que una persona del equipo revisará su solicitud. NUNCA prometa que será aprobada ni prometa reembolso.",
    };
  },
});
