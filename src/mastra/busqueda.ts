import { SIN_CONTROL_STOCK, type Producto } from "./datos";

/** Búsqueda en el catálogo. La usan la herramienta ver_catalogo y la recuperación previa (recuperacion.ts). */

export const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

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
  const resto = sinTildes(`${p.marca} ${p.descripcion} ${Object.values(p.atributos ?? {}).join(" ")}`);
  // Nombre pesa más que categoría, y categoría más que la descripción.
  return palabras.reduce((acc, w) => acc + (nombre.includes(w) ? 3 : categoria.includes(w) ? 2 : resto.includes(w) ? 1 : 0), 0);
}

export type ProductoEncontrado = {
  id: string;
  nombre: string;
  marca: string;
  categoria: string;
  descripcion: string;
  precio_bs: number;
  /** El precio es por esta unidad de venta (par, caja, bolsa...). Nunca digas "cada una" si no es "unidad". */
  se_vende_por: string;
  stock: number;
  disponible: boolean;
  /** false = el negocio no lleva control de cantidades: no se debe decir cuántas hay. */
  controla_stock: boolean;
  mayoreo_desde_unidades: number;
  /** Atributos del rubro (medida, talla...). Son datos del catálogo. */
  atributos: Record<string, string>;
};

export function buscarProductos(catalogo: Producto[], texto: string, sinonimos: Record<string, string[]> = {}): ProductoEncontrado[] {
  const palabras = sinTildes(texto)
    .split(/[^a-z0-9"/.]+/)
    .filter((w) => w.length > 1 && !PALABRAS_VACIAS.has(w))
    .map(raiz)
    .flatMap((w) => [w, ...(sinonimos[w] ?? [])]);

  const puntuados = catalogo
    .map((p) => ({ p, puntos: puntaje(p, palabras) }))
    .filter((r) => r.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos || Number(b.p.stock > 0) - Number(a.p.stock > 0));
  // Solo lo realmente relevante: al menos la mitad del puntaje del mejor resultado.
  const mejor = puntuados[0]?.puntos ?? 0;
  return puntuados
    .filter((r) => r.puntos >= mejor / 2)
    .slice(0, 5)
    .map(({ p }) => ({
      id: p.id,
      nombre: p.nombre,
      marca: p.marca,
      categoria: p.categoria,
      descripcion: p.descripcion,
      precio_bs: p.precio_bs,
      se_vende_por: unidadDeVenta(p.nombre),
      stock: p.stock,
      disponible: p.stock > 0,
      controla_stock: p.stock < SIN_CONTROL_STOCK,
      mayoreo_desde_unidades: p.precio_mayoreo_desde_unidades,
      atributos: p.atributos ?? {},
    }));
}

export const categoriasDe = (catalogo: Producto[]) => [...new Set(catalogo.map((p) => p.categoria))];
