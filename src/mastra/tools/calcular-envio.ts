import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { leerTarifas, type Zona } from "../datos";
import { tenantDe } from "./tenant";

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Busca la zona por id o nombre, con o sin tildes ("zona norte", "Norte", "norte"). */
export function buscarZona(zonas: Zona[], pedida: string): Zona | undefined {
  const z = sinTildes(pedida);
  return zonas.find((x) => sinTildes(x.id) === z || sinTildes(x.nombre) === z) ?? zonas.find((x) => z.includes(sinTildes(x.id)));
}

export const calcularEnvio = createTool({
  id: "calcular_envio",
  description:
    "Devuelve el costo de delivery de una zona desde las tarifas reales. Si la zona no existe, lo dice y lista las zonas disponibles.",
  inputSchema: z.object({
    zona: z.string().min(1).describe("Zona o barrio que dijo el cliente."),
  }),
  execute: async ({ zona }, ctx) => {
    const tarifas = await leerTarifas(tenantDe(ctx));
    const encontrada = buscarZona(tarifas.zonas, zona);
    if (!encontrada) {
      return {
        existe: false,
        mensaje: `No hacemos delivery a "${zona}" según las tarifas. No inventes un costo.`,
        zonas_disponibles: tarifas.zonas.map((z) => ({ nombre: z.nombre, descripcion: z.descripcion })),
        recojo: tarifas.recojo,
      };
    }
    return { existe: true, zona: encontrada.nombre, costo_bs: encontrada.costo_bs, moneda: tarifas.moneda };
  },
});
