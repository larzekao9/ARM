import { z } from "zod";
import {
  DatosComprobanteLeidosSchema,
  EntradaBuscarProductosSchema,
  EntradaCancelarPedidoSchema,
  EntradaConsultarPoliticasSchema,
  EntradaCotizarCarritoSchema,
  EntradaCrearPedidoSchema,
  EntradaElegirPagoEnvioSchema,
  EntradaEstadoPedidoSchema,
  EntradaRegistrarComprobanteSchema,
  EntradaRegistrarDatosDeliverySchema,
  EntradaSolicitarDevolucionSchema,
  EstadoDePedidoSchema,
  HallazgoPoliticaSchema,
  MetodoPagoSchema,
  PedidoSchema,
  ProductoSchema,
} from "./tipos";

/**
 * Contrato de la API HTTP v1 del ARM (`/api/arm/v1/<operacion>`).
 * Fuente única de verdad para validación en tiempo de ejecución (ARM) y generación de JSON Schema (Agente Python).
 *
 * REGLAS:
 * - No incluye `confirmarPago`, `editarPrecio`, `ajustarStock`, `aplicarDescuento` ni reembolsos.
 * - Ninguna entrada acepta `tenantId`: el servidor lo lee de `X-Tenant-Id` y lo contrasta contra la credencial.
 */

// ---------- Códigos de error estables ----------

export const CodigoErrorApiArmSchema = z.enum([
  "no_autorizado",
  "credencial_no_corresponde",
  "operacion_no_encontrada",
  "tenant_invalido",
  "json_invalido",
  "entrada_invalida",
  "idempotency_key_requerida",
  "idempotency_conflicto_parametros",
  "idempotency_en_curso",
  "limite_tasa_excedido",
  "stock_insuficiente",
  "pedido_invalido",
  "pedido_no_existe",
  "pedido_no_elegible",
  "ya_pagado",
  "ya_despachado",
  "ya_cancelado",
  "ya_registrado",
  "sin_pedido_por_pagar",
  "demasiados_comprobantes",
  "imagen_invalida",
  "sin_pedido_pagado",
  "ya_cotizado",
  "sin_datos",
  "sin_cotizacion",
  "no_cotizada",
  "items_invalidos",
  "cantidad_excedida",
  "error_interno",
]);

export type CodigoErrorApiArm = z.infer<typeof CodigoErrorApiArmSchema>;

export const ErrorApiArmSchema = z.object({
  codigo: CodigoErrorApiArmSchema,
  error: z.string(),
  detalles: z.record(z.string(), z.unknown()).optional(),
});

export type ErrorApiArm = z.infer<typeof ErrorApiArmSchema>;

// ---------- Entradas adicionales v1 ----------

export const EntradaPedirPersonaSchema = z.object({
  resourceId: z.string().min(1).max(200),
  resumen: z.string().trim().min(1).max(600),
  detalle: z.string().trim().max(2000).nullable().optional(),
  pedidoCodigo: z.string().trim().max(30).nullable().optional(),
});

export type EntradaPedirPersona = z.infer<typeof EntradaPedirPersonaSchema>;

// Re-exportamos con nombres consistentes para la v1
export const EntradaEstadoDePedidoSchema = EntradaEstadoPedidoSchema.extend({
  resourceId: z.string().min(1).max(200),
});

export const EntradaCrearPedidoV1Schema = EntradaCrearPedidoSchema.extend({
  resourceId: z.string().min(1).max(200),
  /** En v1 la zona es opcional: el delivery se cotiza después del pago y no hay zonas con precio. */
  zona: z.string().nullable().optional(),
});

// ---------- Salidas de las 11 operaciones v1 ----------

export const SalidaBuscarProductosSchema = z.object({
  productos: z.array(ProductoSchema),
});

export const SalidaCotizarCarritoSchema = z.union([
  z.object({
    ok: z.literal(true),
    subtotal_bs: z.number(),
    envio_bs: z.number(),
    total_bs: z.number(),
    zona: z.string().nullable(),
    moneda: z.string(),
    envioPorCotizar: z.literal(false),
  }),
  z.object({
    ok: z.literal(true),
    subtotal_bs: z.number(),
    envio_bs: z.null(),
    total_bs: z.number(),
    zona: z.null(),
    moneda: z.string(),
    envioPorCotizar: z.literal(true),
  }),
]);

export const SalidaCrearPedidoSchema = PedidoSchema;

export const SalidaEstadoDePedidoSchema = z.object({
  pedidos: z.array(EstadoDePedidoSchema),
});

export const ValidacionesComprobanteSchema = z.object({
  legible: z.boolean(),
  monto_ok: z.boolean(),
  destinatario_ok: z.boolean(),
  operacion_nueva: z.boolean(),
  fecha_ok: z.boolean(),
});

export const SalidaRegistrarComprobanteSchema = z.object({
  ok: z.literal(true),
  comprobanteId: z.number().int(),
  pedidoCodigo: z.string(),
  totalBs: z.number(),
  montoLeidoBs: z.number().nullable(),
  validaciones: ValidacionesComprobanteSchema,
  concepto: z.enum(["pedido", "envio"]),
  estado: z.literal("por_validar"),
});

export const SalidaCancelarPedidoSchema = z.object({
  ok: z.literal(true),
  codigo: z.string(),
  stockRestaurado: z.boolean(),
  pagoPendienteDeRevision: z.boolean().optional(),
});

export const SalidaSolicitarDevolucionSchema = z.object({
  ok: z.literal(true),
  devolucionId: z.number().int(),
  montoEstimadoBs: z.number(),
});

export const SalidaRegistrarDatosDeliverySchema = z.object({
  ok: z.literal(true),
  pedidoCodigo: z.string(),
  estado: z.string(),
  faltan: z.array(z.string()),
  recibido: z.array(z.string()),
});

export const SalidaElegirPagoEnvioSchema = z.object({
  ok: z.literal(true),
  pedidoCodigo: z.string(),
  estado: z.enum(["aceptada", "por_pagar"]),
  modalidad: z.enum(["directo", "tienda"]),
  montoBs: z.number(),
  transportista: z.string().nullable(),
});

export const SalidaConsultarPoliticasSchema = z.object({
  hallazgos: z.array(HallazgoPoliticaSchema),
});

export const EntradaInformacionNegocioSchema = z.object({});

export const QrPagoApiV1Schema = z.object({
  mime: z.string(),
  base64: z.string(),
  vigenteHasta: z.string(),
});

export const SalidaInformacionNegocioSchema = z.object({
  nombre: z.string(),
  rubro: z.string(),
  delivery: z.boolean(),
  direccion: z.string(),
  ubicacionLink: z.string(),
  horarioTexto: z.string(),
  recojoDireccion: z.string(),
  recojoHorario: z.string(),
  metodosPago: z.array(MetodoPagoSchema),
  qr: QrPagoApiV1Schema.nullable(),
});

export const SalidaPedirPersonaSchema = z.object({
  ok: z.literal(true),
  tareaId: z.number().int(),
  motivo: z.literal("atencion_cliente"),
});

// ---------- Catálogo de operaciones v1 ----------

export const OPERACIONES_API_V1 = {
  buscarProductos: {
    escritura: false,
    entrada: EntradaBuscarProductosSchema,
    salida: SalidaBuscarProductosSchema,
  },
  cotizarCarrito: {
    escritura: false,
    entrada: EntradaCotizarCarritoSchema,
    salida: SalidaCotizarCarritoSchema,
  },
  crearPedido: {
    escritura: true,
    entrada: EntradaCrearPedidoV1Schema,
    salida: SalidaCrearPedidoSchema,
  },
  estadoDePedido: {
    escritura: false,
    entrada: EntradaEstadoDePedidoSchema,
    salida: SalidaEstadoDePedidoSchema,
  },
  registrarComprobante: {
    escritura: true,
    entrada: EntradaRegistrarComprobanteSchema,
    salida: SalidaRegistrarComprobanteSchema,
  },
  cancelarPedido: {
    escritura: true,
    entrada: EntradaCancelarPedidoSchema,
    salida: SalidaCancelarPedidoSchema,
  },
  solicitarDevolucion: {
    escritura: true,
    entrada: EntradaSolicitarDevolucionSchema,
    salida: SalidaSolicitarDevolucionSchema,
  },
  registrarDatosDelivery: {
    escritura: true,
    entrada: EntradaRegistrarDatosDeliverySchema,
    salida: SalidaRegistrarDatosDeliverySchema,
  },
  elegirPagoEnvio: {
    escritura: true,
    entrada: EntradaElegirPagoEnvioSchema,
    salida: SalidaElegirPagoEnvioSchema,
  },
  consultarPoliticas: {
    escritura: false,
    entrada: EntradaConsultarPoliticasSchema,
    salida: SalidaConsultarPoliticasSchema,
  },
  informacionNegocio: {
    escritura: false,
    entrada: EntradaInformacionNegocioSchema,
    salida: SalidaInformacionNegocioSchema,
  },
  pedirPersona: {
    escritura: true,
    entrada: EntradaPedirPersonaSchema,
    salida: SalidaPedirPersonaSchema,
  },
} as const;

export type NombreOperacionApiV1 = keyof typeof OPERACIONES_API_V1;

export { DatosComprobanteLeidosSchema };
