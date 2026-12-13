"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aplicarImportacion, leerExcel, planearImportacion, type FilaExcel } from "../casos-de-uso/excel-inventario";
import { puede } from "./permisos";
import { sesionActual } from "./sesion";

export type EstadoImportacion =
  | { paso: "inicio"; error?: string }
  | { paso: "revision"; filas: string; cambios: Array<{ id: string; nombre: string; resumen: string }>; errores: string[]; sinCambios: number }
  | { paso: "listo"; mensaje: string; errores: string[] };

async function persona() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, "inventario") || !puede(s.rol, "catalogo")) redirect("/panel");
  return s;
}

export async function revisarExcel(_: EstadoImportacion, datos: FormData): Promise<EstadoImportacion> {
  const s = await persona();
  const archivo = datos.get("archivo");
  if (!(archivo instanceof File) || archivo.size === 0) return { paso: "inicio", error: "Elija un archivo de Excel." };
  if (archivo.size > 5 * 1024 * 1024) return { paso: "inicio", error: "El archivo pesa más de 5 MB." };
  const leido = await leerExcel(await archivo.arrayBuffer());
  if (!leido.ok) return { paso: "inicio", error: leido.error };
  const plan = await planearImportacion(s.tenantId, leido.filas);
  return {
    paso: "revision",
    filas: JSON.stringify(leido.filas),
    cambios: plan.acciones.map((a) => ({ id: a.id, nombre: a.nombre, resumen: a.resumen.join(" · ") })),
    errores: plan.errores,
    sinCambios: plan.sinCambios,
  };
}

export async function aplicarExcel(_: EstadoImportacion, datos: FormData): Promise<EstadoImportacion> {
  const s = await persona();
  let filas: FilaExcel[];
  try {
    filas = JSON.parse(String(datos.get("filas") ?? ""));
    if (!Array.isArray(filas)) throw new Error();
  } catch {
    return { paso: "inicio", error: "Vuelva a elegir el archivo." };
  }
  // Lo que vuelve del navegador se valida otra vez entero; solo se admiten textos.
  filas = filas.slice(0, 2000).map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === "fila" ? Number(v) : String(v)])) as FilaExcel);
  const r = await aplicarImportacion(s.tenantId, filas, s.usuario);
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
  return { paso: "listo", mensaje: `Productos nuevos: ${r.creados}. Actualizados: ${r.actualizados}.`, errores: r.errores };
}
