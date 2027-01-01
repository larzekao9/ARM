/**
 * Módulo de PEDIDOS del ARM (puerta única — docs/plan-modulos-arm.md §3.1 y Fase 3).
 *
 * Único dueño de `pedidos`, `pedido_items`, `contadores_pedido`, `cotizaciones_envio`, `cotizaciones_carrito`, `cotizacion_lineas`,
 * `envios`, `envio_lineas`, `devoluciones`, `devolucion_lineas`, `reembolsos` y `historial_pedido`.
 * Todo cambio de estado pasa por `transicionarPedido`.
 */

export {
  transicionarPedido,
  transicionPedidoValida,
  transicionPagoValida,
  transicionEntregaValida,
  estadoResumenPedido,
  type CambioEstadoPedido,
  type ResultadoTransicion,
} from "./estados";

export { registrarHistorial, leerHistorialPedido, type CarrilPedido, type TxPedido } from "./historial";

export { RESOURCE_MOSTRADOR, asegurarClienteMostrador } from "./mostrador";

export {
  inicializarContadorPedidos,
  cotizarCarritoDe,
  crearPedidoDe,
  crearPedidoManual,
  guardarPedido,
  anularPedidoPendiente,
  cancelarPedido,
  actualizarDireccionPedidosActivos,
  leerPedidos,
  pedidosSinPagarDe,
  liberarReservasVencidas,
  liberarReservasDeTodos,
  type EntradaPedidoManual,
  type ResultadoPedidoManual,
  type ResultadoCancelacion,
} from "./crear";

export {
  emitirCotizacion,
  confirmarCotizacion,
  vigenciaCotizacionMinutos,
  huellaCarrito,
  CotizacionRechazada,
  VIGENCIA_COTIZACION_MIN,
  type CambioCotizacion,
  type CotizacionEmitida,
  type EntradaEmitirCotizacion,
  type EntradaConfirmarCotizacion,
  type MotivoCotizacionRechazada,
} from "./cotizaciones-carrito";

export { ETIQUETA_ENTREGA, siguienteEntrega, avanzarEntrega, entregasPendientes, type EntregaEstado, type ResultadoEntrega } from "./entregas";

export {
  extraerDatosDelivery,
  faltantesDelivery,
  abrirDelivery,
  marcarCotizacionPorValidar,
  aprobarCotizacionEnvio,
  rechazarCotizacionEnvio,
  deliveryDeCliente,
  registrarDatosDelivery,
  telefonoDeResource,
  cotizarEnvioDePedido,
  pasarARecojo,
  elegirPagoEnvio,
  abrirTareaPedirDelivery,
  marcarDeliveryPedido,
  deliveryYaPedido,
  cotizacionesPendientes,
  deliveriesPorPedir,
  cotizacionDePedido,
  ultimosCostosEnvio,
  type DatosDelivery,
  type ResultadoDatosDelivery,
  type ResultadoCotizacionEnvio,
  type ResultadoPasarARecojo,
  type ResultadoPagoEnvio,
  type ResultadoPedirDelivery,
} from "./cotizaciones";

export { crearEnvio, marcarEnvioEntregado, registrarIncidenciaEnvio, listarEnviosDePedido, type ResultadoEnvio } from "./envios";

export {
  solicitarDevolucion,
  aprobarDevolucion,
  rechazarDevolucion,
  recibirDevolucion,
  registrarReembolso,
  cerrarTareaDevolucion,
  listarDevoluciones,
  type ResultadoSolicitudDevolucion,
  type ResultadoDevolucion,
  type ResultadoReembolso,
} from "./postventa";

export { estadoDePedidosCliente } from "./estado";

export { modificarPedido, type ResultadoModificacion } from "./modificar";

export {
  siguientePaso,
  type Paso,
  type PasoTienda,
  type PasoCliente,
  type PasoNadie,
  type EntradaSiguientePaso,
} from "./siguiente-paso";
