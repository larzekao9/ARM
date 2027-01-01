/**
 * Lector único de números y montos en bolivianos (usable en servidor y navegador).
 * Soporta formatos bolivianos y mixtos: "2.490", "2.490,00", "2,490.00", "Bs 2490", "2 490", etc.
 */

import { formatearMonto } from "./moneda";
export type NumeroLeido = { valor: number; dudoso: boolean };

const MARCAS = String.raw`(?:bs\.?|bob|cop|pen|clp|ars|mxn|pyg|brl|eur|s/\.?|₲|₡|€|\$)`;
const RE_MONEDA_INICIO = new RegExp(`^${MARCAS}(?:\\s+|(?=\\d))`, "i");
const RE_MONEDA_FIN = new RegExp(`(?:\\s+|(?<=\\d))${MARCAS}$`, "i");
const RE_DIGITOS = /^\d+$/;
const RE_GRUPO_INICIAL_MILES = /^[1-9]\d{0,2}$/;
const RE_GRUPO_TRES = /^\d{3}$/;

export function tieneMasDeDosDecimales(valor: number): boolean {
  if (!Number.isFinite(valor)) return true;
  return Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-6;
}

/** Monto en la moneda del negocio; sin indicarla, bolivianos. */
export function formatearBs(valor: number, moneda?: string | null): string {
  return formatearMonto(valor, moneda);
}

/** Formatea un número para mostrarlo en un campo de dinero editable (con coma decimal). */
export function formatearPrecioInput(valor: number): string {
  if (!Number.isFinite(valor)) return "";
  const redondeado = Math.round(valor * 100) / 100;
  if (Number.isInteger(redondeado)) return String(redondeado);
  return String(redondeado).replace(".", ",");
}

function validarGruposMiles(grupos: string[]): boolean {
  if (grupos.length < 2) return false;
  if (!RE_GRUPO_INICIAL_MILES.test(grupos[0])) return false;
  for (let i = 1; i < grupos.length; i++) {
    if (!RE_GRUPO_TRES.test(grupos[i])) return false;
  }
  return true;
}

export function leerNumero(entrada: string | number): NumeroLeido | null {
  if (typeof entrada === "number") {
    if (!Number.isFinite(entrada) || entrada < 0) return null;
    const str = String(entrada);
    const dudoso = !str.includes("e") && !str.includes("E") && /\.\d{3}$/.test(str);
    return { valor: entrada, dudoso };
  }

  if (typeof entrada !== "string") return null;

  let s = entrada.replace(/\u00a0/g, " ").trim();
  if (!s) return null;

  s = s.replace(RE_MONEDA_INICIO, "").trim();
  s = s.replace(RE_MONEDA_FIN, "").trim();
  if (!s) return null;

  // Solo dígitos, punto, coma y espacios internos
  if (!/^[0-9., ]+$/.test(s)) return null;
  // No puede empezar ni terminar en separador
  if (/^[.,]|[.,]$/.test(s)) return null;

  // Caso con espacios internos: solo valen como separador de miles
  if (s.includes(" ")) {
    const tienePunto = s.includes(".");
    const tieneComa = s.includes(",");
    if (tienePunto && tieneComa) return null;

    if (tienePunto || tieneComa) {
      const sep = tienePunto ? "." : ",";
      const partes = s.split(sep);
      if (partes.length !== 2) return null;
      const [ent, dec] = partes;
      if (!RE_DIGITOS.test(dec)) return null;
      if (ent.endsWith(" ") || dec.includes(" ")) return null;
      const grupos = ent.split(/ +/);
      if (!validarGruposMiles(grupos)) return null;
      const valor = Number(`${grupos.join("")}.${dec}`);
      return Number.isFinite(valor) ? { valor, dudoso: false } : null;
    }

    const grupos = s.split(/ +/);
    if (!validarGruposMiles(grupos)) return null;
    const valor = Number(grupos.join(""));
    return Number.isFinite(valor) ? { valor, dudoso: false } : null;
  }

  const puntos = (s.match(/\./g) ?? []).length;
  const comas = (s.match(/,/g) ?? []).length;

  // Sin separadores
  if (puntos === 0 && comas === 0) {
    if (!RE_DIGITOS.test(s)) return null;
    const valor = Number(s);
    return Number.isFinite(valor) ? { valor, dudoso: false } : null;
  }

  // Regla 1: con punto y coma, el último es el decimal y los grupos de miles tienen 3 cifras
  if (puntos > 0 && comas > 0) {
    const ultPunto = s.lastIndexOf(".");
    const ultComa = s.lastIndexOf(",");
    const sepDec = ultPunto > ultComa ? "." : ",";
    const sepMil = sepDec === "." ? "," : ".";
    const posDec = Math.max(ultPunto, ultComa);

    // El separador decimal solo puede aparecer una vez
    if (s.indexOf(sepDec) !== posDec) return null;
    // El separador de miles no puede aparecer después del decimal
    if (s.indexOf(sepMil, posDec) !== -1) return null;

    const ent = s.slice(0, posDec);
    const dec = s.slice(posDec + 1);
    if (!RE_DIGITOS.test(dec)) return null;

    const grupos = ent.split(sepMil);
    if (!validarGruposMiles(grupos)) return null;

    const valor = Number(`${grupos.join("")}.${dec}`);
    return Number.isFinite(valor) ? { valor, dudoso: false } : null;
  }

  // Solo punto o solo coma
  const sep = puntos > 0 ? "." : ",";
  const partes = s.split(sep);

  // Regla 2: separador repetido → miles, cada grupo de 3 cifras
  if (partes.length >= 3) {
    if (!validarGruposMiles(partes)) return null;
    const valor = Number(partes.join(""));
    return Number.isFinite(valor) ? { valor, dudoso: false } : null;
  }

  // Un solo separador
  const [ent, frac] = partes;
  if (!RE_DIGITOS.test(ent) || !RE_DIGITOS.test(frac)) return null;

  // Regla 3: exactamente 3 cifras y parte entera de 1 a 3 cifras que no empieza en 0 → miles (dudoso)
  if (frac.length === 3 && ent.length >= 1 && ent.length <= 3 && !ent.startsWith("0")) {
    const valor = Number(`${ent}${frac}`);
    return Number.isFinite(valor) ? { valor, dudoso: true } : null;
  }

  // Regla 4: en otro caso, el separador es decimal
  const valor = Number(`${ent}.${frac}`);
  return Number.isFinite(valor) ? { valor, dudoso: false } : null;
}

export type PrecioLeido =
  | { ok: true; valor: number; dudoso: boolean }
  | { ok: false; error: string };

/** Lee un precio en bolivianos exigiendo mayor que 0 y como máximo 2 decimales. */
export function leerPrecioBs(entrada: string | number): PrecioLeido {
  const res = leerNumero(entrada);
  if (!res) {
    return { ok: false, error: "Escriba un precio válido (ejemplo: 250 o 1.250,50)." };
  }
  if (tieneMasDeDosDecimales(res.valor)) {
    return { ok: false, error: "El precio admite como máximo 2 decimales." };
  }
  if (res.valor <= 0) {
    return { ok: false, error: "El precio debe ser mayor que 0." };
  }
  return { ok: true, valor: Math.round(res.valor * 100) / 100, dudoso: res.dudoso };
}
