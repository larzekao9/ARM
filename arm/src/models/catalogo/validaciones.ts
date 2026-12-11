import { limpiarTexto } from "../configuracion";
import { limpiarCategoria } from "./categorias";

/**
 * Validaciones únicas del catálogo (Fase 1 · plan-modulos-arm.md).
 * Usadas por el alta suelta, la edición de productos y la publicación del borrador.
 */

export const MAX_PRECIO_BS = 10_000_000;
export const MAX_MAYOREO = 100_000;

export const normNombreProducto = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function validarCodigoProducto(id: string): { ok: true; valor: string } | { ok: false; error: string } {
  const limpio = id.trim().toUpperCase().slice(0, 40);
  if (!/^[A-Z0-9_-]{2,40}$/.test(limpio)) {
    return { ok: false, error: "El código del producto debe tener entre 2 y 40 caracteres (letras, números, - o _)." };
  }
  return { ok: true, valor: limpio };
}

export function validarNombreProducto(nombre: string): { ok: true; valor: string } | { ok: false; error: string } {
  const limpio = limpiarTexto(nombre, 120);
  if (limpio.length < 2) return { ok: false, error: "El nombre del producto debe tener al menos 2 caracteres." };
  return { ok: true, valor: limpio };
}

export function validarCategoriaProducto(
  categoria: string,
  opciones: { permitirPorDefecto?: boolean } = {},
): { ok: true; valor: string } | { ok: false; error: string } {
  const crudo = (categoria ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!crudo && !opciones.permitirPorDefecto) return { ok: false, error: "La categoría no puede quedar vacía." };
  return { ok: true, valor: limpiarCategoria(crudo) };
}

export function validarPrecioBs(precio: number | null | undefined): { ok: true; valor: number } | { ok: false; error: string } {
  if (precio == null || !Number.isFinite(precio) || precio <= 0 || precio > MAX_PRECIO_BS) {
    return { ok: false, error: "El precio debe ser un número mayor que 0." };
  }
  return { ok: true, valor: Math.round(precio * 100) / 100 };
}

export function validarMayoreo(n: number | null | undefined, defecto = 5): { ok: true; valor: number } | { ok: false; error: string } {
  const val = n ?? defecto;
  if (!Number.isInteger(val) || val < 1 || val > MAX_MAYOREO) {
    return { ok: false, error: "El mayoreo debe ser un número entero desde 1." };
  }
  return { ok: true, valor: val };
}

export const limpiarMarcaProducto = (marca: string | undefined, defecto = "") =>
  limpiarTexto(marca ?? "", 80) || defecto;

export const limpiarDescripcionProducto = (descripcion: string | undefined) =>
  limpiarTexto(descripcion ?? "", 600);
