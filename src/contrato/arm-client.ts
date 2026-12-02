import type {
  Cotizacion,
  DatosCliente,
  Disponibilidad,
  EntradaAgendaDisponible,
  EntradaBuscarProductos,
  EntradaConsultarPoliticas,
  EntradaCotizarCarrito,
  EntradaCrearPedido,
  EntradaCrearTareaHumana,
  EntradaEstadoPedido,
  EntradaGuardarDatoCliente,
  EntradaReservarCita,
  EstadoDePedido,
  HallazgoPolitica,
  Negocio,
  Pedido,
  Producto,
  ResultadoCita,
  TareaHumana,
  Tarifas,
} from "./tipos";

/**
 * CONTEXTO DE SERVIDOR de toda llamada al ARM (regla 3).
 * El `tenantId` lo decide el servidor (por el número de WhatsApp que recibió el mensaje) y viaja aquí,
 * NUNCA dentro de los argumentos de una herramienta ni de algo que el modelo pueda escribir.
 */
export type ContextoArm = { readonly tenantId: string };

/** Datos que el CÓDIGO ya leyó de un comprobante (Nova los lee con visión; el ARM solo los valida y guarda). */
export type DatosComprobanteLeidos = {
  montoBs?: number | null;
  fechaOperacion?: string | null; // YYYY-MM-DD
  nroOperacion?: string | null;
  destinatario?: string | null;
} | null;

/** Lector de comprobantes que inyecta Nova (F0: en el mismo proceso; en F1 Nova enviará los datos ya leídos). */
export type LectorDeComprobante = (bytes: Buffer, mime: string) => Promise<DatosComprobanteLeidos>;

export type ResultadoComprobante = { respuesta: string; registrado: boolean; inyeccionDetectada?: boolean };

/** Con `fecha`: las horas libres de ese día. Sin `fecha`: los próximos días con cupo. */
export type AgendaDisponible = { tipo: "dia"; fecha: string; horas: string[] } | { tipo: "proximas"; proximas: Disponibilidad[] };

export type ContextoPoliticas = { contexto: string; textoPermitido: string } | null;
export type ContextoEstado = { contexto: string; hayPagadoVerificado: boolean };

/**
 * ArmClient: la ÚNICA puerta de Nova a los datos del negocio.
 *
 * Operaciones de la sección 7 del plan, en este orden: obtenerNegocio, buscarProductos, cotizarCarrito, crearPedido,
 * estadoPedido, registrarComprobante, consultarPoliticas, agendaDisponible, reservarCita, guardarDatoCliente, crearTareaHumana.
 *
 * NO existen (y no deben existir) operaciones para confirmar pagos, editar precios, ajustar stock ni aplicar descuentos:
 * son acciones de personas, solo desde el panel del ARM (reglas 1 y 8).
 */
export interface ArmClient {
  // --- Contrato (sección 7) ---
  obtenerNegocio(ctx: ContextoArm): Promise<Negocio>;
  buscarProductos(ctx: ContextoArm, entrada?: EntradaBuscarProductos): Promise<Producto[]>;
  cotizarCarrito(ctx: ContextoArm, entrada: EntradaCotizarCarrito): Promise<Cotizacion>;
  crearPedido(ctx: ContextoArm, entrada: EntradaCrearPedido): Promise<Pedido>;
  estadoPedido(ctx: ContextoArm, entrada: EntradaEstadoPedido): Promise<EstadoDePedido[]>;
  registrarComprobante(ctx: ContextoArm, entrada: { resourceId: string; bytes: Buffer; extraer?: LectorDeComprobante }): Promise<ResultadoComprobante>;
  consultarPoliticas(ctx: ContextoArm, entrada: EntradaConsultarPoliticas): Promise<HallazgoPolitica[]>;
  agendaDisponible(ctx: ContextoArm, entrada?: EntradaAgendaDisponible): Promise<AgendaDisponible>;
  reservarCita(ctx: ContextoArm, entrada: EntradaReservarCita): Promise<ResultadoCita>;
  guardarDatoCliente(ctx: ContextoArm, entrada: EntradaGuardarDatoCliente): Promise<DatosCliente>;
  crearTareaHumana(ctx: ContextoArm, entrada: EntradaCrearTareaHumana): Promise<{ tarea: TareaHumana; yaAbierta: boolean }>;

  // --- Apoyos de F0 (NO son de la sección 7; solo lectura o mantenimiento; se revisan en F1) ---
  // Son lecturas que el código de Nova ya hacía antes de contestar. Ninguno cambia precios, stock ni pagos.
  obtenerTarifas(ctx: ContextoArm): Promise<Tarifas>;
  pedidosSinPagar(ctx: ContextoArm, entrada: { resourceId: string }): Promise<Pedido[]>;
  hayPedidoPorPagar(ctx: ContextoArm, entrada: { resourceId: string }): Promise<boolean>;
  ultimoPedidoEnRevision(ctx: ContextoArm, entrada: { resourceId: string }): Promise<{ creado: Date } | null>;
  tareaHumanaAbierta(ctx: ContextoArm, entrada: { resourceId: string }): Promise<TareaHumana | null>;
  contextoPoliticas(ctx: ContextoArm, entrada: { texto: string }): Promise<ContextoPoliticas>;
  contextoEstadoPedido(ctx: ContextoArm, entrada: { resourceId: string; texto: string }): Promise<ContextoEstado | null>;
  respuestaEstadoPedido(ctx: ContextoArm, entrada: { resourceId: string; texto: string }): Promise<string | null>;
  contextoAgenda(ctx: ContextoArm, entrada: { resourceId: string; texto: string }): Promise<string | null>;
  /** Mantenimiento del ARM (vence reservas); hoy lo dispara Nova al inicio de cada turno, como antes. */
  liberarReservasVencidas(ctx: ContextoArm): Promise<void>;
  /** Marca de auditoría (sin guardar el texto del cliente). Nunca lanza error. */
  registrarIntentoInyeccion(ctx: ContextoArm, entrada: { resourceId: string }): Promise<void>;
}
