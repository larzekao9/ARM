import { ArmError, PedidoInvalido, StockInsuficiente, type ArmClient, type ContextoArm } from "@nova/contrato";

/**
 * CLIENTE HTTP de ArmClient (F1.2): Nova habla con el ARM por su API (`/api/arm/v1/<operacion>`).
 * No importa nada del ARM: solo el contrato. El `tenantId` viaja en el encabezado `X-Tenant-Id` (lo pone el servidor de Nova,
 * nunca el modelo) y la clave de servicio en `Authorization: Bearer`.
 */
export type OpcionesArmHttp = {
  /** URL base del ARM, p. ej. http://localhost:3000 */
  url: string;
  /** Clave de servicio (ARM_SERVICE_KEY). Solo en .env.local de cada app. */
  claveServicio: string;
  /** Tiempo máximo por llamada en ms (por defecto 15 000). */
  timeoutMs?: number;
  /** Para pruebas: reemplaza a `fetch`. */
  fetchImpl?: typeof fetch;
};

export function crearArmClienteHttp(opciones: OpcionesArmHttp): ArmClient {
  const base = opciones.url.replace(/\/+$/, "");
  const f = opciones.fetchImpl ?? fetch;
  const timeoutMs = opciones.timeoutMs ?? 15_000;

  async function llamar<T>(operacion: string, ctx: ContextoArm, cuerpo: unknown = {}): Promise<T> {
    let res: Response;
    try {
      res = await f(`${base}/api/arm/v1/${operacion}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${opciones.claveServicio}`,
          "x-tenant-id": ctx.tenantId,
          "content-type": "application/json",
        },
        body: JSON.stringify(cuerpo ?? {}),
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new ArmError(timeout ? 504 : 503, timeout ? "ARM_TIMEOUT" : "ARM_NO_DISPONIBLE", timeout ? "El ARM tardó demasiado en responder" : "No se pudo conectar con el ARM");
    }
    const texto = await res.text();
    let json: unknown = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const err = (json ?? {}) as { codigo?: string; error?: string; productoId?: string; errores?: string[] };
      if (res.status === 409 && err.codigo === "STOCK_INSUFICIENTE") throw new StockInsuficiente(err.productoId ?? "");
      if (res.status === 422 && err.codigo === "PEDIDO_INVALIDO") throw new PedidoInvalido(Array.isArray(err.errores) ? err.errores : []);
      throw new ArmError(res.status, err.codigo ?? `HTTP_${res.status}`, err.error ?? `Error ${res.status} del ARM`);
    }
    return json as T;
  }

  const sinRespuesta = async (operacion: string, ctx: ContextoArm, cuerpo?: unknown) => {
    await llamar(operacion, ctx, cuerpo);
  };

  return {
    obtenerNegocio: (ctx) => llamar("obtenerNegocio", ctx),
    obtenerQrPago: (ctx) => llamar("obtenerQrPago", ctx),
    buscarProductos: (ctx, entrada) => llamar("buscarProductos", ctx, entrada ?? {}),
    cotizarCarrito: (ctx, entrada) => llamar("cotizarCarrito", ctx, entrada),
    crearPedido: (ctx, entrada) => llamar("crearPedido", ctx, entrada),
    estadoPedido: (ctx, entrada) => llamar("estadoPedido", ctx, entrada),
    registrarComprobante: (ctx, { resourceId, bytes, datosLeidos }) =>
      llamar("registrarComprobante", ctx, { resourceId, imagenBase64: bytes.toString("base64"), datosLeidos }),
    consultarPoliticas: (ctx, entrada) => llamar("consultarPoliticas", ctx, entrada),
    agendaDisponible: (ctx, entrada) => llamar("agendaDisponible", ctx, entrada ?? {}),
    reservarCita: (ctx, entrada) => llamar("reservarCita", ctx, entrada),
    guardarDatoCliente: (ctx, entrada) => llamar("guardarDatoCliente", ctx, entrada),
    crearTareaHumana: (ctx, entrada) => llamar("crearTareaHumana", ctx, entrada),
    solicitarDevolucion: (ctx, entrada) => llamar("solicitarDevolucion", ctx, entrada),
    cancelarPedido: (ctx, entrada) => llamar("cancelarPedido", ctx, entrada),
    registrarCliente: (ctx, entrada) => llamar("registrarCliente", ctx, entrada),
    listarNegociosDisponibles: () => llamar("listarNegociosDisponibles", { tenantId: "plataforma" }),
    registrarDatosDelivery: (ctx, entrada) => llamar("registrarDatosDelivery", ctx, entrada),
    elegirPagoEnvio: (ctx, entrada) => llamar("elegirPagoEnvio", ctx, entrada),

    obtenerTarifas: (ctx) => llamar("obtenerTarifas", ctx),
    pedidosSinPagar: (ctx, entrada) => llamar("pedidosSinPagar", ctx, entrada),
    hayPedidoPorPagar: (ctx, entrada) => llamar("hayPedidoPorPagar", ctx, entrada),
    ultimoPedidoEnRevision: (ctx, entrada) => llamar("ultimoPedidoEnRevision", ctx, entrada),
    tareaHumanaAbierta: (ctx, entrada) => llamar("tareaHumanaAbierta", ctx, entrada),
    contextoPoliticas: (ctx, entrada) => llamar("contextoPoliticas", ctx, entrada),
    contextoEstadoPedido: (ctx, entrada) => llamar("contextoEstadoPedido", ctx, entrada),
    respuestaEstadoPedido: (ctx, entrada) => llamar("respuestaEstadoPedido", ctx, entrada),
    contextoAgenda: (ctx, entrada) => llamar("contextoAgenda", ctx, entrada),
    liberarReservasVencidas: (ctx) => sinRespuesta("liberarReservasVencidas", ctx),
    async registrarIntentoInyeccion(ctx, entrada) {
      try {
        await sinRespuesta("registrarIntentoInyeccion", ctx, entrada);
      } catch {
        /* la marca nunca bloquea la conversación */
      }
    },
  };
}

