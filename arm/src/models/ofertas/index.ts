/**
 * Puerta única del módulo OFERTAS.
 * Ningún archivo fuera de `models/ofertas/` debe importar módulos internos de esta carpeta.
 */

export {
  ZONA_HORARIA_OFERTAS_DEFECTO,
  aplicarOfertaALinea,
  aplicarOfertas,
  calcularDescuentoLinea,
  diaEnZona,
  estadoDeOferta,
  estaVigente,
  etiquetaDeOferta,
  formatearBs,
  precioOfertaUnitario,
  type AlcanceOferta,
  type EstadoOferta,
  type LineaConOferta,
  type LineaParaOferta,
  type OfertaAplicada,
  type OfertaParaCalculo,
  type TipoOferta,
} from "./aplicar";

export {
  EntradaOfertaSchema,
  activarOferta,
  actualizarOferta,
  buscarOfertas,
  crearOferta,
  eliminarOferta,
  listarOfertas,
  mejorOfertaPorProducto,
  obtenerOferta,
  ofertasParaProductos,
  ofertasPorIds,
  ofertasVigentes,
  pausarOferta,
  zonaHorariaOfertas,
  type EntradaOferta,
  type OfertaCompleta,
  type ResultadoEscrituraOferta,
} from "./ofertas";
