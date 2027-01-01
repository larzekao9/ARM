import ExcelJS from "exceljs";
import { z } from "zod";
import { MONEDA_DEFECTO, esMoneda, monedaDe } from "@nova/comun/moneda";
import { localDelNegocio } from "../models/datos";
import type { OpcionesLlamadaNova } from "../services/plataforma-nova";
import {
  MAX_FILAS,
  explorarExcel,
  filaLeidaAFilaExcel,
  leerExcel,
  matrizDeHoja,
  solicitarRecetaNova,
  type ClaveColumna,
  type ExploracionExcel,
  type FilaExcel,
} from "./excel-inventario";
import { CAMPOS_ELEGIBLES, ajustarReceta, aplicarReceta, esFilaDeGrupo, preguntaDeCambio, rangoDePrecios, revisarReceta, type CampoReceta, type Celda, type Receta } from "./receta-lista";

/**
 * Decide cómo leer la lista que trae el negocio. Si los títulos dicen todo, entra directo.
 * Si no, la IA propone qué es cada columna y una persona lo confirma. Los datos los copia siempre el código.
 */
export type ListaEntendida = {
  hojas: string[];
  hojaActiva: string;
  receta: Receta;
  /** Quién propuso la lectura: la IA o los títulos del archivo. */
  fuente: "ia" | "titulos";
  aviso: string | null;
  /** El archivo menciona dólares: no se puede seguir sin decir en qué moneda están los precios. */
  pistaDolar: boolean;
  columnas: number[];
  /** Moneda en la que vende el negocio. */
  monedaNegocio: string;
  /** Precio menor y mayor; `parecenOtraMoneda` si no cuadran con la moneda del negocio. */
  rango: ReturnType<typeof rangoDePrecios>;
  /** Primeras filas, recortadas, para mostrar títulos y ejemplos. */
  muestra: Celda[][];
};

const SIN_RECONOCER = "No pudimos reconocer su lista. Díganos qué hay en cada columna.";
const DOLAR = /(us\$|\$us|\busd\b|d[oó]lar)/i;
const CAMPO_DE: Record<ClaveColumna, CampoReceta> = {
  codigo: "codigo", nombre: "nombre", categoria: "categoria", marca: "marca", descripcion: "descripcion",
  precio: "precio", stock: "stock", stockMinimo: "stock_minimo", mayoreo: "mayoreo", visible: "visible",
};

export const schemaReceta = z
  .object({
    tituloDesde: z.number().int().min(0).max(MAX_FILAS),
    tituloHasta: z.number().int().min(0).max(MAX_FILAS),
    primeraFila: z.number().int().min(1).max(MAX_FILAS + 50),
    columnas: z
      .array(z.object({ indice: z.number().int().min(1), campo: z.enum(CAMPOS_ELEGIBLES), variante: z.string().max(40).nullable() }).strict())
      .max(60),
    filasDeCategoria: z.boolean(),
    moneda: z.string().refine((m) => m === "desconocida" || m === "BOB" || esMoneda(m)),
  })
  .strict();

async function abrirHoja(bytes: ArrayBuffer, nombre: string): Promise<ExcelJS.Worksheet | null> {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(bytes);
  return libro.getWorksheet(nombre) ?? null;
}

function mencionaDolares(hoja: ExcelJS.Worksheet, matriz: Celda[][]): boolean {
  if (matriz.slice(0, 20).some((f) => f.some((c) => typeof c === "string" && DOLAR.test(c)))) return true;
  for (let r = 1; r <= Math.min(hoja.rowCount, 20); r++) {
    let si = false;
    hoja.getRow(r).eachCell((c) => {
      if (typeof c.value === "number" && /usd|us\$|\$us|\[\$\$/i.test(c.numFmt ?? "")) si = true;
    });
    if (si) return true;
  }
  return false;
}

/** Lo que se sabe solo por los títulos: punto de partida cuando la IA no ayuda. */
function recetaDeTitulos(exp: ExploracionExcel, matriz: Celda[][]): Receta {
  const sinTitulos = Object.keys(exp.mapaSugerido).length === 0 && Object.keys(exp.ambiguedades).length === 0;
  const titulo = sinTitulos ? 0 : exp.filaTitulos;
  const primera = matriz.findIndex((f, i) => i >= titulo && f.length > 0 && !esFilaDeGrupo(f));
  return {
    tituloDesde: titulo,
    tituloHasta: titulo,
    primeraFila: titulo ? titulo + 1 : Math.max(0, primera) + 1,
    columnas: exp.columnas.map((c) => ({
      indice: c.indice,
      campo: exp.mapaSugerido[c.indice] ? CAMPO_DE[exp.mapaSugerido[c.indice]] : "ignorar",
      variante: null,
    })),
    filasDeCategoria: matriz.slice(titulo).some(esFilaDeGrupo),
    moneda: "desconocida",
  };
}

export const cambioValido = (c: number | null): boolean => c !== null && c >= 0.0001 && c <= 1_000_000;

export type ResultadoEntender =
  | { ok: false; error: string }
  | { ok: true; directo: true; filas: FilaExcel[] }
  | { ok: true; directo: false; lista: ListaEntendida };

export async function entenderLista(
  tenantId: string,
  bytes: ArrayBuffer,
  opciones: { hoja?: string; corregir?: boolean; nova?: OpcionesLlamadaNova } = {},
): Promise<ResultadoEntender> {
  const exp = await explorarExcel(bytes, { hoja: opciones.hoja });
  if (!exp.ok) return exp;
  const hoja = await abrirHoja(bytes, exp.hojaActiva);
  if (!hoja) return { ok: false, error: "El archivo no tiene hojas con datos." };
  if (hoja.actualRowCount > MAX_FILAS + 50) return { ok: false, error: `El archivo tiene demasiadas filas (máximo ${MAX_FILAS}).` };

  const matriz = matrizDeHoja(hoja);
  const { moneda: monedaNegocio } = await localDelNegocio(tenantId);
  const pistaDolar = monedaNegocio !== "USD" && mencionaDolares(hoja, matriz);
  const porTitulos = ajustarReceta(recetaDeTitulos(exp, matriz), matriz);
  const numeraRenglones = Object.values(exp.mapaSugerido).includes("codigo") && !porTitulos.columnas.some((c) => c.campo === "codigo");
  const hayColumnaSinReconocer = exp.columnas.some((c) => !c.sugerida && c.ejemplos.length > 0);

  if (!opciones.corregir && !exp.necesitaMapeo && !porTitulos.filasDeCategoria && !hayColumnaSinReconocer && !rangoDePrecios(porTitulos, matriz, monedaNegocio)?.parecenOtraMoneda && !numeraRenglones && !pistaDolar) {
    const leido = await leerExcel(bytes, { hoja: exp.hojaActiva, filaTitulos: exp.filaTitulos, mapa: exp.mapaSugerido });
    return leido.ok ? { ok: true, directo: true, filas: leido.filas } : leido;
  }

  let receta = porTitulos;
  let fuente: ListaEntendida["fuente"] = "titulos";
  let aviso: string | null = null;
  if (!opciones.corregir) {
    const ia = await solicitarRecetaNova(tenantId, matriz, opciones.nova);
    if (ia.receta) {
      receta = ia.receta;
      fuente = "ia";
    }
    if (!ia.ok) aviso = ia.receta ? ia.error : SIN_RECONOCER;
  }
  // Cada columna con datos aparece en pantalla, también las que no se usarán. Las vacías solo estorban.
  const columnas = exp.columnas
    .map((c) => c.indice)
    .filter((i) => matriz.slice(receta.primeraFila - 1).some((f) => f[i - 1] !== null && f[i - 1] !== undefined));
  const puestas = new Set(receta.columnas.map((c) => c.indice));
  // La IA solo acierta la moneda si está escrita. Si dice la del negocio pero los precios o el texto no cuadran, decide una persona.
  const leida = receta.moneda === "desconocida" ? "desconocida" : monedaDe(receta.moneda).codigo;
  const noCuadra = pistaDolar || Boolean(rangoDePrecios(receta, matriz, monedaNegocio)?.parecenOtraMoneda);
  const monedaLeida = leida === monedaNegocio && noCuadra ? "desconocida" : leida;
  receta = {
    ...receta,
    columnas: [
      ...receta.columnas.filter((c) => columnas.includes(c.indice)),
      ...columnas.filter((i) => !puestas.has(i)).map((indice) => ({ indice, campo: "ignorar" as const, variante: null })),
    ].sort((a, b) => a.indice - b.indice),
    moneda: monedaLeida,
  };
  return {
    ok: true,
    directo: false,
    lista: {
      hojas: exp.hojas,
      hojaActiva: exp.hojaActiva,
      receta,
      fuente,
      aviso,
      pistaDolar,
      columnas,
      monedaNegocio,
      rango: rangoDePrecios(receta, matriz, monedaNegocio),
      muestra: matriz.slice(0, 40).map((f) => f.map((c) => (typeof c === "string" ? c.slice(0, 60) : c))),
    },
  };
}

/** Lee el archivo otra vez en el servidor con lo que confirmó la persona. */
export async function leerConReceta(
  bytes: ArrayBuffer,
  hojaNombre: string,
  receta: Receta,
  cambio: number | null,
  monedaNegocio = MONEDA_DEFECTO,
): Promise<{ ok: true; filas: FilaExcel[] } | { ok: false; error: string }> {
  let hoja: ExcelJS.Worksheet | null;
  try {
    hoja = await abrirHoja(bytes, hojaNombre);
  } catch {
    hoja = null;
  }
  if (!hoja) return { ok: false, error: "No se pudo abrir el archivo. Vuelva a elegirlo." };
  const matriz = matrizDeHoja(hoja);
  const motivo = revisarReceta(receta, matriz);
  if (motivo) return { ok: false, error: motivo };
  const sinDecir = receta.moneda === "desconocida";
  if (sinDecir && ((monedaNegocio !== "USD" && mencionaDolares(hoja, matriz)) || rangoDePrecios(receta, matriz, monedaNegocio)?.parecenOtraMoneda)) {
    return { ok: false, error: "Elija en qué moneda están los precios." };
  }
  const deLista = sinDecir ? monedaNegocio : monedaDe(receta.moneda).codigo;
  let factor = 1;
  if (deLista !== monedaNegocio) {
    if (!cambioValido(cambio)) return { ok: false, error: preguntaDeCambio(deLista, monedaNegocio).texto };
    factor = preguntaDeCambio(deLista, monedaNegocio).factor(cambio!);
  }
  const filas = aplicarReceta(matriz, receta, { cambio: factor, decimales: monedaDe(monedaNegocio).decimales }).map(filaLeidaAFilaExcel);
  if (filas.length === 0) return { ok: false, error: "No encontramos productos con esas columnas." };
  if (filas.length > MAX_FILAS) return { ok: false, error: `La lista trae ${filas.length} productos; el máximo es ${MAX_FILAS}.` };
  return { ok: true, filas };
}
