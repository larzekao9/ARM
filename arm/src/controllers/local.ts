import { cache } from "react";
import { MONEDA_DEFECTO } from "@nova/comun/moneda";
import { localDelNegocio } from "@/models/datos";

/** Moneda y zona del negocio que se está mostrando, una por solicitud. La fija `sesionConPermiso`. */
const caja = cache(() => ({ moneda: MONEDA_DEFECTO as string, zona: "America/La_Paz" }));
export const localEnPantalla = () => caja();
export async function fijarLocal(tenantId: string): Promise<void> {
  Object.assign(caja(), await localDelNegocio(tenantId));
}
