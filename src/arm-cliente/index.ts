import type { ArmClient } from "../contrato";
import { crearArmClienteLocal } from "./local";

/**
 * El ArmClient que usa Nova. Hoy: adaptador local (mismo proceso). En F1: cliente HTTP.
 * El código del lado Nova importa SOLO `arm` (y tipos de `../contrato`), nunca `db/` ni `datos.ts`.
 */
export const arm: ArmClient = crearArmClienteLocal();
