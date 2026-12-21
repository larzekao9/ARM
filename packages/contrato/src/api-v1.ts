import { z } from "zod";
import {
  DatosComprobanteLeidosSchema,
  EntradaBuscarProductosSchema,
  EntradaCancelarPedidoSchema,
  EntradaConsultarPoliticasSchema,
  EntradaCotizarCarritoSchema,
  EntradaCrearPedidoSchema,
  EntradaElegirPagoEnvioSchema,
  EntradaModificarPedidoSchema,
  EntradaEstadoPedidoSchema,
  EntradaRegistrarComprobanteSchema,
  EntradaRegistrarDatosDeliverySchema,
  EntradaSolicitarDevolucionSchema,
  EstadoDePedidoSchema,
  HallazgoPoliticaSchema,
  ItemPedidoSchema,
  MetodoPagoSchema,
  OfertaPublicaSchema,
  PedidoSchema,
  ProductoSchema,
  TipoEntregaSchema,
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
  "comprobante_ambiguo",
  "demasiados_comprobantes",
  "imagen_invalida",
  "sin_pedido_pagado",
  "ya_cotizado",
  "sin_datos",
  "sin_cotizacion",
  "no_cotizada",
  "no_es_delivery",
  "ya_pedido",
  "requiere_persona",
  "items_invalidos",
  "cantidad_excedida",
  // Cotización comercial del carrito (ARM #5). Distintos de `sin_cotizacion`/`no_cotizada`, que son del delivery.
  "cotizacion_invalida",
  "cotizacion_vencida",
  "cotizacion_no_vigente",
  "cotizacion_cambiada",
  "cotizacion_requerida",
  "pago_en_revision",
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

// ---------- Cotización comercial versionada (ARM #5) ----------
// En `cotizarCarrito` los campos de ofertas (`descuento_bs`, `lineas`) son opcionales (D12):
// desplegar el agente primero para que los acepte con `extra="forbid"`.

const ResourceIdV1Schema = z.string().trim().min(1).max(200);
const QuoteIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

export const EntradaEmitirCotizacionSchema = z.object({
  resourceId: ResourceIdV1Schema,
  /** Solo QUÉ y CUÁNTO: precios, totales y vigencia los fija el ARM. */
  items: z
    .array(z.object({ productoId: z.string().trim().min(1).max(100), cantidad: z.number().int().positive().max(100_000) }))
    .min(1)
    .max(100),
  tipoEntrega: TipoEntregaSchema,
  deliveryExterno: z.boolean().optional(),
});

export const LineaCotizacionSchema = z.object({
  productoId: z.string(),
  nombre: z.string(),
  cantidad: z.number().int().positive(),
  precio_unitario_bs: z.number(),
  subtotal_bs: z.number(),
});

export const SalidaEmitirCotizacionSchema = z.object({
  ok: z.literal(true),
  quote_id: QuoteIdSchema,
  version: z.number().int().positive(),
  estado: z.literal("emitida"),
  /** ISO 8601. Pasado este momento la confirmación responde `cotizacion_vencida`. */
  vigenteHasta: z.string(),
  moneda: z.string(),
  tipoEntrega: TipoEntregaSchema,
  lineas: z.array(LineaCotizacionSchema).min(1),
  subtotal_bs: z.number(),
  /** `null` cuando el delivery se cotiza después del pago: nunca se declara un envío cotizado. */
  envio_bs: z.number().nullable(),
  envioPorCotizar: z.boolean(),
  total_bs: z.number(),
});

export const EntradaConfirmarCotizacionSchema = z.object({
  resourceId: ResourceIdV1Schema,
  quote_id: QuoteIdSchema,
  version: z.number().int().positive(),
  /** Pedidos sin pagar del mismo cliente que este reemplaza (reglas de ARM #3). */
  reemplazar: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  /** La dirección no es condición material: el delivery se cotiza después del pago. */
  direccion: z.string().trim().max(500).nullable().optional(),
});

export const SalidaConfirmarCotizacionSchema = PedidoSchema.extend({
  quote_id: QuoteIdSchema,
  version: z.number().int().positive(),
});

// ---------- Salidas de las operaciones v1 ----------

export const SalidaBuscarProductosSchema = z.object({
  productos: z.array(ProductoSchema),
});

export const SalidaCotizarCarritoSchema = z.union([
  z.object({
    ok: z.literal(true),
    subtotal_bs: z.number(),
    descuento_bs: z.number().optional(),
    lineas: z.array(ItemPedidoSchema).optional(),
    envio_bs: z.number(),
    total_bs: z.number(),
    zona: z.string().nullable(),
    moneda: z.string(),
    envioPorCotizar: z.literal(false),
  }),
  z.object({
    ok: z.literal(true),
    subtotal_bs: z.number(),
    descuento_bs: z.number().optional(),
    lineas: z.array(ItemPedidoSchema).optional(),
    envio_bs: z.null(),
    total_bs: z.number(),
    zona: z.null(),
    moneda: z.string(),
    envioPorCotizar: z.literal(true),
  }),
]);

export const EntradaPasarARecojoSchema = z.object({
  resourceId: z.string().min(1).max(200),
  pedidoCodigo: z.string().trim().max(30).nullable().optional(),
});

export const SalidaPasarARecojoSchema = z.object({
  ok: z.literal(true),
  pedidoCodigo: z.string(),
  tipoEntrega: z.literal("recojo"),
});

export const EntradaAvisarConversacionSchema = z.object({
  conversacionId: z.string().trim().min(1).max(120),
  resourceId: z.string().trim().min(1).max(200),
  nombre: z.string().trim().max(120).nullable().optional(),
  estado: z.enum(["agente", "pide_persona", "tomada"]),
  tomadaPor: z.string().trim().max(120).nullable().optional(),
  ultimoAutor: z.enum(["cliente", "agente", "persona", "sistema"]),
  vistaPrevia: z.string().max(120),
  ultimoEn: z.string(),
  pidePersona: z.boolean().optional(),
  motivo: z.string().trim().max(200).nullable().optional(),
});

export const SalidaAvisarConversacionSchema = z.object({
  ok: z.literal(true),
});

export const EntradaConsultarOfertasSchema = z.object({
  texto: z.string().trim().max(200).optional(),
  productoIds: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
});

export const SalidaConsultarOfertasSchema = z.object({
  ofertas: z.array(OfertaPublicaSchema),
});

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

export const SalidaModificarPedidoSchema = z.object({
  ok: z.literal(true),
  /** El pedido como quedó: líneas, subtotal y total recalculados por el ARM. */
  pedido: PedidoSchema,
  /** Cada producto que cambió (`antes`/`despues` en unidades; 0 = no está en el pedido). */
  cambios: z.array(
    z.object({ productoId: z.string(), nombre: z.string(), antes: z.number().int(), despues: z.number().int() }),
  ),
  /** Solo si cambió recojo ↔ delivery. */
  entrega: z.object({ antes: TipoEntregaSchema, despues: TipoEntregaSchema }).nullable(),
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
  /** Enlace público a la portada de la tienda (null si está apagada o sin ARM_URL_PUBLICA). */
  enlaceTienda: z.string().url().nullable().optional(),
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
  emitirCotizacion: {
    escritura: true,
    entrada: EntradaEmitirCotizacionSchema,
    salida: SalidaEmitirCotizacionSchema,
  },
  confirmarCotizacion: {
    escritura: true,
    entrada: EntradaConfirmarCotizacionSchema,
    salida: SalidaConfirmarCotizacionSchema,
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
  modificarPedido: {
    escritura: true,
    entrada: EntradaModificarPedidoSchema,
    salida: SalidaModificarPedidoSchema,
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
  pasarARecojo: {
    escritura: true,
    entrada: EntradaPasarARecojoSchema,
    salida: SalidaPasarARecojoSchema,
  },
  consultarPoliticas: {
    escritura: false,
    entrada: EntradaConsultarPoliticasSchema,
    salida: SalidaConsultarPoliticasSchema,
  },
  consultarOfertas: {
    escritura: false,
    entrada: EntradaConsultarOfertasSchema,
    salida: SalidaConsultarOfertasSchema,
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
  avisarConversacion: {
    escritura: true,
    entrada: EntradaAvisarConversacionSchema,
    salida: SalidaAvisarConversacionSchema,
  },
} as const;

export type NombreOperacionApiV1 = keyof typeof OPERACIONES_API_V1;

export { DatosComprobanteLeidosSchema };
