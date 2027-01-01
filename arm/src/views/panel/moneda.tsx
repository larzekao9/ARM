"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { MONEDA_DEFECTO, formatearMonto, monedaDe } from "@nova/comun/moneda";

/** Moneda y hora del negocio para los componentes del navegador. La pone `MarcoPanel`. */
export type LocalNegocio = { moneda: string; zona: string };
const Contexto = createContext<LocalNegocio>({ moneda: MONEDA_DEFECTO, zona: "America/La_Paz" });

export function ProveedorLocal({ local, children }: { local: LocalNegocio; children: ReactNode }) {
  return <Contexto.Provider value={local}>{children}</Contexto.Provider>;
}
export const useLocal = () => useContext(Contexto);
/** Formatea un monto en la moneda del negocio. */
export function useBs(): (n: number) => string {
  const { moneda } = useLocal();
  return useCallback((n: number) => formatearMonto(n, moneda), [moneda]);
}
export const useSimbolo = () => monedaDe(useLocal().moneda).simbolo;
export function Simbolo() {
  return <>{useSimbolo()}</>;
}
