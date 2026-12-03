import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { buscarProductos, categoriasDe } from "@nova/comun/busqueda";
import { arm } from "../../arm-cliente";
import { tenantDe } from "./tenant";

export const verCatalogo = createTool({
  id: "ver_catalogo",
  description:
    "Busca productos del catálogo real por nombre, tipo, medida, marca o uso (ej. 'rotomartillo', 'bisagra 4 pulgadas', 'llave de paso'). Devuelve precio, stock y disponibilidad. Úsala SIEMPRE antes de hablar de productos, precios o stock.",
  inputSchema: z.object({
    texto: z.string().min(1).describe("Lo que busca el cliente, en pocas palabras."),
  }),
  execute: async ({ texto }, ctx) => {
    const tenantId = tenantDe(ctx);
    const [catalogo, negocio] = await Promise.all([arm.buscarProductos({ tenantId: tenantId }), arm.obtenerNegocio({ tenantId: tenantId })]);
    const resultados = buscarProductos(catalogo, texto, negocio.sinonimos ?? {}).map((p) => (p.controla_stock ? p : { ...p, stock: null }));

    if (catalogo.length === 0) {
      return {
        encontrados: 0,
        productos: [],
        catalogo_vacio: true,
        categorias_disponibles: [],
        nota: "El negocio AÚN NO TIENE PRODUCTOS CARGADOS. No existen productos ni categorías: no inventes ninguno. Dile al cliente que el catálogo se está preparando y que una persona del equipo le ayudará.",
      };
    }
    if (resultados.length === 0) {
      return {
        encontrados: 0,
        productos: [],
        categorias_disponibles: categoriasDe(catalogo),
        nota: "No hay productos que coincidan. No inventes uno: ofrece categorías reales o una persona del equipo.",
      };
    }
    return { encontrados: resultados.length, productos: resultados };
  },
});
