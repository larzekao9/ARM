import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { leerTarifas, type Zona } from "../datos";
import { tenantDe } from "./tenant";

const sinTildes = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function distanciaLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const matrix: number[][] = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, Math.min(matrix[i][j - 1] + 1, matrix[i - 1][j] + 1));
      }
    }
  }
  return matrix[b.length][a.length];
}

/** Busca la zona por id o nombre, con o sin tildes ("zona norte", "Norte", "norte") y tolerancia a typos ("equietrol", "euqipetrol", "si aqui a euqipetrol"). */
export function buscarZona(zonas: Zona[], pedida: string): Zona | undefined {
  const limpio = sinTildes(pedida).replace(/^(a|al|en|para|hacia|si|ya|aqui|aqui a)\s+/, "").trim();
  // 1. Coincidencia exacta o por inclusión directa
  const exacta = zonas.find((x) => sinTildes(x.id) === limpio || sinTildes(x.nombre) === limpio) ??
                 zonas.find((x) => limpio.includes(sinTildes(x.id)) || limpio.includes(sinTildes(x.nombre)));
  if (exacta) return exacta;

  // 2. Coincidencia difusa de la frase completa
  for (const x of zonas) {
    const nombreZ = sinTildes(x.nombre);
    const idZ = sinTildes(x.id);
    const dist = Math.min(distanciaLevenshtein(limpio, nombreZ), distanciaLevenshtein(limpio, idZ));
    const maxDist = Math.max(nombreZ.length, limpio.length) >= 8 ? 2 : Math.max(nombreZ.length, limpio.length) >= 5 ? 1 : 0;
    if (dist <= maxDist) return x;
  }

  // 3. Coincidencia palabra por palabra o bigramas (por si el texto es "si aqui a euqipetrol" o "mandamela a equietrol")
  const palabras = limpio.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  for (const palabra of palabras) {
    for (const x of zonas) {
      const nombreZ = sinTildes(x.nombre);
      const idZ = sinTildes(x.id);
      if (nombreZ === palabra || idZ === palabra || nombreZ.includes(palabra)) return x;
      const dist = Math.min(distanciaLevenshtein(palabra, nombreZ), distanciaLevenshtein(palabra, idZ));
      const maxDist = Math.max(nombreZ.length, palabra.length) >= 8 ? 2 : 1;
      if (dist <= maxDist) return x;
    }
  }

  return undefined;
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
