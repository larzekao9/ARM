# Flujos del ARM por módulo

Diagramas SVG de cómo trabaja cada módulo de `arm/src/models/` (estado al 2026-12-10).
Cada módulo es el único dueño de sus tablas y solo depende del que está debajo: `ventas → pedidos → inventario → catálogo`.

| Diagrama | Qué muestra | Código de referencia |
|---|---|---|
| ![](arm-00-vista-general.svg) | Vista general y dependencias | `scripts/prueba-modulos.ts` |
| ![](arm-01-catalogo.svg) | Alta suelta, importación a borrador, publicación y carga inicial de stock | `models/catalogo/`, `casos-de-uso/alta-producto.ts` |
| ![](arm-02-inventario.svg) | Quién llama `reservar`, `descontar`, `liberar`, `reponer`, `ajustar` y el libro de movimientos | `models/inventario/` |
| ![](arm-03-pedidos-estados.svg) | Tres carriles de estado (pedido, pago, entrega) y `transicionarPedido` | `models/pedidos/estados.ts` |
| ![](arm-04-ventas.svg) | Ventas de mostrador y de pedido, anulación con reposición, reportes | `models/ventas/` |
| ![](arm-05-devoluciones.svg) | Devolución solicitada → aprobada/rechazada → recibida, y reembolso aparte | `models/pedidos/postventa.ts` |
| ![](arm-06-envios.svg) | Envíos parciales, incidencias y cierre del pedido | `models/pedidos/envios.ts` |
| ![](arm-07-delivery.svg) | Cotización de delivery después del pago, directo o por la tienda | `models/pedidos/cotizaciones.ts` |

Los SVG llevan su propio estilo y se abren en cualquier navegador o visor.
