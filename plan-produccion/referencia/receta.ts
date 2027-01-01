import { leerNumero } from "@nova/comun/numeros";

/**
 * La IA describe la FORMA de la lista (qué hay en cada columna). Este código, y solo él, copia los datos.
 * Función pura: recibe la hoja como texto o número y la receta ya validada.
 */
export const CAMPOS_RECETA = [
  "codigo", "nombre", "categoria", "marca", "descripcion", "precio", "stock", "stock_minimo",
  "precio_por_variante", "stock_por_variante", "ignorar",
] as const;
export type CampoReceta = (typeof CAMPOS_RECETA)[number];

export type Receta = {
  /** Filas de títulos (1 = primera). `0,0` si la lista no trae títulos. */
  tituloDesde: number;
  tituloHasta: number;
  primeraFila: number;
  columnas: Array<{ indice: number; campo: CampoReceta; variante: string | null }>;
  /** Una fila con una sola celda de texto es el título de un grupo: «HERRAMIENTAS». */
  filasDeCategoria: boolean;
  moneda: "BOB" | "USD" | "desconocida";
};

export type Celda = string | number | null;
export type FilaLeida = {
  fila: number; codigo?: string; nombre?: string; categoria?: string; marca?: string; descripcion?: string;
  precio?: string; stock?: string; stockMinimo?: string; dudas?: Array<{ campo: "precio"; original: string; leido: number }>;
};

/** Reglas que la receta debe cumplir contra la hoja real. Devuelve el motivo en español, o null si sirve. */
export function revisarReceta(r: Receta, filas: Celda[][]): string | null {
  const ancho = Math.max(0, ...filas.map((f) => f.length));
  const vistos = new Set<number>();
  for (const c of r.columnas) {
    if (!Number.isInteger(c.indice) || c.indice < 1 || c.indice > ancho) return "Una columna no existe en el archivo.";
    if (vistos.has(c.indice)) return "Una columna aparece dos veces.";
    vistos.add(c.indice);
    if (c.campo.endsWith("_por_variante") && !c.variante?.trim()) return "Falta el nombre de una variante.";
  }
  const cuantas = (c: CampoReceta) => r.columnas.filter((x) => x.campo === c).length;
  if (cuantas("nombre") === 0) return "No se encontró el nombre del producto.";
  if (cuantas("precio") + cuantas("precio_por_variante") === 0) return "No se encontró el precio.";
  if (cuantas("precio") > 1) return "Hay más de un precio: elija cuál usar.";
  for (const c of ["codigo", "categoria", "marca", "stock", "stock_minimo"] as const) if (cuantas(c) > 1) return `Hay más de una columna de ${c.replace("_", " ")}.`;
  if (cuantas("precio") && cuantas("precio_por_variante")) return "Hay precio único y precio por variante a la vez.";
  if (cuantas("stock") && cuantas("stock_por_variante")) return "Hay stock único y stock por variante a la vez.";
  if (cuantas("precio_por_variante") && cuantas("stock_por_variante")) return "No se puede leer precio y stock por variante a la vez.";
  if (r.primeraFila < 1 || r.primeraFila > filas.length || r.primeraFila <= r.tituloHasta) return "No se encontró dónde empiezan los productos.";
  return null;
}

const texto = (c: Celda | undefined) => (c === null || c === undefined ? "" : String(c).replace(/\s+/g, " ").trim());

function leerPrecio(c: Celda, f: FilaLeida, cambio: number): string {
  const n = leerNumero(c as string | number);
  if (!n) return texto(c);
  if (n.dudoso) (f.dudas ??= []).push({ campo: "precio", original: texto(c), leido: n.valor });
  // Un número de Excel con 3 decimales no son miles: con 4 decimales el lector de precios lo rechaza con aviso.
  if (typeof c === "number" && n.dudoso) return c.toFixed(4);
  return cambio === 1 ? String(n.valor) : (Math.round(n.valor * cambio * 100) / 100).toFixed(2);
}

const entero = (c: Celda) => {
  if (typeof c === "number" && !Number.isInteger(c)) return c.toFixed(4);
  const n = leerNumero(c as string | number);
  return n ? String(n.valor) : texto(c);
};

export function aplicarReceta(filas: Celda[][], r: Receta, opciones: { cambio?: number } = {}): FilaLeida[] {
  const cambio = opciones.cambio ?? 1;
  const de = (campo: CampoReceta) => r.columnas.filter((c) => c.campo === campo).sort((a, b) => a.indice - b.indice);
  const porPrecio = de("precio_por_variante");
  const porStock = de("stock_por_variante");
  const usadas = r.columnas.filter((c) => c.campo !== "ignorar");
  const salida: FilaLeida[] = [];
  let grupo = "";

  for (let i = r.primeraFila - 1; i < filas.length; i++) {
    const fila = filas[i];
    const v = (indice: number) => fila[indice - 1] ?? null;
    const junto = (campo: CampoReceta) => de(campo).map((c) => texto(v(c.indice))).filter(Boolean).join(" ");
    const llenas = fila.filter((c) => texto(c));
    if (llenas.length === 0) continue;
    if (r.filasDeCategoria && llenas.length === 1 && typeof llenas[0] === "string" && !leerNumero(llenas[0])) {
      grupo = texto(llenas[0]);
      continue;
    }
    if (!usadas.some((c) => texto(v(c.indice)))) continue;

    const base: FilaLeida = { fila: i + 1 };
    for (const campo of ["codigo", "nombre", "categoria", "marca", "descripcion"] as const) {
      const t = junto(campo);
      if (t) base[campo] = t;
    }
    if (!base.categoria && grupo) base.categoria = grupo;
    const minimo = de("stock_minimo")[0];
    if (minimo && texto(v(minimo.indice))) base.stockMinimo = entero(v(minimo.indice));

    const poner = (f: FilaLeida, precio: Celda, stock: Celda) => {
      if (texto(precio)) f.precio = leerPrecio(precio, f, cambio);
      if (texto(stock)) f.stock = entero(stock);
      salida.push(f);
    };
    const variantes = porPrecio.length ? porPrecio : porStock;
    if (variantes.length === 0) {
      poner(base, de("precio")[0] ? v(de("precio")[0].indice) : null, de("stock")[0] ? v(de("stock")[0].indice) : null);
      continue;
    }
    // Un producto por variante. Sin dato en su celda, esa variante no existe.
    for (const c of variantes) {
      const dato = v(c.indice);
      if (!texto(dato) || texto(dato) === "-") continue;
      const f: FilaLeida = { ...base, nombre: `${base.nombre ?? ""} - ${c.variante!.trim()}`.trim() };
      if (base.codigo) f.codigo = `${base.codigo}-${c.variante!.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "")}`;
      if (porPrecio.length) poner(f, dato, de("stock")[0] ? v(de("stock")[0].indice) : null);
      else poner(f, de("precio")[0] ? v(de("precio")[0].indice) : null, dato);
    }
  }
  return salida;
}
