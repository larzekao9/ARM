/**
 * Módulo de INVENTARIO del ARM (puerta única — docs/plan-modulos-arm.md §3.1 y Fase 2).
 *
 * Único dueño de `productos.stock`, `productos.stock_minimo` y `movimientos_stock`.
 * Todo cambio de stock pasa por aquí y deja movimiento con signo, stock resultante, referencia y usuario.
 */

export {
  reservar,
  liberar,
  descontar,
  reponer,
  ajustar,
  ajustarStock,
  deshacerMovimientoStock,
  cargarInicial,
  cargarStockInicial,
  fijarMinimo,
  fijarStockMinimo,
  type EjecutorStock,
  type LineaStock,
  type OpcionesMovimiento,
  type TipoAjuste,
  type ResultadoAjuste,
} from "./movimientos";

export { horasDeReserva } from "./reservas";

export { leerInventario, alertasStockBajo, leerMovimientos, type FilaInventario, type Movimiento } from "./lecturas";
