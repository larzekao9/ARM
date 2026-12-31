# Plan de modificación del ARM por módulos y fases

Estado: **Fase 1 (Catálogo) implementada** (2026-12-09).
Alcance: ordenar la lógica de negocio del ARM en cuatro módulos (catálogo, inventario, pedidos, ventas) y agregar lo que falta para que el ARM se pueda usar solo (crear pedidos a mano y registrar ventas de mostrador).

---

## 1. Decisiones ya tomadas

| # | Decisión | Detalle |
|---|---|---|
| D1 | El ARM funciona solo | No hay agente, ni API externa, ni variables `NOVA_*`. Solo el panel del dueño. |
| D2 | **Catálogo primero, inventario depende de él** | El producto es el dato maestro (nombre, precio, categoría, fotos). El inventario cuenta unidades y movimientos de ese producto. Es la forma estándar en comercio real. |
| D3 | «Llevo control de stock» es un interruptor del negocio | Un negocio sin control de stock tiene catálogo pero no inventario. No se usan trucos. |
| D4 | **Venta = pedido pagado + venta de mostrador** | Se agrega registrar ventas en tienda desde el panel. |
| D5 | Primero se informa y se ordena, después se cambia | Este documento es el informe. Cada fase se aprueba antes de empezar. |
| D6 | **La tabla `ventas` es el único libro de ventas** | Todos los reportes salen de ella. Una venta por pedido se registra en `ventas` cuando se aprueba el pago. |
| D7 | **El dueño puede dar descuentos en el mostrador** | Con motivo obligatorio y queda registrado. Solo dueño o administrador. |
| D8 | **Métodos de pago de mostrador: efectivo, QR y transferencia** | Sin otros por ahora. |
| D9 | **Los reembolsos se restan en los reportes** | Se muestra vendido, reembolsado y neto. En la fase 4 se revisa cómo lo calcula hoy el resumen. |
| D10 | **Pedidos sin cliente usan un cliente genérico «mostrador»** | Una venta o pedido sin cliente identificado queda a nombre de «mostrador». |

Regla de negocio que se conserva: **no se puede vender lo que no hay**. Un producto con stock 0 se muestra como agotado y el sistema no deja venderlo.

---

## 2. Diagnóstico del código actual

Hallazgos verificados leyendo `arm/src/models/` (4 891 líneas en models y controllers).

1. **El stock se modifica desde 6 archivos**: `catalogo`, `datos`, `gestion`, `inventario`, `pedidos` y `postventa`. La misma fórmula SQL («si el negocio no controla stock, no tocar») está copiada en 4 de ellos.
2. **Los pedidos se escriben desde 8 archivos**: `clientes`, `cotizaciones`, `datos`, `envios`, `entregas`, `pedidos`, `pagos` y `postventa`. Nada garantiza que todo cambio de estado deje historial y auditoría.
3. **Un pedido tiene dos sistemas de estado**: la columna antigua `estado` y los tres carriles `pedido_estado`, `pago_estado` y `entrega_estado`. Se mantienen sincronizados a mano. El reporte de ventas todavía define «venta» con la columna antigua (`estado = 'pagado'`).
4. **Dos caminos para crear y editar productos**: publicar un borrador de catálogo (`catalogo.ts`) y el alta suelta (`gestion.ts`), con validaciones distintas.
5. **`datos.ts` mezcla lecturas con lógica pesada**: `guardarPedido` reserva stock y crea el pedido dentro de un archivo llamado «capa de datos».
6. **La zona horaria `America/La_Paz` está fija** dentro de `gestion.ts`.
7. **No hay entrada de datos para ventas**: no se puede crear un pedido ni una venta a mano.
8. **Las pantallas del panel** consultan la base directamente en algunos casos (por ejemplo `views/panel/ui.tsx`).

---

## 3. Estructura objetivo

### 3.1 Módulos y dependencias

```
ventas ──► pedidos ──► inventario ──► catalogo
              │
              └──► pagos, clientes (apoyo)
```

Reglas (se vigilan con una prueba, como `prueba:frontera` en su momento):

- Una flecha significa «puede importar». **Nunca al revés** y nunca ciclos.
- `catalogo` **no importa** `inventario`. Puede mostrar el stock leyéndolo, pero no lo escribe.
- **Solo `inventario` escribe** `productos.stock` y `movimientos_stock`.
- **Solo `pedidos` escribe** la tabla `pedidos` (estados, ítems, historial).
- **Solo `ventas` escribe** el registro de ventas.
- Los pasos que cruzan módulos (por ejemplo «crear producto con stock inicial») viven en `arm/src/casos-de-uso/`, que llama a un módulo y luego al otro.
- Las páginas del panel no consultan la base: llaman a `controllers/`, que llaman a los módulos.

### 3.2 Carpetas

```
arm/src/
  models/
    catalogo/      productos, categorías, variantes, fotos, importación y borrador
    inventario/    stock, movimientos, reservas, mínimos y alertas
    pedidos/       crear, cotizar, cancelar, estados, entrega, envíos, devoluciones
    ventas/        ventas, venta de mostrador y reportes
    (apoyo)        pagos, clientes, cuentas, negocio, configuracion, agenda, conocimiento, historial
  casos-de-uso/    pasos que usan más de un módulo
  controllers/     sesión, permisos y acciones del panel
  views/           componentes del panel
  app/             solo rutas de Next
```

Cada módulo expone una sola puerta, `index.ts`, con sus funciones públicas. Lo demás es interno.

---

## 4. Fases

Cada fase termina con: tipos limpios, `next build` compilando, las **18 suites actuales en verde** y las suites nuevas de esa fase. Una fase no empieza hasta cerrar la anterior.

### Fase 0 · Red de seguridad *(implementada 2026-12-09)*

Objetivo: poder cambiar sin miedo a romper.

- [ ] Hacer un commit con el estado actual *(cambios ya en staging; el usuario ejecuta `git commit` manualmente)*.
- [x] Agregar `prueba:modulos` ([scripts/prueba-modulos.ts](../scripts/prueba-modulos.ts), integrada en `npm run pruebas`): comprueba las reglas de dependencia de la sección 3.1 y falla si alguien las rompe. En F0 `dependencias` y `puertaUnica` son estrictas y las de escritor único/vistas informan (26 avisos iniciales); soporta `--estricto` para vista previa de F5.
- [x] Anotar la línea base: 18 suites en verde, `tsc --noEmit` OK, `next build` OK (17 rutas) y lista completa de funciones públicas actuales (ver sección 9).

Cierre: `prueba:modulos` corre en verde y la línea base quedó documentada (falta solo el `git commit` del usuario).

### Fase 1 · Catálogo *(implementada 2026-12-09)*

Objetivo: un solo camino para definir productos.

- [x] Crear `arm/src/models/catalogo/` (`index.ts`, `validaciones.ts`, `categorias.ts`, `productos.ts`, `extra.ts`, `borrador.ts`) y mover `catalogo.ts`, `catalogo-extra.ts`, `categorias.ts` y la parte de productos de `gestion.ts` (`crearProducto`, `editarProducto`).
- [x] Unificar las validaciones de código, nombre, precio, categoría y mayoreo en `models/catalogo/validaciones.ts`, usado por el alta suelta, la edición y la publicación del borrador.
- [x] `fijarActivo`, `descontinuarProducto` y `reactivarProducto` pasan al catálogo (salen de `inventario.ts`).
- [x] El catálogo deja de escribir stock: la carga inicial pasa a `arm/src/casos-de-uso/alta-producto.ts` (`altaProducto`/`crearProducto` y `publicarBorrador`), que crea/actualiza en catálogo y delega el stock inicial a `inventario.cargarStockInicial`.
- [x] Pruebas: `prueba:catalogo` y `prueba:fotos` actualizadas; nueva `prueba:catalogo-modulo` integrada en `npm run pruebas`.
- [x] `ESTRICTA.escritorCatalogo = true` en `prueba:modulos`: 0 archivos fuera de `models/catalogo/` escriben tablas de catálogo (salvo stock hasta F2).

### Fase 2 · Inventario *(implementada 2026-12-10)*

Objetivo: un solo dueño del stock.

- [x] Crear `arm/src/models/inventario/` (`index.ts`, `movimientos.ts`, `reservas.ts`, `lecturas.ts`) con puerta única `index.ts` y operaciones públicas claras:
  - Escrituras: `reservar`, `liberar`, `descontar`, `reponer`, `ajustar` (`ajustarStock`), `cargarInicial` (`cargarStockInicial`), `fijarMinimo` (`fijarStockMinimo`).
  - Vencimiento: `horasDeReserva`, `liberarReservasVencidas`, `liberarReservasSiHaceFalta`.
  - Lecturas: `leerInventario`, `alertasStockBajo`, `leerMovimientos`.
- [x] Una sola implementación de la regla «negocio sin control de stock → no se toca nada» en `models/inventario/movimientos.ts` (se eliminó la duplicación en `datos.ts`, `pedidos.ts` y `postventa.ts`).
- [x] Todo cambio de stock controlado deja movimiento con tipo, cantidad con signo, stock resultante, referencia y quién lo hizo.
- [x] `datos.ts`, `pedidos.ts`, `postventa.ts` y `casos-de-uso/alta-producto.ts` dejan de escribir SQL de stock y llaman a `models/inventario`. Se eliminó el archivo legado `arm/src/models/inventario.ts`.
- [x] Pruebas: `prueba:inventario` conserva todo y suma concurrencia de 6 clientes por la última unidad; nueva `prueba:inventario-modulo` integrada en `npm run pruebas`.
- [x] `ESTRICTA.escritorInventario = true` en `prueba:modulos`: 0 archivos fuera de `models/inventario/` escriben `productos.stock` ni `movimientos_stock` (avisos reducidos de 20 → 16).

Cierre: `npx tsc --noEmit`, `npm run build` (17/17 rutas) y **21/21 suites** de `npm run pruebas` en verde.

### Fase 3 · Pedidos *(implementada 2026-12-10)*

Objetivo: un solo dueño de los pedidos, con estados limpios, y poder crearlos a mano.

- [x] Crear `arm/src/models/pedidos/` (`index.ts`, `estados.ts`, `historial.ts`, `mostrador.ts`, `crear.ts`, `entregas.ts`, `cotizaciones.ts`, `envios.ts`, `postventa.ts`) con puerta única `index.ts`. Se movieron `pedidos.ts`, `entregas.ts`, `envios.ts`, `cotizaciones.ts`, `postventa.ts`, `historial.ts` y las escrituras/lecturas de pedidos de `datos.ts`.
- [x] **Función única de cambio de estado**: `transicionarPedido` en `models/pedidos/estados.ts` valida transiciones en los tres carriles (`pedido`, `pago`, `envio`), actualiza `pedidos`, escribe `historial_pedido` y registra `auditoria` en la misma transacción. Usada por `crear.ts`, `entregas.ts`, `envios.ts`, `postventa.ts` y `pagos.ts`.
- [x] **Columna antigua `pedidos.estado` eliminada**:
  1. Código y reportes migrados a `pago_estado` + `pedido_estado` (`estadoResumenPedido` para etiquetas).
  2. Migración `0022` ([arm/drizzle/0022_pedidos_sin_estado.sql](../arm/drizzle/0022_pedidos_sin_estado.sql)) aplicada: borra la columna `estado` y el check `pedidos_estado_valido`.
- [x] **Crear pedido manual**: `crearPedidoManual` (y Server Action `crearPedidoManualPanel` en `controllers/panel.ts`): cliente opcional, productos/cantidades, recojo o delivery, montos calculados en servidor y reserva de stock vía `models/inventario`.
- [x] **Cliente genérico «mostrador» (D10)**: `RESOURCE_MOSTRADOR` + `asegurarClienteMostrador` en `models/pedidos/mostrador.ts`, creado automáticamente una sola vez por negocio cuando un pedido no tiene cliente identificado.
- [x] Pruebas: `prueba:f2`, `f3`, `entregas`, `delivery`, `pagos`, `gestion`, `inventario` y `consultas` en verde; nueva `prueba:pedidos-modulo` integrada en `npm run pruebas`.
- [x] `ESTRICTA.escritorPedidos = true` en `prueba:modulos`: 0 archivos fuera de `models/pedidos/` escriben tablas de pedidos (avisos reducidos de 16 → 7, solo F5 vistas).

Cierre: `npx tsc --noEmit`, `npm run build` (17/17 rutas) y **22/22 suites** de `npm run pruebas` en verde.

### Fase 4 · Ventas *(implementada 2026-12-10)*

Objetivo: gestionar ventas y reportes sobre un único registro.

- [x] **Migración `0023`** ([arm/drizzle/0023_ventas_libro.sql](../arm/drizzle/0023_ventas_libro.sql)) aplicada: tablas `ventas`, `venta_items` y `contadores_venta` (códigos `V-0001`), con carga histórica automática de los pedidos ya pagados.
- [x] **Nuevo módulo `arm/src/models/ventas/`** (`index.ts`, `registro.ts`, `reportes.ts`) con puerta única `index.ts`:
  - **Venta de mostrador**: `registrarVentaMostrador` (métodos `efectivo`, `qr`, `transferencia` — D8), calcula montos desde catálogo, asigna cliente genérico «mostrador» por defecto (D10) y descuenta stock vía `models/inventario`.
  - **Descuentos (D7)**: solo dueño/administrador, nunca total negativo, motivo obligatorio y registro en `auditoria`.
  - **Venta por pedido**: `registrarVentaDePedido` se ejecuta automáticamente dentro de la transacción de `aprobarComprobante` (`models/pagos.ts`).
  - **Anulación**: `anularVenta` marca `estado = 'anulada'` (no borra), restituye stock vía `models/inventario.reponer` y audita.
- [x] **Reportes sobre `ventas` y reembolsos (D9)**: `reporteVentas` y `ventasEnRango` reemplazan los cálculos previos de `gestion.ts` (vendido, reembolsado y neto; desglose por origen, método de pago, ticket promedio, top productos y evolución diaria). La zona horaria se lee de `negocios.config` (`zonaHorariaDeNegocio`).
- [x] **Permisos y Server Actions**: acción `"ventas"` en `controllers/permisos.ts`, más `registrarVentaMostradorPanel` y `anularVentaPanel` en `controllers/panel.ts`; `resumen/page.tsx` muestra vendido, reembolsado y neto.
- [x] **Pruebas y regla estricta**: nueva `prueba:ventas` integrada en `npm run pruebas`; `prueba:gestion` y `prueba:consultas` adaptadas al libro `ventas`; `ESTRICTA.escritorVentas = true` en `prueba:modulos`.

Cierre: `npx tsc --noEmit`, `npm run build` (17/17 rutas) y **23/23 suites** de `npm run pruebas` en verde; todos los reportes salen de `ventas`.

### Fase 5 · Panel y cierre *(implementada 2026-12-10)*

Objetivo: dejar el panel coherente con los módulos.

- [x] **Pantalla Ventas nueva** ([arm/src/app/panel/ventas/page.tsx](../arm/src/app/panel/ventas/page.tsx) + entrada en la navegación de [ui.tsx](../arm/src/views/panel/ui.tsx)): KPIs (neto, bruto, reembolsado, hoy), formulario para registrar venta de mostrador (con [selector-productos.tsx](../arm/src/views/panel/selector-productos.tsx), método de pago y descuento con motivo), filtros por origen/método/estado, búsqueda y anulación con motivo.
- [x] **Pantalla Pedidos** ([arm/src/app/panel/pedidos/page.tsx](../arm/src/app/panel/pedidos/page.tsx)): botón y formulario «+ Nuevo pedido» conectado a `crearPedidoManualPanel`.
- [x] **Presentación sin consultas directas a BD**: se creó [arm/src/controllers/consultas.ts](../arm/src/controllers/consultas.ts) y se migraron los 7 archivos restantes de `app/` y `views/` (`api/panel/qr`, `api/publico/fotos`, `mi-negocio`, `panel`, `panel/catalogo`, `panel/pedidos/[codigo]`, `views/panel/ui.tsx`).
- [x] **Documentación actualizada**: `contexto del proyecto` y este documento reflejan el estado final de los 4 módulos.
- [ ] Revisión a mano en el navegador de cada pantalla *(pendiente de recorrido visual del usuario en `npm run dev`)*.

Cierre: `prueba:modulos` en modo estricto (7/7 reglas en verde, 0 fallos, 0 avisos); `npx tsc --noEmit`, `npm run build` (18/18 rutas) y **23/23 suites** de `npm run pruebas` en verde.

---

## 5. Orden y dependencias entre fases

```
F0 ─► F1 catálogo ─► F2 inventario ─► F3 pedidos ─► F4 ventas ─► F5 panel
```

No se saltan fases: cada una se apoya en la anterior. La F1 y la F2 son mayormente movimientos de código; la F3 y la F4 agregan funciones y migraciones.

## 6. Decisiones resueltas (2026-12-09)

Las cinco preguntas abiertas se aprobaron tal como se propusieron. Ya están incorporadas en la sección 1 (D6 a D10) y en las fases 3 y 4.

| Pregunta | Resolución |
|---|---|
| ¿`ventas` es el único libro de ventas? | **Sí** (D6) |
| ¿El dueño puede dar descuentos en el mostrador? | **Sí**, con motivo obligatorio (D7) |
| ¿Métodos de pago de mostrador? | **Efectivo, QR y transferencia** (D8) |
| ¿Los reembolsos se restan en los reportes? | **Sí**; se revisa el cálculo actual en la fase 4 (D9) |
| ¿Pedidos sin cliente? | **Cliente genérico «mostrador»** (D10) |

Pendiente de verificar en código (fase 4): cómo trata hoy el resumen de gestión los reembolsos.

## 7. Riesgos y cómo se controlan

| Riesgo | Control |
|---|---|
| Romper el stock al mover la lógica | Se mantienen las pruebas de concurrencia y se agrega la prueba de «un solo escritor». |
| Perder historial al borrar la columna `estado` | La migración 0022 va después de dejar de usar la columna, y se prueba aplicando todas las migraciones desde cero. |
| Cambios grandes difíciles de revisar | Un commit por fase, con las pruebas en verde en cada uno. |
| Las pruebas usan la base real local | Usan negocios `demo-*`; se recomienda una base de pruebas separada antes de la fase 3. |

## 8. Fuera de alcance

- Ninguna entrada de clientes (chat, WhatsApp, API). El ARM sigue siendo un panel del dueño.
- Agenda, conocimiento, configuración del negocio y registro de cuentas: se mantienen como están.
- Facturación electrónica, múltiples sucursales y múltiples almacenes.

---

## 9. Línea base registrada en Fase 0 (2026-12-09)

### 9.1 Verificación inicial

| Comprobación | Resultado | Detalle |
|---|---|---|
| `npx tsc --noEmit` | ✅ OK | 0 errores de tipos |
| `npm run build` | ✅ OK | Next.js 16.4.6 (Turbopack), 17/17 rutas compiladas |
| `npm run pruebas` (18 suites base) | ✅ OK | `f2`, `f3`, `fotos`, `delivery`, `registro-chat`, `inventario`, `entregas`, `gestion`, `consultas`, `pagos`, `cuentas`, `configuracion`, `importador`, `catalogo`, `pdf`, `configurador`, `agenda`, `roles` |
| `npm run prueba:modulos` | ✅ OK | 0 fallos · 26 avisos (4 de F1 catálogo, 6 de F2 inventario, 9 de F3 pedidos, 0 de F4 ventas, 7 de F5 vistas sin BD) |

### 9.2 Funciones públicas actuales en `arm/src/models/`

| Archivo | Exportaciones públicas |
|---|---|
| `agenda.ts` | `ZONA_POR_DEFECTO`, `ahoraLocal`, `horaValida`, `sumarDias`, `diaDeSemana`, `franjasDelDia`, `franjasLibres`, `nombreDeFecha`, `interpretarFecha`, `interpretarHora`, `configDeAgenda`, `disponibilidadDelDia`, `proximasDisponibilidades`, `agendarCita`, `citasDeCliente`, `citasPorConfirmar`, `citasProximas`, `decidirCita` |
| `almacen.ts` | `guardarImagenPrivada`, `leerImagenPrivada`, `guardarArchivoPrivado`, `MIME_FOTO`, `NOMBRE_FOTO`, `guardarFotoProducto`, `leerFotoProducto`, `borrarFotoProducto` |
| `catalogo.ts` | `guardarDocumento`, `agregarABorrador`, `listarBorrador`, `contarBorrador`, `actualizarBorrador`, `descartarTodoElBorrador`, `publicarBorrador` |
| `catalogo-extra.ts` | `crearVariante`, `listarVariantes`, `agregarImagenProducto`, `listarImagenesProducto`, `eliminarImagenProducto`, `MAX_FOTOS_POR_PRODUCTO`, `fotosDeProductos`, `subirFotoProducto`, `quitarFotoProducto` |
| `categorias.ts` | `limpiarCategoria`, `slugCategoria`, `asegurarCategoria`, `listarCategorias` |
| `clientes.ts` | `extraerDatosDelCliente`, `registrarDatosDelCliente`, `fichaDeCliente`, `agregarDireccionCliente`, `listarDireccionesCliente`, `fijarDireccionPrincipal`, `eliminarDireccionCliente`, `registrarCliente` |
| `configuracion.ts` | `DIAS`, `NOMBRE_DIA`, `limpiarTexto`, `horarioVacio`, `validarHorario`, `horarioATexto`, `enlaceDeMapaValido`, `coordenadasDeEnlace`, `armarUbicacion`, `validarMetodosPago`, `armarPagos`, `validarZonas`, `idDeZona` |
| `conocimiento.ts` | `MAX_CARACTERES_FUENTE`, `MAX_FUENTES`, `partirEnFragmentos`, `palabrasClave`, `buscarEnFragmentos`, `listarFuentes`, `crearFuente`, `publicarFuente`, `eliminarFuente`, `buscarConocimiento` |
| `cotizaciones.ts` | `extraerDatosDelivery`, `faltantesDelivery`, `abrirDelivery`, `deliveryDeCliente`, `registrarDatosDelivery`, `cotizarEnvioDePedido`, `elegirPagoEnvio`, `abrirTareaPedirDelivery`, `marcarDeliveryPedido`, `deliveryYaPedido`, `cotizacionesPendientes`, `deliveriesPorPedir`, `cotizacionDePedido` |
| `cuentas.ts` | `hashClave`, `claveCorrecta`, `normalizarEmail`, `crearTenantId`, `PLANES`, `configInicial`, `validarAlta`, `crearNegocioYCuenta`, `verificarCuenta` |
| `datos.ts` | `leerCatalogo`, `leerTarifas`, `leerPedidos`, `anularPedidoPendiente`, `pedidosSinPagarDe`, `guardarPedido`, `leerTareasHumanas` |
| `entregas.ts` | `ETIQUETA_ENTREGA`, `siguienteEntrega`, `avanzarEntrega`, `entregasPendientes` |
| `envios.ts` | `crearEnvio`, `marcarEnvioEntregado`, `registrarIncidenciaEnvio`, `listarEnviosDePedido` |
| `gestion.ts` | `ZONA_HORARIA`, `resumenDeGestion`, `listarPedidos`, `detalleDePedido`, `listarClientes`, `editarProducto`, `crearProducto`, `fechaLocal`, `ventasEntre` |
| `historial.ts` | `registrarHistorial`, `leerHistorialPedido` |
| `inventario.ts` | `horasDeReserva`, `ajustarStock`, `fijarActivo`, `liberarReservasVencidas`, `liberarReservasSiHaceFalta`, `leerInventario`, `fijarStockMinimo`, `alertasStockBajo`, `leerMovimientos` |
| `negocio.ts` | `cargarNegocio`, `qrVigente`, `leerQrPago` |
| `pagos.ts` | `validarDatos`, `pedidoPorPagarDe`, `envioPorPagarDe`, `registrarComprobante`, `aprobarComprobante`, `rechazarComprobante`, `comprobantesPorValidar`, `leerComprobanteDe` |
| `pedidos.ts` | `cotizarCarritoDe`, `crearPedidoDe`, `cancelarPedido` |
| `postventa.ts` | `solicitarDevolucion`, `aprobarDevolucion`, `rechazarDevolucion`, `recibirDevolucion`, `registrarReembolso`, `listarDevoluciones` |

### 9.3 Funciones públicas actuales en `arm/src/controllers/`

| Archivo | Exportaciones públicas |
|---|---|
| `mi-negocio.ts` | `guardarNegocio`, `guardarHorario`, `guardarUbicacion`, `guardarPagos`, `guardarEnvios`, `interpretarMensaje`, `aplicarCambio`, `publicar`, `despublicar`, `subirCatalogo`, `guardarBorradorAccion`, `publicarCatalogo`, `descartarBorrador`, `agregarConocimiento`, `publicarConocimiento`, `eliminarConocimiento` |
| `panel.ts` | `entrar`, `salir`, `aprobar`, `rechazar`, `confirmarCita`, `cancelarCita`, `moverStock`, `guardarStockMinimoPanel`, `descontinuar`, `reactivar`, `avanzarEntregaPanel`, `cotizarDeliveryPanel`, `pedirDeliveryPanel`, `despacharEnvioPanel`, `entregarEnvioPanel`, `incidenciaEnvioPanel`, `cancelarPedidoPanel`, `aprobarDevolucionPanel`, `rechazarDevolucionPanel`, `recibirDevolucionPanel`, `reembolsarPedidoPanel`, `crearProductoPanel`, `guardarProducto`, `subirFotoProductoPanel`, `quitarFotoProductoPanel`, `preguntar` |
| `permisos.ts` | `ROLES`, `esRol`, `puede` |
| `registro.ts` | `registrar` |
| `sesion.ts` | `COOKIE`, `TENANT_DEL_PANEL`, `credencialesValidas`, `crearToken`, `leerToken`, `sesionActual`, `opcionesCookie` |
