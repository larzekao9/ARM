"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { leerNumero } from "@nova/comun/numeros";
import {
  MAX_BYTES_EXCEL,
  MAX_FILAS,
  aLibroXlsx,
  aplicarImportacion,
  planearImportacion,
  type FilaExcel,
  type PlanImportacion,
} from "../casos-de-uso/excel-inventario";
import { entenderLista, leerConReceta, schemaReceta, type ListaEntendida } from "../casos-de-uso/entender-lista";
import { revisarTopeProductos } from "../models/plataforma";
import { localDelNegocio } from "../models/datos";
import { puede, puedeEscribir } from "./permisos";
import { sesionActual } from "./sesion";

const textoCorto = z.string().max(1000).optional();
const schemaFilaExcel = z
  .object({
    fila: z.number().int().min(1).max(1_000_000),
    codigo: textoCorto,
    nombre: textoCorto,
    categoria: textoCorto,
    marca: textoCorto,
    descripcion: textoCorto,
    precio: textoCorto,
    stock: textoCorto,
    stockMinimo: textoCorto,
    mayoreo: textoCorto,
    visible: textoCorto,
    dudas: z
      .array(
        z.object({
          campo: z.literal("precio"),
          original: z.string().max(200),
          leido: z.number().finite(),
        }),
      )
      .max(5)
      .optional(),
  })
  .strict();

const schemaFilas = z.array(schemaFilaExcel).max(MAX_FILAS);
const schemaCategorias = z.record(z.string().max(120), z.string().max(120));

async function persona() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, "inventario") || !puede(s.rol, "catalogo")) redirect("/panel");
  if (!puedeEscribir(s.rol)) {
    redirect(`/panel/catalogo?aviso=${encodeURIComponent("Está en modo de solo lectura.")}`);
  }
  return s;
}

function validarArchivo(archivo: FormDataEntryValue | null): { ok: true; file: File } | { ok: false; error: string } {
  if (!(archivo instanceof File) || archivo.size === 0) {
    return { ok: false, error: "Elija un archivo de Excel (.xlsx) o CSV (.csv)." };
  }
  const nombre = archivo.name.toLowerCase();
  if (nombre.endsWith(".xls")) {
    return { ok: false, error: "Ábralo en Excel y guárdelo como .xlsx." };
  }
  if (!nombre.endsWith(".xlsx") && !nombre.endsWith(".csv")) {
    return { ok: false, error: "Solo se aceptan archivos .xlsx o .csv." };
  }
  if (archivo.size > MAX_BYTES_EXCEL) {
    return { ok: false, error: "El archivo pesa más de 5 MB." };
  }
  return { ok: true, file: archivo };
}

/** El tope del plan se dice al revisar, no después de confirmar. */
async function conTope(tenantId: string, plan: PlanImportacion): Promise<PlanConTope> {
  const nuevos = plan.acciones.filter((a) => a.nuevo).length;
  const r = await revisarTopeProductos(tenantId, nuevos);
  return { ...plan, tope: r.ok ? null : `${r.error} Esta lista agrega ${nuevos}.` };
}
export type PlanConTope = PlanImportacion & { tope: string | null };
const schemaSinStock = z.enum(["disponible", "cero"]).optional().catch(undefined);

export type ResultadoExplorar =
  | { ok: false; error: string }
  | { ok: true; paso: "entender"; lista: ListaEntendida }
  | { ok: true; paso: "revisar"; filas: FilaExcel[]; plan: PlanConTope };

const ERROR_ABRIR = "No se pudo abrir el archivo. Ábralo en Excel y guárdelo como .xlsx.";

export async function explorarArchivoExcel(datos: FormData): Promise<ResultadoExplorar> {
  const s = await persona();
  const v = validarArchivo(datos.get("archivo"));
  if (!v.ok) return v;
  const hoja = String(datos.get("hoja") ?? "").trim() || undefined;

  let bytes: ArrayBuffer;
  try {
    bytes = await aLibroXlsx(await v.file.arrayBuffer(), v.file.name);
  } catch {
    return { ok: false, error: ERROR_ABRIR };
  }
  const r = await entenderLista(s.tenantId, bytes, { hoja, corregir: datos.get("corregir") === "1" });
  if (!r.ok) return r;
  if (!r.directo) return { ok: true, paso: "entender", lista: r.lista };
  return { ok: true, paso: "revisar", filas: r.filas, plan: await conTope(s.tenantId, await planearImportacion(s.tenantId, r.filas)) };
}

export type ResultadoRevisarReceta =
  | { ok: false; error: string }
  | { ok: true; filas: FilaExcel[]; plan: PlanConTope };

/** La persona confirmó o corrigió qué hay en cada columna: se vuelve a leer el archivo, no lo que diga el navegador. */
export async function revisarArchivoConReceta(datos: FormData): Promise<ResultadoRevisarReceta> {
  const s = await persona();
  const v = validarArchivo(datos.get("archivo"));
  if (!v.ok) return v;
  let cruda: unknown;
  try {
    cruda = JSON.parse(String(datos.get("receta") ?? ""));
  } catch {
    cruda = null;
  }
  const receta = schemaReceta.safeParse(cruda);
  if (!receta.success) return { ok: false, error: "No se pudo leer lo que eligió para cada columna." };
  const textoCambio = String(datos.get("cambio") ?? "").trim();
  const cambio = textoCambio ? (leerNumero(textoCambio)?.valor ?? null) : null;

  let bytes: ArrayBuffer;
  try {
    bytes = await aLibroXlsx(await v.file.arrayBuffer(), v.file.name);
  } catch {
    return { ok: false, error: ERROR_ABRIR };
  }
  const leido = await leerConReceta(bytes, String(datos.get("hoja") ?? ""), receta.data, cambio, (await localDelNegocio(s.tenantId)).moneda);
  if (!leido.ok) return leido;
  return { ok: true, filas: leido.filas, plan: await conTope(s.tenantId, await planearImportacion(s.tenantId, leido.filas)) };
}

export async function recalcularPlanExcel(entrada: {
  filas: unknown;
  categorias?: unknown;
  mantenerStock?: boolean;
  sinStock?: unknown;
}): Promise<{ ok: true; plan: PlanConTope } | { ok: false; error: string }> {
  const s = await persona();
  const f = schemaFilas.safeParse(entrada.filas);
  if (!f.success) return { ok: false, error: "Los datos de la lista no son válidos. Vuelva a subir el archivo." };
  const cats = entrada.categorias ? schemaCategorias.safeParse(entrada.categorias) : { success: true as const, data: {} };
  if (!cats.success) return { ok: false, error: "Categorías inválidas." };

  const plan = await planearImportacion(s.tenantId, f.data, {
    categorias: cats.data,
    mantenerStock: Boolean(entrada.mantenerStock),
    sinStock: schemaSinStock.parse(entrada.sinStock),
  });
  return { ok: true, plan: await conTope(s.tenantId, plan) };
}

export type ResultadoAplicarPanel =
  | { ok: true; creados: number; actualizados: number }
  | { ok: false; error: string; cambioDetectado?: boolean; planNuevo?: PlanConTope };

export async function aplicarImportacionPanel(entrada: {
  filas: unknown;
  omitirConError?: boolean;
  mantenerStock?: boolean;
  categorias?: unknown;
  huella: string;
  preciosRevisados?: boolean;
  sinStock?: unknown;
}): Promise<ResultadoAplicarPanel> {
  const s = await persona();
  const f = schemaFilas.safeParse(entrada.filas);
  if (!f.success) return { ok: false, error: "Los datos de la lista no son válidos. Vuelva a subir el archivo." };
  const cats = entrada.categorias ? schemaCategorias.safeParse(entrada.categorias) : { success: true as const, data: {} };
  if (!cats.success) return { ok: false, error: "Categorías inválidas." };

  const r = await aplicarImportacion(s.tenantId, f.data, s.usuario, {
    omitirConError: Boolean(entrada.omitirConError),
    mantenerStock: Boolean(entrada.mantenerStock),
    categorias: cats.data,
    huella: String(entrada.huella ?? ""),
    preciosRevisados: Boolean(entrada.preciosRevisados),
    sinStock: schemaSinStock.parse(entrada.sinStock),
  });

  if (r.cambioDetectado) {
    const planNuevo = await planearImportacion(s.tenantId, f.data, {
      categorias: cats.data,
      mantenerStock: Boolean(entrada.mantenerStock),
      sinStock: schemaSinStock.parse(entrada.sinStock),
    });
    return { ok: false, error: r.errores[0] ?? "Los datos cambiaron.", cambioDetectado: true, planNuevo: await conTope(s.tenantId, planNuevo) };
  }

  if (r.errores.length > 0) {
    return { ok: false, error: r.errores[0] };
  }

  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
  revalidatePath("/panel");
  return { ok: true, creados: r.creados, actualizados: r.actualizados };
}
