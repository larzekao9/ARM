import type { z } from "zod";
import { crearArmClienteLocal } from "@/controllers/adaptador-local";
import { claveDeServicioValida } from "@nova/comun/servicio";
import {
  EntradaAgendaDisponibleSchema,
  EntradaBuscarProductosSchema,
  EntradaCancelarPedidoSchema,
  EntradaElegirPagoEnvioSchema,
  EntradaRegistrarClienteSchema,
  EntradaRegistrarDatosDeliverySchema,
  EntradaClienteTextoSchema,
  EntradaConsultarPoliticasSchema,
  EntradaCotizarCarritoSchema,
  EntradaCrearPedidoSchema,
  EntradaCrearTareaHumanaSchema,
  EntradaEstadoPedidoSchema,
  EntradaGuardarDatoClienteSchema,
  EntradaRegistrarComprobanteSchema,
  EntradaReservarCitaSchema,
  EntradaResourceIdSchema,
  EntradaSolicitarDevolucionSchema,
  EntradaTextoSchema,
  EntradaVaciaSchema,
  PedidoInvalido,
  StockInsuficiente,
  TenantIdSchema,
  type ContextoArm,
} from "@nova/contrato";

const arm = crearArmClienteLocal();

type OperacionDef<T = unknown> = {
  esquema: z.ZodType<T>;
  ejecutar: (ctx: ContextoArm, datos: T) => Promise<unknown>;
};

const op = <T>(esquema: z.ZodType<T>, ejecutar: (ctx: ContextoArm, datos: T) => Promise<unknown>): OperacionDef<unknown> => ({
  esquema,
  ejecutar: (ctx, datos) => ejecutar(ctx, datos as T),
});

/**
 * Despachador versionado del contrato ARM v1 (F1.1).
 * Expone las operaciones de ArmClient delegando en el adaptador local.
 * NO existen rutas para confirmarPago, editarPrecio, ajustarStock ni aplicarDescuento (reglas 1 y 8).
 */
const OPERACIONES: Record<string, OperacionDef> = {
  // --- Contrato (sección 7) ---
  obtenerNegocio: op(EntradaVaciaSchema, (ctx) => arm.obtenerNegocio(ctx)),
  obtenerQrPago: op(EntradaVaciaSchema, (ctx) => arm.obtenerQrPago(ctx)),
  buscarProductos: op(EntradaBuscarProductosSchema, (ctx, d) => arm.buscarProductos(ctx, d)),
  cotizarCarrito: op(EntradaCotizarCarritoSchema, (ctx, d) => arm.cotizarCarrito(ctx, d)),
  crearPedido: op(EntradaCrearPedidoSchema, (ctx, d) => arm.crearPedido(ctx, d)),
  estadoPedido: op(EntradaEstadoPedidoSchema, (ctx, d) => arm.estadoPedido(ctx, d)),
  registrarComprobante: op(EntradaRegistrarComprobanteSchema, (ctx, d) =>
    arm.registrarComprobante(ctx, { resourceId: d.resourceId, bytes: Buffer.from(d.imagenBase64, "base64"), datosLeidos: d.datosLeidos }),
  ),
  consultarPoliticas: op(EntradaConsultarPoliticasSchema, (ctx, d) => arm.consultarPoliticas(ctx, d)),
  agendaDisponible: op(EntradaAgendaDisponibleSchema, (ctx, d) => arm.agendaDisponible(ctx, d)),
  reservarCita: op(EntradaReservarCitaSchema, (ctx, d) => arm.reservarCita(ctx, d)),
  guardarDatoCliente: op(EntradaGuardarDatoClienteSchema, (ctx, d) => arm.guardarDatoCliente(ctx, d)),
  crearTareaHumana: op(EntradaCrearTareaHumanaSchema, (ctx, d) => arm.crearTareaHumana(ctx, d)),
  solicitarDevolucion: op(EntradaSolicitarDevolucionSchema, (ctx, d) => arm.solicitarDevolucion(ctx, d)),
  cancelarPedido: op(EntradaCancelarPedidoSchema, (ctx, d) => arm.cancelarPedido(ctx, d)),
  registrarCliente: op(EntradaRegistrarClienteSchema, (ctx, d) => arm.registrarCliente(ctx, d)),
  listarNegociosDisponibles: op(EntradaVaciaSchema, () => arm.listarNegociosDisponibles()),
  registrarDatosDelivery: op(EntradaRegistrarDatosDeliverySchema, (ctx, d) => arm.registrarDatosDelivery(ctx, d)),
  elegirPagoEnvio: op(EntradaElegirPagoEnvioSchema, (ctx, d) => arm.elegirPagoEnvio(ctx, d)),

  // --- Apoyos de F0 ---
  obtenerTarifas: op(EntradaVaciaSchema, (ctx) => arm.obtenerTarifas(ctx)),
  pedidosSinPagar: op(EntradaResourceIdSchema, (ctx, d) => arm.pedidosSinPagar(ctx, d)),
  hayPedidoPorPagar: op(EntradaResourceIdSchema, (ctx, d) => arm.hayPedidoPorPagar(ctx, d)),
  ultimoPedidoEnRevision: op(EntradaResourceIdSchema, (ctx, d) => arm.ultimoPedidoEnRevision(ctx, d)),
  tareaHumanaAbierta: op(EntradaResourceIdSchema, (ctx, d) => arm.tareaHumanaAbierta(ctx, d)),
  contextoPoliticas: op(EntradaTextoSchema, (ctx, d) => arm.contextoPoliticas(ctx, d)),
  contextoEstadoPedido: op(EntradaClienteTextoSchema, (ctx, d) => arm.contextoEstadoPedido(ctx, d)),
  respuestaEstadoPedido: op(EntradaClienteTextoSchema, (ctx, d) => arm.respuestaEstadoPedido(ctx, d)),
  contextoAgenda: op(EntradaClienteTextoSchema, (ctx, d) => arm.contextoAgenda(ctx, d)),
  liberarReservasVencidas: op(EntradaVaciaSchema, (ctx) => arm.liberarReservasVencidas(ctx)),
  registrarIntentoInyeccion: op(EntradaResourceIdSchema, (ctx, d) => arm.registrarIntentoInyeccion(ctx, d)),
};

/** Operaciones que no son de un negocio: no exigen X-Tenant-Id (solo la clave de servicio). */
const SIN_TENANT = new Set(["listarNegociosDisponibles"]);

export async function POST(req: Request, { params }: { params: Promise<{ operacion: string }> }) {
  if (!claveDeServicioValida(req, process.env.ARM_SERVICE_KEY)) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  const { operacion } = await params;

  if (!Object.hasOwn(OPERACIONES, operacion)) {
    return Response.json({ error: "Operación no encontrada" }, { status: 404 });
  }

  // Regla 3: el tenantId lo pone el servidor en X-Tenant-Id; cualquier tenantId en el cuerpo se ignora.
  const tenantRaw = SIN_TENANT.has(operacion) ? "plataforma" : (req.headers.get("x-tenant-id")?.trim() ?? "");
  const tenantParsed = TenantIdSchema.safeParse(tenantRaw);
  if (!tenantParsed.success) {
    return Response.json({ codigo: "TENANT_INVALIDO", error: "Encabezado X-Tenant-Id faltante o inválido" }, { status: 400 });
  }
  const ctx: ContextoArm = { tenantId: tenantParsed.data };

  let cuerpo: unknown = {};
  const texto = await req.text();
  if (texto.trim().length > 0) {
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      return Response.json({ codigo: "JSON_INVALIDO", error: "Cuerpo JSON inválido" }, { status: 400 });
    }
    if (cuerpo === null || typeof cuerpo !== "object" || Array.isArray(cuerpo)) {
      return Response.json({ codigo: "ENTRADA_INVALIDA", error: "El cuerpo debe ser un objeto JSON" }, { status: 400 });
    }
  }

  const def = OPERACIONES[operacion];
  const validado = def.esquema.safeParse(cuerpo);
  if (!validado.success) {
    return Response.json({ codigo: "ENTRADA_INVALIDA", error: "Datos de entrada inválidos" }, { status: 400 });
  }

  try {
    const resultado = await def.ejecutar(ctx, validado.data);
    return Response.json(resultado === undefined ? null : resultado, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (e) {
    if (e instanceof StockInsuficiente) {
      return Response.json(
        { codigo: "STOCK_INSUFICIENTE", productoId: e.productoId, error: "Sin stock suficiente" },
        { status: 409 },
      );
    }
    if (e instanceof PedidoInvalido) {
      return Response.json({ codigo: "PEDIDO_INVALIDO", errores: e.errores, error: "Pedido inválido" }, { status: 422 });
    }
    return Response.json({ codigo: "ERROR_INTERNO", error: "Error interno del servidor" }, { status: 500 });
  }
}
