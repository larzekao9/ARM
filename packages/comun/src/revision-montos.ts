/**
 * Reglas puras de revisión de montos y motivos (sin acceso a base de datos).
 * Los umbrales son criterios iniciales y viven aquí con nombre explícito.
 */

import { formatearMonto, monedaDe } from "./moneda";

export const MIN_COTIZACIONES_HISTORIAL = 5;
export const FACTOR_ENVIO_ALTO = 3;
export const FACTOR_ENVIO_BAJO = 1 / 3;
export const ENVIO_ALTO_SIN_HISTORIAL_BS = 100;
export const FRACCION_ENVIO_SOBRE_SUBTOTAL = 0.5;
export const FRACCION_CAMBIO_PRECIO = 0.3;
export const FRACCION_DESCUENTO_ALTO = 0.3;
export const MIN_SIMILARES_PRECIO_NUEVO = 4;
export const FACTOR_PRECIO_NUEVO_ALTO = 20;
export const FACTOR_PRECIO_NUEVO_BAJO = 1 / 20;
export const MOTIVO_MIN_CARACTERES = 5;
export const MOTIVO_MIN_LETRAS = 3;

export const MOTIVOS_RECHAZO_PAGO = [
  "El monto no coincide",
  "No llegó al banco",
  "Operación repetida",
  "Imagen ilegible",
] as const;

export const MOTIVOS_RECHAZO_DEVOLUCION = [
  "Fuera de plazo",
  "Producto usado",
  "Falta el empaque",
] as const;

function mediana(valores: number[]): number {
  const ordenados = [...valores].sort((a, b) => a - b);
  const mitad = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 === 0
    ? (ordenados[mitad - 1] + ordenados[mitad]) / 2
    : ordenados[mitad];
}


export function alertaEnvio(p: {
  costoBs: number;
  costoRealBs: number | null;
  subtotalBs: number;
  recientes: number[];
}, moneda?: string | null): string | null {
  const fmtBs = (n: number) => formatearMonto(n, moneda);
  const { costoBs, costoRealBs, subtotalBs, recientes } = p;
  if (!Number.isFinite(costoBs) || costoBs < 0) return null;

  if (costoBs === 0) {
    return `El costo de envío es ${fmtBs(0)}. Confirme si el envío será gratis para el cliente.`;
  }

  if (costoRealBs !== null && Number.isFinite(costoRealBs) && costoRealBs > costoBs) {
    return `El costo real (${fmtBs(costoRealBs)}) es mayor a lo que cobrará al cliente (${fmtBs(costoBs)}).`;
  }

  const validos = recientes.filter((v) => Number.isFinite(v) && v > 0);
  if (validos.length >= MIN_COTIZACIONES_HISTORIAL) {
    const med = mediana(validos);
    if (costoBs > med * FACTOR_ENVIO_ALTO) {
      return `Este envío (${fmtBs(costoBs)}) es más del triple de su tarifa habitual (${fmtBs(med)}). Revise si sobró un cero.`;
    }
    if (costoBs < med * FACTOR_ENVIO_BAJO) {
      return `Este envío (${fmtBs(costoBs)}) es menos de un tercio de su tarifa habitual (${fmtBs(med)}). Revise el monto.`;
    }
  } else {
    const limite = ENVIO_ALTO_SIN_HISTORIAL_BS * monedaDe(moneda).escala;
    if (costoBs > limite) {
      return `Este envío (${fmtBs(costoBs)}) supera ${fmtBs(limite)}. Confirme que el monto es correcto.`;
    }
    if (subtotalBs > 0 && costoBs > subtotalBs * FRACCION_ENVIO_SOBRE_SUBTOTAL) {
      return `El envío (${fmtBs(costoBs)}) supera la mitad del pedido (${fmtBs(subtotalBs)}). Confirme que el monto es correcto.`;
    }
  }

  return null;
}

export function alertaPrecio(p: { antesBs: number; despuesBs: number }, moneda?: string | null): string | null {
  const fmtBs = (n: number) => formatearMonto(n, moneda);
  const { antesBs, despuesBs } = p;
  if (!Number.isFinite(antesBs) || !Number.isFinite(despuesBs) || antesBs <= 0) return null;
  const proporcion = Math.abs(despuesBs - antesBs) / antesBs;
  if (proporcion <= FRACCION_CAMBIO_PRECIO) return null;
  const pct = Math.round(proporcion * 100);
  const sentido = despuesBs > antesBs ? "sube" : "baja";
  return `El precio ${sentido} un ${pct}% (de ${fmtBs(antesBs)} a ${fmtBs(despuesBs)}). Revise si falta o sobra un dígito.`;
}

export function alertaPrecioNuevo(p: { precioBs: number; similares: number[] }, moneda?: string | null): string | null {
  const fmtBs = (n: number) => formatearMonto(n, moneda);
  const { precioBs, similares } = p;
  if (!Number.isFinite(precioBs) || precioBs <= 0) return null;
  const validos = similares.filter((v) => Number.isFinite(v) && v > 0);
  if (validos.length < MIN_SIMILARES_PRECIO_NUEVO) return null;
  const med = mediana(validos);
  if (med <= 0) return null;
  if (precioBs > med * FACTOR_PRECIO_NUEVO_ALTO) {
    return `Este precio (${fmtBs(precioBs)}) es más de ${FACTOR_PRECIO_NUEVO_ALTO} veces el precio habitual de la categoría (${fmtBs(med)}). Revise si sobró un cero.`;
  }
  if (precioBs < med * FACTOR_PRECIO_NUEVO_BAJO) {
    return `Este precio (${fmtBs(precioBs)}) es más de ${FACTOR_PRECIO_NUEVO_ALTO} veces menor que el precio habitual de la categoría (${fmtBs(med)}). Revise si falta un dígito.`;
  }
  return null;
}

export function alertaDescuento(p: { subtotalBs: number; descuentoBs: number }, moneda?: string | null): string | null {
  const fmtBs = (n: number) => formatearMonto(n, moneda);
  const { subtotalBs, descuentoBs } = p;
  if (!Number.isFinite(subtotalBs) || !Number.isFinite(descuentoBs) || descuentoBs <= 0 || subtotalBs <= 0) return null;
  if (subtotalBs - descuentoBs <= 0) {
    return `El descuento de ${fmtBs(descuentoBs)} deja el total en ${fmtBs(0)}. Confirme antes de cobrar.`;
  }
  if (descuentoBs > subtotalBs * FRACCION_DESCUENTO_ALTO) {
    const pct = Math.round((descuentoBs / subtotalBs) * 100);
    return `El descuento es del ${pct}% (${fmtBs(descuentoBs)} sobre ${fmtBs(subtotalBs)}). Confirme antes de cobrar.`;
  }
  return null;
}

export function validarMotivo(texto: string): { ok: true; valor: string } | { ok: false; mensaje: string } {
  const limpio = texto.replace(/\s+/g, " ").trim();
  const letras = (limpio.match(/[A-Za-zÁÉÍÓÚáéíóúÑñÜü]/g) ?? []).length;
  if (limpio.length < MOTIVO_MIN_CARACTERES || letras < MOTIVO_MIN_LETRAS) {
    return {
      ok: false,
      mensaje: `Escriba un motivo claro (al menos ${MOTIVO_MIN_CARACTERES} caracteres y ${MOTIVO_MIN_LETRAS} letras).`,
    };
  }
  return { ok: true, valor: limpio };
}
