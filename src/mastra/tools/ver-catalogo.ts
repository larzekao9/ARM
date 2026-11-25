import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { leerCatalogo, type Producto } from "../datos";
import { tenantDe } from "./tenant";

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const PALABRAS_VACIAS = new Set(["de", "del", "la", "el", "los", "las", "un", "una", "para", "con", "y", "o", "en", "por", "que", "tienen", "tiene", "hay", "quiero", "necesito", "busco", "precio", "cuanto", "cuesta", "algun", "alguna"]);

/** "rotomartillos" → "rotomartillo", "codos" → "codo": raíz simple para plural en español. */
const raiz = (p: string) => (p.length > 4 && p.endsWith("es") ? p.slice(0, -2) : p.length > 3 && p.endsWith("s") ? p.slice(0, -1) : p);

/** "Bisagra de acero 3\" (par)" → "par"; "Tornillo ... (caja 100 u.)" → "caja 100 u."; sin paréntesis → "unidad". */
export function unidadDeVenta(nombre: string): string {
  return nombre.match(/\(([^)]+)\)\s*$/)?.[1] ?? "unidad";
}

function puntaje(p: Producto, palabras: string[]): number {
  const nombre = sinTildes(p.nombre);
  const categoria = sinTildes(p.categoria);
  const resto = sinTildes(`${p.marca} ${p.descripcion}`);
  // Nombre pesa más que categoría, y categoría más que la descripción.
  return palabras.reduce((acc, w) => acc + (nombre.includes(w) ? 3 : categoria.includes(w) ? 2 : resto.includes(w) ? 1 : 0), 0);
}

export const verCatalogo = createTool({
  id: "ver_catalogo",
  description:
    "Busca productos del catálogo real por nombre, tipo, medida, marca o uso (ej. 'rotomartillo', 'bisagra 4 pulgadas', 'llave de paso'). Devuelve precio, stock y disponibilidad. Úsala SIEMPRE antes de hablar de productos, precios o stock.",
  inputSchema: z.object({
    texto: z.string().min(1).describe("Lo que busca el cliente, en pocas palabras."),
  }),
  execute: async ({ texto }, ctx) => {
    const catalogo = await leerCatalogo(tenantDe(ctx));
    const palabras = sinTildes(texto)
      .split(/[^a-z0-9"/.]+/)
      .filter((w) => w.length > 1 && !PALABRAS_VACIAS.has(w))
      .map(raiz);

    const puntuados = catalogo
      .map((p) => ({ p, puntos: puntaje(p, palabras) }))
      .filter((r) => r.puntos > 0)
      .sort((a, b) => b.puntos - a.puntos || Number(b.p.stock > 0) - Number(a.p.stock > 0));
    // Solo lo realmente relevante: al menos la mitad del puntaje del mejor resultado.
    const mejor = puntuados[0]?.puntos ?? 0;
    const resultados = puntuados
      .filter((r) => r.puntos >= mejor / 2)
      .slice(0, 5)
      .map(({ p }) => ({
        id: p.id,
        nombre: p.nombre,
        marca: p.marca,
        categoria: p.categoria,
        descripcion: p.descripcion,
        precio_bs: p.precio_bs,
        /** El precio es por esta unidad de venta (par, caja, bolsa...). Nunca digas "cada una" si no es "unidad". */
        se_vende_por: unidadDeVenta(p.nombre),
        stock: p.stock,
        disponible: p.stock > 0,
        mayoreo_desde_unidades: p.precio_mayoreo_desde_unidades,
      }));

    if (resultados.length === 0) {
      return {
        encontrados: 0,
        productos: [],
        categorias_disponibles: [...new Set(catalogo.map((p) => p.categoria))],
        nota: "No hay productos que coincidan. No inventes uno: ofrece categorías reales o una persona del equipo.",
      };
    }
    return { encontrados: resultados.length, productos: resultados };
  },
});
