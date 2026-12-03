# Casos de uso y base de datos para un negocio de venta de productos

Fecha: 2026-12-01

## Resumen ejecutivo

Una tienda de productos necesita 10 módulos de casos de uso (catálogo, inventario, clientes, carrito, checkout, pago, pedido, postventa, envío manual y administración) y unas 20 tablas, con el pedido como eje del modelo. El envío externo se resuelve con una tabla `envios` propia que registra a mano transportista, guía y estado; no hace falta integrar ninguna API de transporte.

Tres decisiones pesan más que el resto:

- **Separar producto, variante e inventario.** Lo que se vende es la variante (talla, color); el stock vive aparte, por ubicación. Shopify, Medusa y WooCommerce lo hacen así ([Shopify InventoryItem](https://shopify.dev/docs/api/admin-graphql/2026-07/objects/InventoryItem), [Medusa Inventory](https://docs.medusajs.com/v2/resources/commerce-modules/inventory/concepts)).
- **Congelar el precio y el nombre en la línea del pedido.** El pedido no debe cambiar si mañana editas el producto.
- **Llevar tres estados separados:** pedido, pago y envío. Mezclarlos en un solo campo es el error más común ([Shopify: estados de pedido](https://help.shopify.com/en/manual/orders/order-status)).

## Alcance y supuestos

El diseño cubre una tienda online propia de productos físicos, desde cargar el producto hasta la compra y la entrega al cliente. Supuestos, que puedes cambiar:

- El envío lo hace una persona fuera del sistema (transportista, mensajería o entrega propia). El sistema solo recibe lo que esa persona le informa.
- Una sola moneda, un solo almacén al inicio; el modelo ya admite varios.
- El pago lo cobra una pasarela externa (tarjeta, QR, transferencia). El sistema guarda la referencia, nunca los datos de tarjeta.
- Motor relacional (PostgreSQL o MySQL). Dinero en `DECIMAL` o en enteros de la unidad mínima, nunca en `FLOAT` ([OneUptime](https://oneuptime.com/blog/post/2026-03-31-mysql-design-schema-for-e-commerce-application/view)).

## Actores

Son cuatro personas y una pasarela de pago; el transportista no es actor del sistema porque trabaja fuera de él.

| Actor | Qué hace en el sistema |
| --- | --- |
| Visitante | Mira el catálogo y arma un carrito sin cuenta |
| Cliente | Compra, paga, consulta sus pedidos y pide devoluciones |
| Operador de tienda | Carga productos, ajusta stock, prepara pedidos y registra los envíos a mano |
| Administrador | Gestiona usuarios, precios, descuentos y reportes |
| Pasarela de pago (externa) | Confirma o rechaza el cobro y avisa al sistema |

## Casos de uso por módulo

Son 33 casos de uso en 10 módulos. Esa división es parecida a la de Medusa ([módulos comerciales](https://docs.medusajs.com/llms.txt)), que separa producto, inventario, carrito, pedido, pago y fulfillment en módulos propios.

| Módulo | Caso de uso | Actor |
| --- | --- | --- |
| 1. Catálogo | Crear, editar y desactivar un producto | Operador |
| | Definir variantes (talla, color) con su SKU y precio | Operador |
| | Organizar en categorías y subir imágenes | Operador |
| | Buscar y filtrar productos | Visitante |
| | Ver el detalle de un producto | Visitante |
| 2. Inventario | Registrar entrada de mercadería | Operador |
| | Ajustar stock (merma, conteo, error) | Operador |
| | Reservar stock al comprar y liberarlo si no se paga | Sistema |
| | Alertar stock bajo | Sistema |
| 3. Clientes | Registrarse e iniciar sesión | Cliente |
| | Guardar y editar direcciones | Cliente |
| | Comprar como invitado | Visitante |
| 4. Carrito | Agregar, quitar y cambiar cantidades | Visitante, Cliente |
| | Aplicar un código de descuento | Cliente |
| 5. Checkout | Elegir dirección y método de entrega | Cliente |
| | Revisar totales (productos, descuento, envío, impuestos) | Cliente |
| | Confirmar la compra y crear el pedido | Cliente |
| 6. Pago | Iniciar el cobro en la pasarela | Cliente |
| | Recibir la confirmación o el rechazo | Pasarela |
| | Reintentar un pago fallido | Cliente |
| 7. Pedido | Ver el listado y el detalle de mis pedidos | Cliente |
| | Ver la cola de pedidos pagados por preparar | Operador |
| | Cancelar un pedido antes de enviarlo | Cliente, Operador |
| 8. Envío manual | Marcar un pedido como enviado con transportista y guía | Operador |
| | Enviar al cliente el aviso con la guía | Sistema |
| | Marcar como entregado | Operador |
| | Registrar un envío parcial o una incidencia | Operador |
| 9. Postventa | Solicitar una devolución | Cliente |
| | Aprobar, recibir y reintegrar | Operador |
| | Reembolsar el pago | Operador |
| 10. Administración | Gestionar usuarios y roles | Administrador |
| | Crear descuentos y cambiar precios | Administrador |
| | Ver reportes de ventas, stock y clientes | Administrador |

El módulo 8 es el que cambia por tu decisión de enviar fuera del sistema: se reduce a registrar datos que el operador teclea, sin calcular tarifas ni generar etiquetas.

## Modelo de datos

El modelo tiene 21 tablas en 9 grupos. Dos reglas lo ordenan: el catálogo cambia con el tiempo, así que el pedido guarda una copia de lo que se compró ([ejemplo de order_items con precio y SKU congelados](https://kindatechnical.com/database/designing-e-commerce-database.html)); y el carrito es temporal, mientras que el pedido es un registro que ya no se edita ([The Linux Code](https://thelinuxcode.com/how-to-design-a-database-for-a-shopping-cart-2026-edition/)).

| Grupo | Tabla | Campos clave | Relación |
| --- | --- | --- | --- |
| Catálogo | `categorias` | id, nombre, categoria_padre_id | árbol; 1 categoría tiene N productos |
| | `productos` | id, nombre, descripción, categoria_id, activo | 1 producto tiene N variantes |
| | `variantes` | id, producto_id, sku (único), precio, costo, peso, activo | unidad real de venta |
| | `imagenes_producto` | id, producto_id, url, orden | N por producto |
| Inventario | `ubicaciones` | id, nombre | almacén, local o depósito |
| | `niveles_inventario` | variante_id, ubicacion_id, disponible, reservado | una fila por variante y ubicación |
| | `movimientos_inventario` | id, variante_id, ubicacion_id, cantidad (±), motivo, referencia, fecha | bitácora de todo cambio de stock |
| Clientes | `clientes` | id, nombre, email (único), teléfono, hash_clave | 1 cliente tiene N direcciones y N pedidos |
| | `direcciones` | id, cliente_id, destinatario, calle, ciudad, referencia, teléfono | reutilizable |
| Carrito | `carritos` | id, cliente_id (nulo si invitado), token, estado, expira_en | temporal |
| | `items_carrito` | carrito_id, variante_id, cantidad | N por carrito |
| Descuentos | `descuentos` | id, código, tipo, valor, vigencia, usos_máx | se aplica al carrito y al pedido |
| Pedido | `pedidos` | id, número, cliente_id, email, dirección_envio (copia), subtotal, descuento, costo_envio, impuestos, total, estado, estado_pago, estado_envio, fecha | eje del modelo |
| | `lineas_pedido` | id, pedido_id, variante_id, sku, nombre, precio_unitario, cantidad | copia congelada de lo comprado |
| Pago | `pagos` | id, pedido_id, pasarela, referencia_externa, monto, moneda, estado, fecha | 1 pedido puede tener N intentos |
| Envío | `envios` | id, pedido_id, transportista, número_guía, url_seguimiento, estado, fecha_envio, fecha_entrega, notas | N por pedido (envíos parciales) |
| | `envio_lineas` | envio_id, linea_pedido_id, cantidad | qué va en cada envío |
| Postventa | `devoluciones` | id, pedido_id, motivo, estado, monto_reembolso | RMA simple |
| | `devolucion_lineas` | devolucion_id, linea_pedido_id, cantidad, reingresa_stock | |
| Administración | `usuarios_admin` | id, nombre, email, rol | operador o administrador |
| | `historial_pedido` | id, pedido_id, de_estado, a_estado, usuario_id, fecha, nota | auditoría de cambios |

## Envío externo manual

El envío se modela como un registro que el operador llena a mano, no como una integración. Shopify hace lo mismo cuando no usas su servicio de envíos: el comerciante pulsa «Marcar como enviado» y escribe el número de seguimiento y el transportista ([Shopify](https://help.shopify.com/en/manual/fulfillment/fulfilling-orders/single-fulfillment?sh_rd=1)). Si el transportista no está soportado, se elige «Otro» y se escribe la URL de seguimiento ([Shopify](https://help.shopify.com/manual/orders/status-tracking/add-tracking-numbers?r_done=1)).

Para tu tienda esto implica cuatro cosas:

- **Tabla `envios` con N filas por pedido.** Así un pedido puede salir en dos paquetes; `envio_lineas` dice qué líneas y cuántas unidades viajan en cada uno.
- **Guía y URL de seguimiento opcionales.** Si la entrega es propia o por un mensajero sin guía, el operador deja esos campos vacíos y el sistema sigue funcionando.
- **«Entregado» lo marca una persona.** Shopify solo lo pone solo cuando hay seguimiento de un transportista integrado ([Shopify](https://help.shopify.com/en/manual/locations/managing-orders)); sin integración, tu sistema debe ofrecer ese botón o los pedidos quedarán en «enviado» para siempre.
- **Aviso al cliente al registrar el envío.** El sistema manda un correo o mensaje con la guía. Sin guía, el aviso sale sin ella: otros comerciantes advierten que enviar un aviso sin tracking genera consultas ([comunidad Shopify](https://community.shopify.com/t/tracking-number-in-shipping-confirmation-email/267697)).

El costo de envío que paga el cliente se guarda en `pedidos.costo_envio` al comprar. Lo que cobra realmente el transportista queda fuera del sistema, salvo que quieras registrarlo en `envios` para calcular margen.

## Estados

Tres estados independientes, cada uno con su propio carril:

| Carril | Secuencia | Notas |
| --- | --- | --- |
| Pedido | Creado → Confirmado → Completado | Se confirma al quedar pagado; Cancelado solo antes de enviar |
| Pago | Pendiente → **Pagado** → Reembolsado | Fallido: el cliente reintenta; Reembolsado tras devolución |
| Envío | Sin enviar → Enviado → Entregado | Parcial: 2 o más envíos; «Entregado» lo marca el operador |

El pago confirmado es la puerta: el operador solo prepara pedidos en estado Pagado. Shopify, Kibo y Liferay también separan estado de pedido, de pago y de envío ([Shopify](https://help.shopify.com/en/manual/orders/order-status), [Kibo](https://docs.kibocommerce.com/help/order-statuses), [Liferay](https://learn.liferay.com/w/dxp/commerce/order-management/orders/order-management-statuses-reference-guide)). Cada cambio de estado se anota en `historial_pedido`.

## Reglas de integridad y decisiones de diseño

Estas reglas evitan los errores que más duelen después: pedidos que cambian de precio, stock que no cuadra y pagos duplicados.

| Regla | Por qué | Evidencia |
| --- | --- | --- |
| `lineas_pedido` copia sku, nombre y precio | El pedido debe seguir igual si editas o borras el producto | [Prisma/dev.to](https://dev.to/chinwuba_jeffrey/building-an-e-commerce-backend-auth-cart-and-transactional-orders-with-prisma-3pp4), [BigQuery theLook](https://pub.towardsai.net/designing-a-scalable-production-ready-e-commerce-database-in-bigquery-472dde11dce9) |
| La dirección de envío se copia al pedido | El cliente puede cambiar su dirección después | [Data Interview](https://www.datainterview.com/courses/data-modeling/case-ecommerce-orders) |
| Dinero en enteros de la unidad mínima o `DECIMAL` | Los decimales binarios generan errores de centavos | [Data Interview](https://www.datainterview.com/courses/data-modeling/case-ecommerce-orders) |
| Stock separado en disponible y reservado | Al comprar se reserva; se descuenta al enviar o al pagar | [Medusa](https://docs.medusajs.com/v2/resources/commerce-modules/inventory/concepts) |
| `movimientos_inventario` nunca se borra | Explica cualquier diferencia de stock | [Medusa](https://docs.medusajs.com/v2/resources/commerce-modules/inventory/concepts) |
| `pagos` guarda solo la referencia de la pasarela | Evita guardar datos de tarjeta | Práctica estándar; no encontré una fuente única que la fije |
| Índice en `pedidos (cliente_id, estado)` | Acelera «mis pedidos» | [OneUptime](https://oneuptime.com/blog/post/2026-03-31-mysql-design-schema-for-e-commerce-application/view) |
| Cambios posteriores al pedido (devolución, edición) como registros nuevos | El pedido original no se reescribe | [Medusa Order Change](https://docs.medusajs.com/resources/commerce-modules/order/order-change/index.html.md) |

Hay una decisión abierta que depende de ti: **cuándo se descuenta el stock**. Medusa reserva al crear el pedido ([Medusa](https://docs.medusajs.com/resources/commerce-modules/inventory/concepts/index.html.md)); otros sistemas capturan el pago al despachar ([Optimizely](https://certification.optimizely.com/concepts/commerce/order-processing-pipeline/)). Con envío manual conviene reservar al pagar y descontar cuando el operador registra el envío.

Limitación: no hay un estándar único. Lo anterior sale de la documentación de Shopify, WooCommerce y Medusa, más tutoriales de diseño; son fuentes consistentes entre sí, pero ninguna es una norma.

## Conclusiones

Para vender productos con envío externo manual necesitas 33 casos de uso y 21 tablas; el envío se reduce a `envios` y `envio_lineas`, llenadas por el operador.

1. Empieza por catálogo, inventario, clientes, carrito, checkout, pago y pedido: sin ellos no hay venta.
2. Añade el módulo de envío manual con el botón «Entregado» incluido, porque no tendrás seguimiento automático del transportista.
3. Deja postventa y descuentos para una segunda fase; el modelo ya tiene las tablas, pero no hacen falta el primer día.

Decisiones que te tocan: cuándo se descuenta el stock, si habrá compra como invitado, y si quieres guardar el costo real del transporte. Si me dices el motor de base de datos (PostgreSQL o MySQL), te escribo el script SQL de las 21 tablas.

## Fuentes

Consultadas el 2026-12-01. Nivel A = documentación oficial; B = tutoriales técnicos.

| Fuente | Nivel | Uso |
| --- | --- | --- |
| [Shopify: InventoryItem](https://shopify.dev/docs/api/admin-graphql/2026-07/objects/InventoryItem) | A | Inventario ligado a la variante |
| [Shopify: estados de pedido](https://help.shopify.com/en/manual/orders/order-status) | A | Estados separados |
| [Shopify: cumplir pedidos](https://help.shopify.com/en/manual/fulfillment/fulfilling-orders/single-fulfillment?sh_rd=1) | A | Envío manual con guía |
| [Shopify: seguimiento](https://help.shopify.com/manual/orders/status-tracking/add-tracking-numbers?r_done=1) | A | Transportista «Otro» y URL manual |
| [Shopify: gestionar pedidos](https://help.shopify.com/en/manual/locations/managing-orders) | A | «Entregado» depende del transportista |
| [WooCommerce HPOS](https://woocommerce.com/document/installed-database-tables/) | A | Tablas de pedido, direcciones y datos operativos |
| [Medusa: Inventory](https://docs.medusajs.com/v2/resources/commerce-modules/inventory/concepts) | A | Niveles y reservas por ubicación |
| [Medusa: Order Change](https://docs.medusajs.com/resources/commerce-modules/order/order-change/index.html.md) | A | Devoluciones y ediciones como cambios |
| [Kibo: estados](https://docs.kibocommerce.com/help/order-statuses) | A | Estados de pedido, pago y envío |
| [Liferay: estados](https://learn.liferay.com/w/dxp/commerce/order-management/orders/order-management-statuses-reference-guide) | A | Tres tipos de estado |
| [Optimizely: pipeline](https://certification.optimizely.com/concepts/commerce/order-processing-pipeline/) | A | Captura del pago al despachar |
| [OneUptime: esquema MySQL](https://oneuptime.com/blog/post/2026-03-31-mysql-design-schema-for-e-commerce-application/view) | B | Entidades, DECIMAL, índices |
| [Kinda Technical](https://kindatechnical.com/database/designing-e-commerce-database.html) | B | Snapshot en order_items |
| [The Linux Code](https://thelinuxcode.com/how-to-design-a-database-for-a-shopping-cart-2026-edition/) | B | Carrito frente a pedido |
| [Data Interview](https://www.datainterview.com/courses/data-modeling/case-ecommerce-orders) | B | Dinero en enteros, snapshots |
| [Prisma/dev.to](https://dev.to/chinwuba_jeffrey/building-an-e-commerce-backend-auth-cart-and-transactional-orders-with-prisma-3pp4) | B | Precio como recibo |
| [Red Gate: ER de tienda](https://www.red-gate.com/blog/er-diagram-for-online-shop) | B | Entidades básicas |

No abrí cada página completa: usé los extractos de búsqueda de estas fuentes. Si necesitas una cifra o un campo exacto de alguna plataforma, verifícalo en su documentación.
