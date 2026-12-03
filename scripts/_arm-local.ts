/**
 * SOLO PARA PRUEBAS INTEGRADAS: corre el ARM en el MISMO proceso que Nova (adaptador local) cuando no hay `ARM_URL`.
 * Con `ARM_URL` definida no hace nada: Nova habla con un ARM real por HTTP. Importar como primera línea de la prueba.
 */
import { usarArm } from "../agente/src/arm-cliente";
import { crearArmClienteLocal } from "../arm/src/controllers/adaptador-local";

if (!process.env.ARM_URL) usarArm(crearArmClienteLocal());
