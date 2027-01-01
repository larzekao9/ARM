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

export { asegurarCategoria, categoriaParecida, limpiarCategoria, listarCategorias, slugCategoria } from "./categorias";

export { normalizarCodigoManual, prefijoDeNombre, siguienteCodigo } from "./codigos";

export {
  definirProducto,
  descontinuarProducto,
  deshacerEdicionProducto,
  editarProducto,
  fijarActivo,
  fijarVisibleClientes,
  reactivarProducto,
  type CambiosProducto,
  type DatosProductoCatalogo,
  type ResultadoEdicion,
} from "./productos";

export {
  MAX_ARCHIVOS_LOTE,
  MAX_FOTOS_POR_PRODUCTO,
  agregarImagenProducto,
  codigoDesdeNombreArchivo,
  crearVariante,
  eliminarImagenProducto,
  fijarFotoPrincipal,
  fotosDeProductos,
  listarImagenesProducto,
  listarVariantes,
  quitarFotoProducto,
  subirFotoProducto,
  subirFotosEnLote,
  type MotivoErrorFotoLote,
  type ResultadoFotosLote,
} from "./extra";

export { buscarEnCatalogo } from "./busqueda";

export {
  POR_PAGINA_TIENDA,
  categoriasPublicas,
  enlacesPublicosDeProductos,
  fotoPublicaRegistrada,
  negocioPorSlug,
  productoPublico,
  productosPublicos,
  slugUrlCategoria,
  urlPublicaTienda,
  validarUrlPublicaProduccion,
  verificarUrlPublicaAlArrancar,
  type CategoriaPublica,
  type EnlacesPublicosProducto,
  type NegocioPublico,
  type ProductoPublico,
  type ProductoPublicoResumen,
  type ResultadoSlug,
} from "./publico";

