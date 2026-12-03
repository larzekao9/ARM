import type { ArmClient } from "@nova/contrato";
import { crearArmClienteHttp } from "./http";

/**
 * El ArmClient que usa Nova: SIEMPRE por HTTP contra el ARM (`ARM_URL` + `ARM_SERVICE_KEY`). Nova no incluye código del ARM.
 * Solo las PRUEBAS integradas (en `scripts/` y `evals/`) pueden reemplazarlo con `usarArm(...)` para correr el ARM en el mismo proceso.
 * El código de Nova importa únicamente `arm` (y tipos de `@nova/contrato`).
 */
let actual: ArmClient | null = null;

function crearDesdeEntorno(): ArmClient {
  const url = process.env.ARM_URL?.trim();
  const clave = process.env.ARM_SERVICE_KEY?.trim();
  if (!url || !clave) throw new Error("Nova necesita ARM_URL y ARM_SERVICE_KEY para hablar con el ARM");
  return crearArmClienteHttp({ url, claveServicio: clave, timeoutMs: Number(process.env.ARM_TIMEOUT_MS) || undefined });
}

/** Solo para pruebas: usa este cliente (p. ej. el adaptador local del ARM) en lugar del HTTP. */
export function usarArm(cliente: ArmClient | null) {
  actual = cliente;
}

const cliente = () => (actual ??= crearDesdeEntorno());

// Cada método se resuelve en el momento de la llamada: así `usarArm` surte efecto aunque los módulos ya estén cargados.
const NOMBRES = [
  "obtenerNegocio", "obtenerQrPago", "buscarProductos", "cotizarCarrito", "crearPedido", "estadoPedido", "registrarComprobante", "consultarPoliticas",
  "agendaDisponible", "reservarCita", "guardarDatoCliente", "crearTareaHumana", "solicitarDevolucion", "cancelarPedido", "registrarDatosDelivery", "elegirPagoEnvio", "registrarCliente", "listarNegociosDisponibles", "obtenerTarifas", "pedidosSinPagar", "hayPedidoPorPagar",
  "ultimoPedidoEnRevision", "tareaHumanaAbierta", "contextoPoliticas", "contextoEstadoPedido", "respuestaEstadoPedido", "contextoAgenda",
  "liberarReservasVencidas", "registrarIntentoInyeccion",
] as const satisfies ReadonlyArray<keyof ArmClient>;

export const arm = Object.fromEntries(
  NOMBRES.map((n) => [n, (...args: unknown[]) => (cliente()[n] as (...a: unknown[]) => unknown)(...args)]),
) as unknown as ArmClient;
