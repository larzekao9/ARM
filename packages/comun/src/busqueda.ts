import { SIN_CONTROL_STOCK, type Producto } from "@nova/contrato";

/** Búsqueda en el catálogo. La usan la herramienta ver_catalogo y la recuperación previa (recuperacion.ts). */

export const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export const PALABRAS_VACIAS = new Set(["de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas", "para", "con", "y", "o", "en", "por", "que", "quien", "saber", "gano", "tienen", "tiene", "hay", "quiero", "necesito", "busco", "precio", "cuanto", "cuesta", "algun", "alguna", "quier", "quiere", "queria", "osea", "dame", "tengo", "hasta", "menos", "maximo", "catalogo", "enviame", "mandame", "ayuda", "favor"]);

/** "rotomartillos" → "rotomartillo", "codos" → "codo": raíz simple para plural en español. */
export const raiz = (p: string) => (p.length > 4 && p.endsWith("es") ? p.slice(0, -2) : p.length > 3 && p.endsWith("s") ? p.slice(0, -1) : p);

/** "Bisagra de acero 3\" (par)" → "par"; "Tornillo ... (caja 100 u.)" → "caja 100 u."; sin paréntesis → "unidad". */
export function unidadDeVenta(nombre: string): string {
  return nombre.match(/\(([^)]+)\)\s*$/)?.[1] ?? "unidad";
}

/** Distancia de edición que cuenta el cambio de dos letras seguidas como 1 error («licudaor» ↔ «licuadora»). */
function distanciaLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + costo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/**
 * ¿El texto contiene la palabra? Las palabras deben EMPEZAR una palabra del texto («tornillo» en «tornillos» sí; «martillo» en «rotomartillo» NO:
 * es otra herramienta). Las medidas y números («4l», «300») pueden ir en cualquier parte.
 */
function contiene(objetivo: string, palabra: string): boolean {
  if (/^\d/.test(palabra) || palabra.length < 3) return objetivo.includes(palabra);
  let i = objetivo.indexOf(palabra);
  while (i !== -1) {
    if (i === 0 || !/[a-z0-9]/.test(objetivo[i - 1])) return true;
    i = objetivo.indexOf(palabra, i + 1);
  }
  return false;
}

/** `tope`: errores permitidos como máximo (en nombre: 2; en categoría y descripción: 1, para que «eléctrico» no se confunda con «eléctricas» de otra categoría). */
function coincideFuzzy(palabra: string, objetivo: string, tope = 2): boolean {
  if (contiene(objetivo, palabra)) return true;
  if (palabra.length < 4) return false;
  const tokens = objetivo.split(/[^a-z0-9]+/);
  for (const t of tokens) {
    if (t.length < 4) continue;
    const maxDist = Math.min(tope, Math.max(palabra.length, t.length) >= 7 ? 2 : 1);
    if (distanciaLevenshtein(palabra, t) <= maxDist) return true;
  }
  return false;
}

function puntaje(p: Producto, palabras: string[]): number {
  const nombre = sinTildes(p.nombre);
  const categoria = sinTildes(p.categoria);
  const resto = sinTildes(`${p.marca} ${p.descripcion} ${Object.values(p.atributos ?? {}).join(" ")}`);
  return palabras.reduce((acc, w) => {
    // Una medida o número concreto en el nombre (55", 24000 BTU, 300L) pesa más que palabras genéricas ("TV", "split").
    const esMedida = /^\d{2,5}[a-z"]*$/.test(w);
    if (contiene(nombre, w)) return acc + (esMedida ? 5 : 3);
    if (contiene(categoria, w)) return acc + 2;
    if (contiene(resto, w)) return acc + (esMedida ? 2 : 1);
    if (coincideFuzzy(w, nombre)) return acc + 2.5;
    if (coincideFuzzy(w, categoria, 1)) return acc + 1.5;
    if (coincideFuzzy(w, resto, 1)) return acc + 0.8;
    return acc;
  }, 0);
}


function aEncontrado(p: Producto): ProductoEncontrado {
  return {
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
  };
}

/** «El más barato», «el más caro», «el más grande»: el cliente pide un EXTREMO; el código lo ordena por precio o tamaño (el modelo no compara). */
function pedidoDeExtremo(texto: string): { orden: "precio_min" | "precio_max" | "tamano_max"; resto: string } | null {
  const t = sinTildes(texto);
  const re = /\b(?:el |la |lo )?(mas (?:barat[oa]s?|economic[oa]s?)|mas car[oa]s?|mas grande|de mayor tamano|mayor tamano)\b/;
  const m = t.match(re);
  if (!m) return null;
  const orden = /barat|economic/.test(m[1]) ? "precio_min" : /car[oa]/.test(m[1]) ? "precio_max" : "tamano_max";
  return { orden, resto: t.replace(re, " ") };
}

/** Primer número de un atributo de tamaño de la ficha («55 pulgadas» → 55, «420 L» → 420). */
const tamanoDe = (p: Producto): number => {
  const a = p.atributos ?? {};
  for (const k of ["pantalla", "capacidad", "diametro", "cobertura", "ancho"]) {
    const n = Number(String(a[k] ?? "").replace(",", ".").match(/\d+(?:\.\d+)?/)?.[0]);
    if (Number.isFinite(n)) return n;
  }
  return -1;
};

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

/**
 * «Tengo hasta 3000», «menos de Bs 500», «máximo 1200», «presupuesto de 800»: el tope de precio que dijo el cliente, o null.
 * Solo con estas palabras clave (un «55» suelto en «televisor de 55 pulgadas» NO es presupuesto).
 */
export function extraerPresupuesto(texto: string): number | null {
  const t = sinTildes(texto).replace(/(\d)[.,](\d{3})\b/g, "$1$2");
  const m = t.match(/\b(?:hasta|menos de|maximo|no mas de|presupuesto(?: de| es de)?|tengo(?: como| unos| solo)?|con)\s+(?:bs\.?\s*)?(\d{2,6})\b(?!\s*(?:pulgadas|pulg|litros?|l\b|kg|w\b|watts?|btu|gb|cm|mm|meses|dias|anos|unidades|ventiladores|equipos))/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 50 ? n : null;
}

const RE_PIDE_SERVICIO = /\b(garantia|extendida|servicio|instalacion|mantenimiento)\b/;
const RE_PARA_EL_CALOR = /\b(para el calor|contra el calor|mucho calor|hace calor|quitar el calor|fresco|refrescar|ventilar)\b/;

const esServicioOGarantia = (p: Producto): boolean =>
  sinTildes(p.atributos?.tipo ?? "") === "servicio" || /\bgarantia extendida\b/.test(sinTildes(p.nombre));

const esCalefactor = (p: Producto): boolean => /\b(calefactor|estufa)\b/.test(sinTildes(p.nombre));

export function buscarProductos(catalogo: Producto[], texto: string, sinonimos: Record<string, string[]> = {}): ProductoEncontrado[] {
  const textoNorm = sinTildes(texto);
  const palabras = textoNorm
    .split(/[^a-z0-9"/.]+/)
    .filter((w) => w.length > 1 && !PALABRAS_VACIAS.has(w))
    .map(raiz)
    .flatMap((w) => [w, ...(sinonimos[w] ?? [])]);

  const pideServicio = RE_PIDE_SERVICIO.test(textoNorm);
  const pideParaCalor = RE_PARA_EL_CALOR.test(textoNorm);
  const catalogoFiltrado = catalogo.filter((p) => {
    if (!pideServicio && esServicioOGarantia(p)) return false;
    if (pideParaCalor && esCalefactor(p)) return false;
    return true;
  });

  const puntuados = catalogoFiltrado
    .map((p) => ({ p, puntos: puntaje(p, palabras) }))
    .filter((r) => r.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos || Number(b.p.stock > 0) - Number(a.p.stock > 0) || a.p.precio_bs - b.p.precio_bs || a.p.nombre.localeCompare(b.p.nombre));
  // Solo lo realmente relevante: al menos la mitad del puntaje del mejor resultado.
  const mejor = puntuados[0]?.puntos ?? 0;
  // Con presupuesto («hasta 3000»), solo lo que entra; si nada entra, se muestra lo más cercano para que Nova lo diga con claridad.
  const tope = extraerPresupuesto(texto);
  const relevantes = puntuados.filter((r) => r.puntos >= mejor / 2);
  if (tope !== null) {
    const dentro = relevantes
      .filter((r) => r.p.precio_bs <= tope)
      // Dentro del presupuesto: disponibles primero, luego más cercanos al tope (mejor equipo que entra) y orden determinista.
      .sort((a, b) => Number(b.p.stock > 0) - Number(a.p.stock > 0) || b.puntos - a.puntos || b.p.precio_bs - a.p.precio_bs || a.p.nombre.localeCompare(b.p.nombre));
    if (dentro.length > 0) return dentro.slice(0, 5).map(({ p }) => aEncontrado(p));
    return relevantes
      .sort((a, b) => a.p.precio_bs - b.p.precio_bs || a.p.nombre.localeCompare(b.p.nombre))
      .slice(0, 5)
      .map(({ p }) => aEncontrado(p));
  }
  return relevantes
    .slice(0, 5)
    .map(({ p }) => aEncontrado(p));
}

export const categoriasDe = (catalogo: Producto[]) => [...new Set(catalogo.map((p) => p.categoria))];

/** ¿La palabra es (casi) una palabra entera del nombre o la categoría del producto? («plan» NO es «plancha»; «licudaor» sí es «licuadora»). */
export function nombraAlProducto(p: Producto, w: string): boolean {
  const tokens = sinTildes(`${p.nombre} ${p.categoria} ${p.marca}`).split(/[^a-z0-9"/.]+/).filter(Boolean).map(raiz);
  // Con error de tipeo: misma letra inicial y largo parecido («licudaor» sí es «licuadora»; «litros» NO es «filtro»).
  return tokens.some((t) => t === w || (w.length >= 5 && t.length >= 5 && w[0] === t[0] && Math.abs(w.length - t.length) <= 2 && distanciaLevenshtein(w, t) <= (Math.max(w.length, t.length) >= 7 ? 2 : 1)));
}

/**
 * Búsqueda para mensajes con VARIOS productos («la licuadora y la lavadora»): el puntaje normal deja pasar solo a los de mayor
 * puntaje y se pierde uno de los dos. Aquí, si cada palabra clave apunta a productos distintos, se toman los mejores de cada una.
 * Si el mensaje trata de un solo producto, es la misma búsqueda de siempre.
 */
export function buscarProductosVarios(catalogo: Producto[], texto: string, sinonimos: Record<string, string[]> = {}): ProductoEncontrado[] {
  const extremo = pedidoDeExtremo(texto);
  if (extremo) {
    // Los productos que corresponden a lo que nombró (la categoría o marca), ordenados por lo que pidió.
    const claves = sinTildes(extremo.resto).split(/[^a-z0-9"/.]+/).filter((w) => w.length > 3 && !PALABRAS_VACIAS.has(w) && !/^\d+$/.test(w)).map(raiz);
    let candidatos = catalogo.filter((p) => p.stock > 0);
    for (const w of new Set(claves)) {
      const sub = candidatos.filter((p) => nombraAlProducto(p, w) || (sinonimos[w] ?? []).some((x) => nombraAlProducto(p, x)));
      if (sub.length) candidatos = sub;
    }
    const elegidos = candidatos.length < catalogo.filter((p) => p.stock > 0).length ? candidatos : [];
    if (elegidos.length) {
      const orden = extremo.orden === "precio_min" ? (a: Producto, b: Producto) => a.precio_bs - b.precio_bs : extremo.orden === "precio_max" ? (a: Producto, b: Producto) => b.precio_bs - a.precio_bs : (a: Producto, b: Producto) => tamanoDe(b) - tamanoDe(a) || b.precio_bs - a.precio_bs;
      return [...elegidos].sort(orden).slice(0, 3).map(aEncontrado);
    }
  }
  const base = buscarProductos(catalogo, texto, sinonimos);
  const palabras = sinTildes(texto)
    .split(/[^a-z0-9"/.]+/)
    // Los números sueltos (medidas, zonas, series) no nombran un producto: no forman grupos propios.
    .filter((w) => w.length > 3 && !PALABRAS_VACIAS.has(w) && !/^\d+$/.test(w))
    .map(raiz);
  const mejor = catalogo.find((p) => p.id === base[0]?.id);
  const grupos: Producto[][] = [];
  let mejorCubreTodo = !!mejor;
  for (const w of new Set(palabras)) {
    const mejores = catalogo
      .filter((p) => nombraAlProducto(p, w) || (sinonimos[w] ?? []).some((x) => nombraAlProducto(p, x)))
      .map((p) => ({ p, puntos: puntaje(p, [w, ...(sinonimos[w] ?? [])]) }))
      .sort((a, b) => b.puntos - a.puntos || Number(b.p.stock > 0) - Number(a.p.stock > 0))
      .slice(0, 2)
      .map((r) => r.p);
    if (mejores.length) {
      grupos.push(mejores);
      // Si UN solo producto responde a todas las palabras («lavadora electrolux»), es una búsqueda de un producto, no de varios.
      if (!mejor || !(nombraAlProducto(mejor, w) || (sinonimos[w] ?? []).some((x) => nombraAlProducto(mejor, x)))) mejorCubreTodo = false;
    }
  }
  if (mejorCubreTodo) return base;
  const ids = grupos.map((g) => new Set(g.map((p) => p.id)));
  const hayDistintos = grupos.length >= 2 && ids.some((a, i) => ids.some((b, j) => i < j && ![...a].some((x) => b.has(x))));
  if (!hayDistintos) return base;
  const tope = extraerPresupuesto(texto);
  const elegidos = new Map<string, Producto>();
  for (const g of grupos) for (const p of g) if (tope === null || p.precio_bs <= tope) elegidos.set(p.id, p);
  // El mejor resultado de la búsqueda normal nunca se pierde.
  if (mejor && (tope === null || mejor.precio_bs <= tope)) elegidos.set(mejor.id, mejor);
  const extra = buscarProductos([...elegidos.values()], texto, sinonimos);
  return extra.length ? extra.slice(0, 6) : base;
}
