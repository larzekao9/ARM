import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { arm } from "../../arm-cliente";
import { fechaValida } from "@nova/comun/fechas";
import { tenantDe } from "./tenant";

/** Franjas REALES del negocio. El modelo solo puede ofrecer lo que esta herramienta devuelve. */
export const verDisponibilidad = createTool({
  id: "ver_disponibilidad",
  description: "Muestra las franjas libres para una visita o recojo. Sin fecha, devuelve los próximos días con cupo. Úsala antes de proponer cualquier horario.",
  inputSchema: z.object({ fecha: z.string().optional().describe("Fecha AAAA-MM-DD (opcional).") }),
  execute: async ({ fecha }, ctx) => {
    const tenantId = tenantDe(ctx);
    if (fecha) {
      if (!fechaValida(fecha)) return { error: "Fecha no válida." };
      const d = await arm.agendaDisponible({ tenantId }, { fecha });
      return { fecha, horas_libres: d.tipo === "dia" ? d.horas : [] };
    }
    const d = await arm.agendaDisponible({ tenantId }, { max: 3 });
    return { proximos_dias: d.tipo === "proximas" ? d.proximas : [] };
  },
});

/** Registra la cita en una franja de la lista. Queda POR CONFIRMAR: una persona del negocio la confirma. */
export const agendarCitaTool = createTool({
  id: "agendar_cita",
  description: "Registra una visita a la tienda o el recojo de un pedido en una franja libre (de ver_disponibilidad). Queda por confirmar por una persona del equipo.",
  inputSchema: z.object({
    tipo: z.enum(["visita", "recojo"]),
    fecha: z.string().describe("AAAA-MM-DD"),
    hora: z.string().describe("HH:MM, una franja que devolvió ver_disponibilidad"),
    pedidoCodigo: z.string().regex(/^P-\d{3,}$/i).optional().describe("Solo para recojo: el pedido del cliente."),
  }),
  execute: async ({ tipo, fecha, hora, pedidoCodigo }, ctx) => {
    const tenantId = tenantDe(ctx);
    const resourceId = ctx.agent?.resourceId;
    if (!resourceId) return { ok: false, motivo: "sin_cliente" };
    const r = await arm.reservarCita({ tenantId }, { resourceId, tipo, fecha, hora, pedidoCodigo: pedidoCodigo?.toUpperCase() ?? null });
    return r.ok ? { ok: true, cita: { tipo: r.tipo, dia: r.nombre, hora: r.hora, estado: "por_confirmar" }, nota: "Dígale el día y la hora exactos y que una persona del equipo la confirma." } : { ok: false, motivo: r.motivo };
  },
});
