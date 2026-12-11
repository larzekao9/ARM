/**
 * Puerta única del módulo CATÁLOGO (docs/plan-modulos-arm.md §3.1 y Fase 1).
 * Ningún archivo fuera de `models/catalogo/` debe importar módulos internos de esta carpeta.
 */

export {
  MAX_MAYOREO,
  MAX_PRECIO_BS,
  limpiarDescripcionProducto,
  limpiarMarcaProducto,
  normNombreProducto,
  validarCategoriaProducto,
  validarCodigoProducto,
  validarMayoreo,
  validarNombreProducto,
  validarPrecioBs,
} from "./validaciones";

export { asegurarCategoria, limpiarCategoria, listarCategorias, slugCategoria } from "./categorias";

export {
  actualizarProductoDesdeBorrador,
  definirProducto,
  descontinuarProducto,
  editarProducto,
  fijarActivo,
  reactivarProducto,
  type CambiosProducto,
  type DatosProductoCatalogo,
  type ResultadoEdicion,
} from "./productos";

export {
  MAX_FOTOS_POR_PRODUCTO,
  agregarImagenProducto,
  crearVariante,
  eliminarImagenProducto,
  fotosDeProductos,
  listarImagenesProducto,
  listarVariantes,
  quitarFotoProducto,
  subirFotoProducto,
} from "./extra";

export {
  actualizarBorrador,
  agregarABorrador,
  contarBorrador,
  descartarTodoElBorrador,
  guardarDocumento,
  leerPendientesBorrador,
  listarBorrador,
  marcarBorradorPublicado,
  type CambioBorrador,
} from "./borrador";
