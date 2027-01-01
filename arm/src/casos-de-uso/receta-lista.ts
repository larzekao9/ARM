import { monedaDe } from "@nova/comun/moneda";
import { leerNumero } from "@nova/comun/numeros";

/**
 * La IA describe la FORMA de la lista (qué hay en cada columna). Este código, y solo él, copia los datos.
 * Función pura: recibe la hoja como texto o número y la receta ya validada.
 */
export const CAMPOS_RECETA = [
  "codigo", "nombre", "categoria", "marca", "descripcion", "precio", "stock", "stock_minimo",
  "precio_por_variante", "stock_por_variante", "ignorar",
] as const;
/** Además de lo que reconoce la IA, la persona puede elegir estos dos. */
export const CAMPOS_ELEGIBLES = [...CAMPOS_RECETA, "mayoreo", "visible"] as const;
export type CampoReceta = (typeof CAMPOS_ELEGIBLES)[number];

export type Receta = {
  /** Filas de títulos (1 = primera). `0,0` si la lista no trae títulos. */
  tituloDesde: number;
  tituloHasta: number;
  primeraFila: number;
  columnas: Array<{ indice: number; campo: CampoReceta; variante: string | null }>;
  /** Una fila con una sola celda de texto es el título de un grupo: «HERRAMIENTAS». */
  filasDeCategoria: boolean;
  /** Código de la moneda en que está escrita la lista (`Bs`, `COP`, `USD`…) o `desconocida`. */
  moneda: string;
};

export type Celda = string | number | null;
export type FilaLeida = {
  fila: number; codigo?: string; nombre?: string; categoria?: string; marca?: string; descripcion?: string;
  precio?: string; stock?: string; stockMinimo?: string; mayoreo?: string; visible?: string; dudas?: Array<{ campo: "precio"; original: string; leido: number }>;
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
  for (const c of ["codigo", "categoria", "marca", "stock", "stock_minimo", "mayoreo", "visible"] as const) if (cuantas(c) > 1) return `Hay más de una columna de ${c.replace("_", " ")}.`;
  if (cuantas("precio") && cuantas("precio_por_variante")) return "Hay precio único y precio por variante a la vez.";
  if (cuantas("stock") && cuantas("stock_por_variante")) return "Hay stock único y stock por variante a la vez.";
  if (cuantas("precio_por_variante") && cuantas("stock_por_variante")) return "No se puede leer precio y stock por variante a la vez.";
  if (r.primeraFila < 1 || r.primeraFila > filas.length || r.primeraFila <= r.tituloHasta) return "No se encontró dónde empiezan los productos.";
  return null;
}

/** «$us 45», «USD 45» o «45 $»: la moneda ya la eligió la persona; aquí solo importa el número. */
const sinMoneda = (c: Celda): Celda =>
  typeof c === "string" ? c.replace(/^\s*(?:us\$|\$us|\$b|usd|\$)\.?\s*|\s*(?:us\$|\$us|\$b|usd|\$)\.?\s*$/gi, "") : c;

const texto = (c: Celda | undefined) => (c === null || c === undefined ? "" : String(c).replace(/\s+/g, " ").trim());

function leerPrecio(c: Celda, f: FilaLeida, cambio: number, decimales: number): string {
  const n = leerNumero(sinMoneda(c) as string | number);
  if (!n) return texto(c);
  if (n.dudoso) (f.dudas ??= []).push({ campo: "precio", original: texto(c), leido: cambio === 1 ? n.valor : Math.round(n.valor * cambio * 100) / 100 });
  // Un número de Excel con 3 decimales no son miles: con 4 decimales el lector de precios lo rechaza con aviso.
  if (typeof c === "number" && n.dudoso) return c.toFixed(4);
  return cambio === 1 ? String(n.valor) : (Math.round(n.valor * cambio * 10 ** decimales) / 10 ** decimales).toFixed(decimales);
}

const entero = (c: Celda) => {
  if (typeof c === "number" && !Number.isInteger(c)) return c.toFixed(4);
  const n = leerNumero(c as string | number);
  return n ? String(n.valor) : texto(c);
};

export function aplicarReceta(filas: Celda[][], r: Receta, opciones: { cambio?: number; decimales?: number } = {}): FilaLeida[] {
  const cambio = opciones.cambio ?? 1;
  const decimales = opciones.decimales ?? 2;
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
    if (r.filasDeCategoria && esFilaDeGrupo(fila)) {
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
    const mayoreo = de("mayoreo")[0];
    if (mayoreo && texto(v(mayoreo.indice))) base.mayoreo = entero(v(mayoreo.indice));
    const visible = de("visible")[0];
    if (visible && texto(v(visible.indice))) base.visible = texto(v(visible.indice));

    const poner = (f: FilaLeida, precio: Celda, stock: Celda) => {
      if (texto(precio)) f.precio = leerPrecio(precio, f, cambio, decimales);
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

/** Título de una columna según la receta, y hasta tres ejemplos reales. */
export function describirColumna(filas: Celda[][], r: Receta, indice: number): { titulo: string; ejemplos: string[] } {
  const partes: string[] = [];
  for (let i = Math.max(1, r.tituloDesde); r.tituloDesde > 0 && i <= r.tituloHasta; i++) {
    const t = texto(filas[i - 1]?.[indice - 1]);
    if (t && !partes.includes(t)) partes.push(t);
  }
  const ejemplos: string[] = [];
  for (let i = r.primeraFila - 1; i < filas.length && ejemplos.length < 3; i++) {
    const t = texto(filas[i]?.[indice - 1]);
    if (t && !esFilaDeGrupo(filas[i])) ejemplos.push(t);
  }
  return { titulo: partes.join(" ") || `Columna ${letraDeColumna(indice)}`, ejemplos };
}

export function letraDeColumna(indice: number): string {
  let n = indice;
  let res = "";
  while (n > 0) {
    res = String.fromCharCode(65 + ((n - 1) % 26)) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res || "A";
}

/** Una sola celda con texto que no es un número: «HERRAMIENTAS». */
export function esFilaDeGrupo(fila: Celda[] | undefined): boolean {
  const llenas = (fila ?? []).filter((c) => texto(c));
  return llenas.length === 1 && typeof llenas[0] === "string" && !leerNumero(llenas[0]);
}

/**
 * «ITEM 1, 2, 3…» cuenta renglones, no identifica productos: usado como código, la lista de otro
 * proveedor pisaría los productos 1, 2 y 3. Si el título dice código, SKU o referencia, se respeta.
 */
function sinNumeracion(r: Receta, filas: Celda[][]): Receta["columnas"] {
  return r.columnas.map((c) => {
    if (c.campo !== "codigo" || /c[oó]d|sku|ref/i.test(describirColumna(filas, r, c.indice).titulo)) return c;
    const valores = filas.slice(r.primeraFila - 1).map((f) => texto(f[c.indice - 1])).filter(Boolean);
    return valores.length > 0 && valores.every((v, i) => Number(v) === i + 1) ? { ...c, campo: "ignorar" as const } : c;
  });
}

/**
 * Los sistemas exportan el mismo dato varias veces: «PR_LLAVE», «CODIGO BARRAS» y «REFERENCIA» iguales,
 * o dos listas de precios idénticas. Si dicen lo mismo en todas las filas, basta la primera.
 * Entre códigos distintos queda el que menos se repite. Dos precios distintos los decide una persona.
 */
function sinRepetidas(columnas: Receta["columnas"], r: Receta, filas: Celda[][]): Receta["columnas"] {
  const datos = filas.slice(r.primeraFila - 1);
  const valores = (i: number) => datos.map((f) => texto(f[i - 1]));
  const quitar = new Set<number>();
  for (const campo of ["codigo", "precio", "stock", "categoria", "marca"] as const) {
    const grupo = columnas.filter((c) => c.campo === campo);
    if (grupo.length < 2) continue;
    const leidas = grupo.map((c) => ({ indice: c.indice, v: valores(c.indice) }));
    for (const [n, a] of leidas.entries()) {
      const vacia = a.v.every((x) => !x);
      if (vacia || leidas.slice(0, n).some((b) => !quitar.has(b.indice) && b.v.every((x, i) => x === a.v[i]))) quitar.add(a.indice);
    }
    const quedan = leidas.filter((x) => !quitar.has(x.indice));
    if (campo === "codigo" && quedan.length > 1) {
      const distintos = (x: { v: string[] }) => new Set(x.v.filter(Boolean)).size;
      const mejor = quedan.reduce((a, b) => (distintos(b) > distintos(a) ? b : a));
      for (const x of quedan) if (x !== mejor) quitar.add(x.indice);
    }
  }
  const siNo = (i: number) => {
    const v = valores(i).filter(Boolean);
    return v.length > 0 && v.every((x) => /^(s[ií]|no)$/i.test(x));
  };
  const hayVisible = columnas.some((c) => c.campo === "visible");
  return columnas.map((c) => {
    if (quitar.has(c.indice)) return { ...c, campo: "ignorar" as const };
    const esWeb = c.campo === "ignorar" && !hayVisible && /\bweb\b|visible|publicad/i.test(describirColumna(filas, r, c.indice).titulo) && siNo(c.indice);
    return esWeb ? { ...c, campo: "visible" as const } : c;
  });
}

/**
 * Cómo pasar de la moneda de la lista a la del negocio. Se pregunta siempre por el número cómodo:
 * «¿cuántos pesos hacen 1 boliviano?» y no «¿cuántos bolivianos vale 1 peso?».
 */
export function preguntaDeCambio(lista: string, negocio: string): { texto: string; factor: (cambio: number) => number } {
  const a = monedaDe(lista), b = monedaDe(negocio);
  return a.escala > b.escala
    ? { texto: `¿Cuántos ${a.nombre.toLowerCase()} equivalen a 1 ${b.simbolo} (${b.nombre.toLowerCase()})?`, factor: (c) => 1 / c }
    : { texto: `¿Cuántos ${b.nombre.toLowerCase()} vale 1 ${a.simbolo} (${a.nombre.toLowerCase()})?`, factor: (c) => c };
}

/** Menor y mayor precio de la lista, tal como están escritos. */
export function rangoDePrecios(r: Receta, filas: Celda[][], monedaNegocio?: string): { min: number; max: number; parecenOtraMoneda: boolean } | null {
  const cols = r.columnas.filter((c) => c.campo === "precio" || c.campo === "precio_por_variante").map((c) => c.indice);
  const v = filas
    .slice(r.primeraFila - 1)
    .flatMap((f) => cols.map((i) => leerNumero(sinMoneda(f[i - 1] ?? null) as string | number)?.valor ?? 0))
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  if (v.length === 0) return null;
  const { escala } = monedaDe(monedaNegocio);
  const mediana = v[Math.floor(v.length / 2)];
  // En bolivianos, soles o dólares: nada baja de 1.000, lo habitual pasa de 5.000 y casi todo termina en cientos.
  const muyAltos = escala < 20 && v[0] >= 1000 && mediana >= 5000 && v.filter((n) => n % 100 === 0).length >= v.length * 0.9;
  // En pesos o guaraníes: lo habitual no llega ni a lo que cuesta un caramelo.
  const muyBajos = escala >= 100 && mediana < escala;
  const parecenOtraMoneda = v.length >= 5 && (muyAltos || muyBajos);
  return { min: v[0], max: v[v.length - 1], parecenOtraMoneda };
}

/**
 * La IA propone; las filas mandan. Corrige lo que se comprueba mirando la hoja: títulos contados como
 * producto, productos que quedaron antes de la primera fila y filas de grupo no marcadas.
 */
export function ajustarReceta(r: Receta, filas: Celda[][]): Receta {
  const precios = r.columnas.filter((c) => c.campo === "precio" || c.campo === "precio_por_variante").map((c) => c.indice);
  if (precios.length === 0) return r;
  const celdas = (i: number) => precios.map((p) => filas[i - 1]?.[p - 1] ?? null).filter((c) => texto(c));
  const conPrecio = (i: number) => celdas(i).some((c) => leerNumero(sinMoneda(c) as string | number));
  let { tituloDesde, tituloHasta, primeraFila } = r;

  const esTitulo = (i: number) => celdas(i).length > 0 && !conPrecio(i) && !esFilaDeGrupo(filas[i - 1]);
  while (primeraFila < filas.length && esTitulo(primeraFila) && [1, 2, 3, 4].some((n) => conPrecio(primeraFila + n))) {
    tituloHasta = primeraFila;
    if (tituloDesde === 0) tituloDesde = primeraFila;
    primeraFila++;
  }
  for (let i = tituloHasta + 1; i < primeraFila; i++) {
    if (!conPrecio(i)) continue;
    primeraFila = i > tituloHasta + 1 && esFilaDeGrupo(filas[i - 2]) ? i - 1 : i;
  }
  const corregida = { ...r, tituloDesde, tituloHasta, primeraFila };
  return { ...corregida, columnas: sinRepetidas(sinNumeracion(corregida, filas), corregida, filas), filasDeCategoria: r.filasDeCategoria || filas.slice(primeraFila - 1).some(esFilaDeGrupo) };
}
