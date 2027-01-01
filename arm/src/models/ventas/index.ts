/**
 * Módulo de VENTAS del ARM (puerta única — docs/plan-modulos-arm.md §3.1 y Fase 4).
 *
 * Único dueño de `ventas`, `venta_items` y `contadores_venta`.
 * Todos los reportes de ventas del negocio salen de este módulo.
 */

export {
  METODOS_PAGO_VENTA,
  registrarVentaMostrador,
  registrarVentaDePedido,
  anularVenta,
  deshacerVentaReciente,
  listarVentas,
  detalleDeVenta,
  type TxVenta,
  type MetodoPagoVenta,
  type OrigenVenta,
  type EntradaVentaMostrador,
  type ResultadoVentaMostrador,
  type ResultadoAnulacionVenta,
  type FilaVenta,
} from "./registro";

export {
  ZONA_HORARIA_DEFECTO,
  zonaHorariaDeNegocio,
  fechaLocalEnZona,
  reporteVentas,
  ventasEnRango,
  type ReporteVentas,
  type VentasRangoLibro,
} from "./reportes";
