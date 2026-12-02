import { z } from "zod";

/**
 * CONTRATO NOVA ↔ ARM (tipos). Plan: plan-arquitectura-arm-nova.md, sección 7.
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
  /** ¿Hace delivery? Si no, solo recojo en tienda. */
  entrega: z.object({ delivery: z.boolean() }).optional(),
  /** Palabras del cliente → palabras del catálogo (ej. pintar → pintura). */
  sinonimos: z.record(z.string(), z.array(z.string())).optional(),
  /** Plantilla de rubro elegida a mano (opcional); si falta, se deduce del texto del rubro. */
  plantilla: z.string().optional(),
  ubicacion: UbicacionSchema.nullable().optional(),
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

export const PedidoSchema = z.object({
  codigo: z.string(),
  tenantId: z.string(),
  estado: z.string(),
  tipoEntrega: z.enum(["recojo", "delivery"]),
  zona: z.string().nullable(),
  items: z.array(ItemPedidoSchema),
  subtotal_bs: z.number(),
  envio_bs: z.number(),
  total_bs: z.number(),
  creado: z.string(),
  /** Dirección de delivery que dio el cliente (si la dio). */
  direccion: z.string().nullable().optional(),
  entregaEstado: z.string().optional(),
});

/** Lo que se le puede decir al cliente de un pedido suyo (estado de pedido, pago y entrega). */
export const EstadoDePedidoSchema = z.object({
  codigo: z.string(),
  estado: z.string(),
  /** Lo que se le puede decir al cliente, sin adornos. */
  situacion: z.string(),
  tipoEntrega: z.string(),
  zona: z.string().nullable(),
  entrega: z.string(),
  items: z.array(z.object({ nombre: z.string(), cantidad: z.number() })),
  total_bs: z.number(),
});

export const TipoEntregaSchema = z.enum(["recojo", "delivery"]);
export const ItemCarritoSchema = z.object({ productoId: z.string(), cantidad: z.number().int().positive() });

// ---------- Tareas humanas (hoy: escalamientos) ----------

export const MotivoTareaSchema = z.enum(["mayoreo", "descuento", "reclamo", "pide_persona", "otro"]);

export const TareaHumanaSchema = z.object({
  id: z.number(),
  tenantId: z.string(),
  resourceId: z.string(),
  threadId: z.string().nullable(),
  motivo: z.string(),
  resumen: z.string(),
  estado: z.string(),
  creado: z.string(),
});

// ---------- Cliente, políticas, agenda ----------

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

export const EntradaBuscarProductosSchema = z.object({
  /** Sin texto = todo el catálogo activo. Con texto = búsqueda por relevancia. */
  texto: z.string().optional(),
});

export const EntradaCotizarCarritoSchema = z.object({
  items: z.array(ItemCarritoSchema).min(1),
  entrega: TipoEntregaSchema,
  zona: z.string().optional(),
});

export const EntradaCrearPedidoSchema = z.object({
  /** Cliente de la conversación: lo decide el servidor (canal), nunca el modelo. */
  resourceId: z.string().nullable(),
  /** Pedidos sin pagar del mismo cliente que este reemplaza (se anulan y su stock vuelve). */
  reemplazar: z.array(z.string()).optional(),
  tipoEntrega: TipoEntregaSchema,
  zona: z.string().nullable(),
  items: z.array(ItemPedidoSchema).min(1),
  subtotal_bs: z.number(),
  envio_bs: z.number(),
  total_bs: z.number(),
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
export type Pedido = z.infer<typeof PedidoSchema>;
export type EstadoDePedido = z.infer<typeof EstadoDePedidoSchema>;
export type TipoEntrega = z.infer<typeof TipoEntregaSchema>;
export type MotivoTarea = z.infer<typeof MotivoTareaSchema>;
export type TareaHumana = z.infer<typeof TareaHumanaSchema>;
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

/** Resultado de cotizar: o hay total, o el envío queda «por cotizar» por una persona (o la zona no existe). */
export type Cotizacion =
  | { ok: true; subtotal_bs: number; envio_bs: number; total_bs: number; zona: string | null; moneda: string; envioPorCotizar: false }
  | { ok: true; subtotal_bs: number; envio_bs: null; total_bs: null; zona: null; moneda: string; envioPorCotizar: true }
  | { ok: false; errores: string[] };

export type ResultadoCita =
  | { ok: true; id: number; fecha: string; hora: string; tipo: "visita" | "recojo"; nombre: string }
  | { ok: false; motivo: MotivoCitaFallida; alternativas?: Disponibilidad[] };

/** Otro cliente se llevó el stock entre la consulta y la creación del pedido. */
export class StockInsuficiente extends Error {
  constructor(public productoId: string) {
    super(`Sin stock suficiente de ${productoId}`);
  }
}
