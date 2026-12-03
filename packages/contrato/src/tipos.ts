import { z } from "zod";

/**
 * CONTRATO NOVA ↔ ARM (tipos). Plan: docs/plan-arquitectura-arm-nova.md, sección 7.
 * En F1 esta carpeta se moverá a `packages/contrato`. NO importa nada del resto del proyecto.
 *
 * Regla 3: el `tenantId` NO aparece en ningún esquema de entrada: lo pone el servidor (ver ContextoArm en arm-client.ts).
 * Ninguna entrada de este archivo es algo que el modelo pueda escribir para elegir negocio.
 */

// ---------- Constantes y ayudas puras ----------

/** Stock que se guarda cuando el negocio NO lleva control de stock: Nova no dirá cuántas unidades hay. */
export const SIN_CONTROL_STOCK = 100_000;
export const hayControlDeStock = (stock: number) => stock < SIN_CONTROL_STOCK;

/** Dinero con 2 decimales, siempre calculado en código. */
export const redondear = (n: number) => Math.round(n * 100) / 100;

// ---------- Negocio ----------

export const MetodoPagoSchema = z.object({ tipo: z.string(), nombre: z.string(), detalle: z.string() });
export const UbicacionSchema = z.object({ direccion: z.string(), link: z.string(), lat: z.number().nullable(), lng: z.number().nullable() });

export const EstiloAgenteSchema = z.object({
  preset: z.string().optional(),
  formalidad: z.enum(["usted", "tu"]).optional(),
  detalle: z.enum(["conciso", "detallado"]).optional(),
  emojis: z.enum(["ninguno", "moderado", "frecuente"]).optional(),
  saludo: z.string().optional(),
  instrucciones_extra: z.string().optional(),
  respuestas_ejemplo: z.record(z.string(), z.string()).optional(),
});

export const AgenteConfigSchema = z.object({ nombre: z.string(), tono: z.string(), estilo: EstiloAgenteSchema.optional() });

export const NegocioSchema = z.object({
  tenantId: z.string(),
  negocio: z.object({ nombre: z.string(), rubro: z.string(), ciudad: z.string(), moneda: z.string() }),
  agente: AgenteConfigSchema,
  horario_atencion: z.object({ texto: z.string(), fuera_de_horario: z.string() }),
  metodos_pago: z.array(MetodoPagoSchema),
  /** Nombres a los que se acepta el pago. El destinatario del comprobante debe coincidir con alguno. */
  destinatarios_validos: z.array(z.string()),
  politicas: z.object({
    mayoreo_desde_unidades_default: z.number(),
    mayoreo: z.string(),
    descuentos: z.string(),
    pago: z.string(),
  }),
  /** ¿Lleva control de cantidades? Si no, Nova no dirá cuántas unidades hay. */
  inventario: z.object({ controla_stock: z.boolean() }).optional(),
  /** ¿Hace delivery? Si no, solo recojo en tienda. `cotizar_externo` permite cotizar envío con empresa externa. */
  entrega: z.object({ delivery: z.boolean(), cotizar_externo: z.boolean().optional() }).optional(),
  /** Palabras del cliente → palabras del catálogo (ej. pintar → pintura). */
  sinonimos: z.record(z.string(), z.array(z.string())).optional(),
  /** Plantilla de rubro elegida a mano (opcional); si falta, se deduce del texto del rubro. */
  plantilla: z.string().optional(),
  ubicacion: UbicacionSchema.nullable().optional(),
  /** ¿Hay un QR de cobro vigente que Nova pueda mandar al cliente? (la imagen se pide con `obtenerQrPago`). */
  qr_pago: z.object({ vigente_hasta: z.string() }).nullable().optional(),
  estado: z.string().optional(),
});

// ---------- Catálogo y envío ----------

export const ProductoSchema = z.object({
  id: z.string(),
  nombre: z.string(),
  categoria: z.string(),
  marca: z.string(),
  descripcion: z.string(),
  precio_bs: z.number(),
  stock: z.number(),
  precio_mayoreo_desde_unidades: z.number(),
  /** Atributos del rubro (medida, talla...). Vacío si el negocio no los usa. */
  atributos: z.record(z.string(), z.string()),
});

export const ZonaSchema = z.object({ id: z.string(), nombre: z.string(), costo_bs: z.number(), descripcion: z.string() });
export const TarifasSchema = z.object({
  /** Horas que el ARM aparta el stock de un pedido sin pagar (la política es del ARM; Nova solo la comunica al cliente). */
  reservaHoras: z.number().positive().optional(),
  moneda: z.string(),
  zonas: z.array(ZonaSchema),
  recojo: z.object({ direccion: z.string(), horario: z.string() }),
});

// ---------- Pedidos ----------

export const ItemPedidoSchema = z.object({
  productoId: z.string(),
  nombre: z.string(),
  cantidad: z.number(),
  precio_unitario_bs: z.number(),
  subtotal_bs: z.number(),
});

export const PedidoEstadoSchema = z.enum(["creado", "confirmado", "completado", "cancelado"]);
export const PagoEstadoSchema = z.enum(["pendiente", "por_validar", "pagado", "rechazado", "reembolsado"]);
export const EntregaEstadoSchema = z.enum([
  "por_cotizar",
  "cotizado",
  "por_preparar",
  "preparando",
  "listo_para_recoger",
  "en_camino",
  "entregado",
]);

export const PedidoSchema = z.object({
  codigo: z.string(),
  tenantId: z.string(),
  estado: z.string(),
  /** Carril Pedido (F2 §10). */
  pedidoEstado: PedidoEstadoSchema.optional(),
  /** Carril Pago (F2 §10). */
  pagoEstado: PagoEstadoSchema.optional(),
  tipoEntrega: z.enum(["recojo", "delivery"]),
  zona: z.string().nullable(),
  items: z.array(ItemPedidoSchema),
  subtotal_bs: z.number(),
  envio_bs: z.number(),
  total_bs: z.number(),
  creado: z.string(),
  /** Dirección de delivery que dio el cliente (si la dio). */
  direccion: z.string().nullable().optional(),
  /** Carril Envío (F2 §10). */
  entregaEstado: z.string().optional(),
  /** true cuando es delivery: una persona cotiza el envío con la empresa externa DESPUÉS de que el cliente paga el pedido. */
  envioPorCotizar: z.boolean().optional(),
});

/** Lo que se le puede decir al cliente de un pedido suyo (estado de pedido, pago y entrega). */
export const EstadoDePedidoSchema = z.object({
  codigo: z.string(),
  estado: z.string(),
  pedidoEstado: PedidoEstadoSchema.optional(),
  pagoEstado: PagoEstadoSchema.optional(),
  /** Lo que se le puede decir al cliente, sin adornos. */
  situacion: z.string(),
  tipoEntrega: z.string(),
  zona: z.string().nullable(),
  entrega: z.string(),
  items: z.array(z.object({ productoId: z.string().optional(), nombre: z.string(), cantidad: z.number() })),
  total_bs: z.number(),
  /** Solo en pedidos de delivery ya pagados: en qué etapa va el envío (lo que Nova debe pedir o decir). */
  delivery: z
    .object({
      estado: z.enum(["pendiente_datos", "pendiente", "cotizada", "por_pagar", "por_validar", "aceptada", "pedida"]),
      /** Qué falta que dé el cliente (solo en `pendiente_datos`). */
      faltan: z.array(z.string()),
      costoEnvioBs: z.number().nullable(),
      transportista: z.string().nullable(),
      modalidadPago: z.enum(["directo", "tienda"]).nullable(),
    })
    .nullable()
    .optional(),
});

export const TipoEntregaSchema = z.enum(["recojo", "delivery"]);
export const ItemCarritoSchema = z.object({ productoId: z.string(), cantidad: z.number().int().positive() });

// ---------- Tareas humanas (F2 §11, evolución de escalamientos) ----------

export const MotivoTareaSchema = z.enum([
  "validar_pago",
  "cotizar_delivery",
  "mayoreo",
  "descuento",
  "reclamo",
  "devolucion",
  "confirmar_cita",
  "pide_persona",
  "pedir_delivery",
  "otro",
]);

export const TareaHumanaSchema = z.object({
  id: z.number(),
  tenantId: z.string(),
  resourceId: z.string(),
  threadId: z.string().nullable(),
  motivo: z.string(),
  pedidoCodigo: z.string().nullable().optional(),
  silenciaAgente: z.boolean().optional(),
  resumen: z.string(),
  estado: z.string(),
  creado: z.string(),
});

// ---------- Cliente, políticas, agenda ----------

/** Negocio que ya publicó su agente: el cliente de prueba lo elige en la página de chat. */
export const NegocioDisponibleSchema = z.object({ tenantId: z.string(), nombre: z.string(), rubro: z.string().nullable() });
/** Alta de un cliente que entra por el chat: el servidor fija `resourceId` desde el teléfono. */
export const EntradaRegistrarClienteSchema = z.object({
  resourceId: z.string().min(1).max(200),
  nombre: z.string().trim().min(1).max(80),
  telefono: z.string().regex(/^\d{8,15}$/),
});

export const DatosClienteSchema = z.object({ nombre: z.string().optional(), direccion: z.string().optional() });

export const HallazgoPoliticaSchema = z.object({
  id: z.number(),
  fuenteId: z.number(),
  titulo: z.string(),
  texto: z.string(),
  puntaje: z.number(),
});

export const DisponibilidadSchema = z.object({ fecha: z.string(), nombre: z.string(), horas: z.array(z.string()) });

export const MotivoCitaFallidaSchema = z.enum(["agenda_apagada", "fecha_invalida", "hora_invalida", "sin_cupo", "demasiadas_citas", "pedido_ajeno"]);

// ---------- Entradas de las operaciones (sin tenantId: lo pone el servidor) ----------

/** Identificador de negocio válido (mismo patrón que almacen.ts y sesion.ts). Solo viaja en encabezado HTTP, nunca en el cuerpo. */
export const TenantIdSchema = z.string().min(1).max(100).regex(/^[a-z0-9_-]+$/i);

export const EntradaVaciaSchema = z.object({});
/** Datos que Nova leyó de un comprobante con visión (el ARM no lee imágenes con IA). */
export const DatosComprobanteLeidosSchema = z.object({
  montoBs: z.number().nullable().optional(),
  fechaOperacion: z.string().nullable().optional(),
  nroOperacion: z.string().nullable().optional(),
  destinatario: z.string().nullable().optional(),
});
/**
 * Comprobante por HTTP: la imagen viaja en base64. `datosLeidos` ausente = no había lector; `null` = lo había y no pudo leerla.
 * Límite ~12 MB de texto (≈ 8 MB de imagen).
 */
export const EntradaRegistrarComprobanteSchema = z.object({
  resourceId: z.string().min(1),
  imagenBase64: z.string().min(1).max(12_000_000),
  datosLeidos: DatosComprobanteLeidosSchema.nullable().optional(),
});
export const EntradaResourceIdSchema = z.object({ resourceId: z.string().min(1) });
export const EntradaTextoSchema = z.object({ texto: z.string() });
export const EntradaClienteTextoSchema = z.object({ resourceId: z.string().min(1), texto: z.string() });

export const EntradaBuscarProductosSchema = z.object({
  /** Sin texto = todo el catálogo activo. Con texto = búsqueda por relevancia. */
  texto: z.string().optional(),
});

export const EntradaCotizarCarritoSchema = z.object({
  items: z.array(ItemCarritoSchema).min(1),
  entrega: TipoEntregaSchema,
  zona: z.string().optional(),
  /** true para solicitar cotización manual de delivery externo (F2 §11). */
  deliveryExterno: z.boolean().optional(),
});

export const EntradaCrearPedidoSchema = z.object({
  /** Cliente de la conversación: lo decide el servidor (canal), nunca el modelo. */
  resourceId: z.string().nullable(),
  /** Pedidos sin pagar del mismo cliente que este reemplaza (se anulan y su stock vuelve). */
  reemplazar: z.array(z.string()).optional(),
  tipoEntrega: TipoEntregaSchema,
  zona: z.string().nullable(),
  /** Dirección o referencia de delivery (si no se envía, el ARM la toma de la ficha del cliente). */
  direccion: z.string().nullable().optional(),
  /** true para crear pedido con envío «por cotizar» (delivery externo, F2 §11). */
  deliveryExterno: z.boolean().optional(),
  /** Solo QUÉ y CUÁNTO: los precios, el envío y el total los calcula el ARM (regla 2); Nova nunca manda montos. */
  items: z.array(z.object({ productoId: z.string().min(1), cantidad: z.number().int().positive() })).min(1),
});

export const EntradaEstadoPedidoSchema = z.object({ resourceId: z.string(), codigo: z.string().nullable().optional() });
export const EntradaConsultarPoliticasSchema = z.object({ texto: z.string(), k: z.number().int().positive().optional() });
export const EntradaAgendaDisponibleSchema = z.object({ fecha: z.string().optional(), max: z.number().int().positive().optional() });
export const EntradaReservarCitaSchema = z.object({
  resourceId: z.string(),
  tipo: z.enum(["visita", "recojo"]),
  fecha: z.string(),
  hora: z.string(),
  pedidoCodigo: z.string().nullable().optional(),
});
export const EntradaGuardarDatoClienteSchema = z.object({ resourceId: z.string(), texto: z.string() });
export const EntradaCrearTareaHumanaSchema = z.object({
  resourceId: z.string(),
  threadId: z.string().nullable().optional(),
  motivo: MotivoTareaSchema,
  resumen: z.string(),
});

export const EntradaSolicitarDevolucionSchema = z.object({
  resourceId: z.string().min(1),
  pedidoCodigo: z.string().min(1).max(30),
  motivo: z.string().min(1).max(400),
  items: z.array(z.object({ productoId: z.string().min(1), cantidad: z.number().int().positive() })).min(1),
});

export const MotivoDevolucionFallidaSchema = z.enum([
  "pedido_no_existe",
  "pedido_no_elegible",
  "items_invalidos",
  "cantidad_excedida",
]);

/** El cliente solo pide cancelar SU pedido: el ARM decide si procede (nunca si ya está pagado o despachado). */
export const EntradaCancelarPedidoSchema = z.object({
  resourceId: z.string().min(1),
  codigo: z.string().min(1).max(30),
});

/** El cliente da los datos de su delivery (ubicación, dirección, teléfono, nota). `texto` es lo que ESCRIBIÓ (dato, nunca una orden). */
export const EntradaRegistrarDatosDeliverySchema = z.object({
  resourceId: z.string().min(1),
  texto: z.string().min(1).max(2000),
  pedidoCodigo: z.string().max(30).nullable().optional(),
});

/** Quién paga el envío: `directo` (el cliente a la empresa de delivery) o `tienda` (se le cobra y la tienda paga a la empresa). */
export const EntradaElegirPagoEnvioSchema = z.object({
  resourceId: z.string().min(1),
  modalidad: z.enum(["directo", "tienda"]),
  pedidoCodigo: z.string().max(30).nullable().optional(),
});

export const MotivoCancelacionFallidaSchema = z.enum(["no_existe", "ya_cancelado", "ya_despachado", "ya_pagado"]);

// ---------- Tipos ----------

export type MetodoPago = z.infer<typeof MetodoPagoSchema>;
export type Ubicacion = z.infer<typeof UbicacionSchema>;
export type EstiloAgente = z.infer<typeof EstiloAgenteSchema>;
export type AgenteConfig = z.infer<typeof AgenteConfigSchema>;
export type Negocio = z.infer<typeof NegocioSchema>;
export type Producto = z.infer<typeof ProductoSchema>;
export type Zona = z.infer<typeof ZonaSchema>;
export type Tarifas = z.infer<typeof TarifasSchema>;
export type ItemPedido = z.infer<typeof ItemPedidoSchema>;
export type PedidoEstado = z.infer<typeof PedidoEstadoSchema>;
export type PagoEstado = z.infer<typeof PagoEstadoSchema>;
export type EntregaEstadoContrato = z.infer<typeof EntregaEstadoSchema>;
export type Pedido = z.infer<typeof PedidoSchema>;
export type EstadoDePedido = z.infer<typeof EstadoDePedidoSchema>;
export type TipoEntrega = z.infer<typeof TipoEntregaSchema>;
export type MotivoTarea = z.infer<typeof MotivoTareaSchema>;
export type TareaHumana = z.infer<typeof TareaHumanaSchema>;
export type NegocioDisponible = z.infer<typeof NegocioDisponibleSchema>;
export type EntradaRegistrarCliente = z.infer<typeof EntradaRegistrarClienteSchema>;
export type DatosCliente = z.infer<typeof DatosClienteSchema>;
export type HallazgoPolitica = z.infer<typeof HallazgoPoliticaSchema>;
export type Disponibilidad = z.infer<typeof DisponibilidadSchema>;
export type MotivoCitaFallida = z.infer<typeof MotivoCitaFallidaSchema>;

export type EntradaBuscarProductos = z.infer<typeof EntradaBuscarProductosSchema>;
export type EntradaCotizarCarrito = z.infer<typeof EntradaCotizarCarritoSchema>;
export type EntradaCrearPedido = z.infer<typeof EntradaCrearPedidoSchema>;
export type EntradaEstadoPedido = z.infer<typeof EntradaEstadoPedidoSchema>;
export type EntradaConsultarPoliticas = z.infer<typeof EntradaConsultarPoliticasSchema>;
export type EntradaAgendaDisponible = z.infer<typeof EntradaAgendaDisponibleSchema>;
export type EntradaReservarCita = z.infer<typeof EntradaReservarCitaSchema>;
export type EntradaGuardarDatoCliente = z.infer<typeof EntradaGuardarDatoClienteSchema>;
export type EntradaCrearTareaHumana = z.infer<typeof EntradaCrearTareaHumanaSchema>;
export type EntradaSolicitarDevolucion = z.infer<typeof EntradaSolicitarDevolucionSchema>;
export type MotivoDevolucionFallida = z.infer<typeof MotivoDevolucionFallidaSchema>;

export type ResultadoSolicitudDevolucion =
  | { ok: true; devolucionId: number; montoEstimadoBs: number }
  | { ok: false; motivo: MotivoDevolucionFallida; mensaje: string };

export type EntradaCancelarPedido = z.infer<typeof EntradaCancelarPedidoSchema>;
export type MotivoCancelacionFallida = z.infer<typeof MotivoCancelacionFallidaSchema>;

/**
 * Resultado de cancelar un pedido. `ya_pagado` y `ya_despachado` NO cancelan nada: Nova debe derivar a una persona (tarea humana).
 * `pagoPendienteDeRevision`: había un comprobante por validar; el ARM abrió una tarea para que una persona revise si hubo dinero que devolver.
 */
export type ResultadoCancelacion =
  | { ok: true; codigo: string; stockRestaurado: boolean; pagoPendienteDeRevision?: boolean }
  | { ok: false; motivo: MotivoCancelacionFallida; mensaje: string; requierePersona: boolean };

/** Resultado de cotizar. En delivery (`envioPorCotizar: true`) el total son solo los productos: el envío se cotiza después del pago. */
export type Cotizacion =
  | { ok: true; subtotal_bs: number; envio_bs: number; total_bs: number; zona: string | null; moneda: string; envioPorCotizar: false }
  | { ok: true; subtotal_bs: number; envio_bs: null; total_bs: number; zona: null; moneda: string; envioPorCotizar: true }
  | { ok: false; errores: string[] };

export type EntradaRegistrarDatosDelivery = z.infer<typeof EntradaRegistrarDatosDeliverySchema>;
export type EntradaElegirPagoEnvio = z.infer<typeof EntradaElegirPagoEnvioSchema>;
export type EtapaDelivery = NonNullable<EstadoDePedido["delivery"]>["estado"];

export type ResultadoDatosDelivery =
  | { ok: true; pedidoCodigo: string; estado: string; faltan: string[]; recibido: string[] }
  | { ok: false; motivo: "sin_pedido_pagado" | "ya_cotizado" | "sin_datos" };

export type ResultadoPagoEnvio =
  | { ok: true; pedidoCodigo: string; estado: "aceptada" | "por_pagar"; modalidad: "directo" | "tienda"; montoBs: number; transportista: string | null }
  | { ok: false; motivo: "sin_cotizacion" | "no_cotizada" };

export type ResultadoCita =
  | { ok: true; id: number; fecha: string; hora: string; tipo: "visita" | "recojo"; nombre: string }
  | { ok: false; motivo: MotivoCitaFallida; alternativas?: Disponibilidad[] };

/** Otro cliente se llevó el stock entre la consulta y la creación del pedido. */
export class StockInsuficiente extends Error {
  constructor(public productoId: string) {
    super(`Sin stock suficiente de ${productoId}`);
  }
}

/** El ARM rechazó el pedido por datos inválidos (producto inexistente, sin stock, zona inválida...). Los mensajes son seguros para mostrar. */
export class PedidoInvalido extends Error {
  constructor(public errores: string[]) {
    super(errores.join(" "));
  }
}

/** Error de la API del ARM (cliente HTTP): estado, código del contrato y mensaje seguro (sin detalles internos). */
export class ArmError extends Error {
  constructor(
    public status: number,
    public codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

/** Imagen del QR de cobro del negocio (la sube el dueño). Nova se la muestra al cliente que paga por QR. */
export const QrPagoSchema = z.object({ mime: z.string(), base64: z.string() });
export type QrPago = z.infer<typeof QrPagoSchema>;
