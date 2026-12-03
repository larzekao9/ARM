import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { arm } from "../../arm-cliente";
import { tenantDe } from "./tenant";

/**
 * Pase a humano. Registra el motivo y un resumen para la persona del equipo; desde ese momento
 * el sistema deja de enviar los mensajes de ese cliente a Nova (ver novaDebeResponder en datos.ts).
 * El cliente se identifica por la conversación (resourceId), que decide el servidor, no el modelo.
 */
export const pasarAPersona = createTool({
  id: "pasar_a_persona",
  description:
    "Pasa la conversación a una persona del equipo. Úsala cuando el cliente pida hablar con una persona, pida mayoreo o descuento, tenga un reclamo o devolución, o cuando no puedas o no debas resolver. Después de llamarla, avisa al cliente que una persona le escribirá y no sigas cotizando.",
  inputSchema: z.object({
    motivo: z.enum(["mayoreo", "descuento", "reclamo", "pide_persona", "otro"]),
    resumen: z
      .string()
      .min(5)
      .max(600)
      .describe("2 o 3 líneas para la persona: qué quiere el cliente (productos y cantidades) y qué falta decidir."),
  }),
  execute: async ({ motivo, resumen }, ctx) => {
    const tenantId = tenantDe(ctx);
    const resourceId = ctx.agent?.resourceId ?? "sin-cliente";
    const { tarea: escalamiento, yaAbierta: yaAbierto } = await arm.crearTareaHumana({ tenantId }, {
      resourceId,
      threadId: ctx.agent?.threadId,
      motivo,
      resumen,
    });
    return {
      ok: true,
      escalamiento_id: escalamiento.id,
      ya_estaba_abierto: yaAbierto,
      siguiente_paso:
        "Dile al cliente, en una o dos frases, que una persona del equipo le escribirá para atender su caso (en horario de atención). No ofrezcas precios ni sigas tomando el pedido.",
    };
  },
});
