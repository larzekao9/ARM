# Plan de arquitectura: ARM + Nova

Fecha: 2026-12-02
Estado: propuesta para aprobar. Todavía no se ha cambiado ningún código.

## 1. Idea en una frase

Dos productos **completamente separados** que hoy están mezclados en un solo código:

- **ARM del negocio:** el sistema de gestión de un negocio que vende productos. Tiene los casos de uso del negocio (catálogo, inventario, pedidos, pagos, envíos, devoluciones) y **su propia base de datos**. Funciona solo, con o sin Nova.
- **Nova:** el agente de IA que atiende y vende por WhatsApp. Es **un cliente del ARM**: no guarda datos del negocio, los pide al ARM por una API.

Las personas siguen validando lo importante: pagos, cotización de delivery con empresas externas, devoluciones y descuentos.

Beneficio: el ARM se puede vender y usar sin Nova, y Nova se puede conectar a otro sistema que cumpla el mismo contrato (otra tienda, otro ERP) o usar para otra cosa.

## 2. Decisiones ya tomadas

| Decisión | Elegido |
|---|---|
| Base de datos del ARM | **Opción A:** una base **separada de Nova**, compartida entre negocios y filtrada por `tenant_id`. |
| Cambio futuro a una base por negocio (opción B) | Posible sin tocar a Nova, porque Nova solo habla con la API. |
| Pago | Manual: comprobante validado por una persona. |
| Delivery | Zona fija **o** cotización manual con empresa externa, hecha por una persona. |
| Rol de Nova | Conversa y propone; nunca confirma pagos ni calcula montos. |

## 3. Arquitectura

```
Cliente ──WhatsApp (Kapso)──▶ NOVA ───── contrato (API) ─────▶ ARM
                              conversa, entiende,               catálogo, inventario, clientes,
                              propone, comunica                 pedidos, pagos, envíos, devoluciones
                                  ▲                             tareas humanas, políticas, agenda
                                  │                                       │
                                  └──── eventos (pago aprobado, ◀─────────┤
                                        envío cotizado, en camino)        ▼
                                                                  Base de datos del ARM
                                                                          ▲
                                                  Personas ───────────────┘
                                                  (dueño: panel del ARM)
```

| | Nova | ARM |
|---|---|---|
| Qué es | El empleado que conversa | El sistema donde vive el negocio |
| Datos propios | Memoria de conversación, uso del modelo, tabla pequeña número→negocio | Todo lo del negocio |
| Acceso a datos del negocio | Solo por API | Directo |
| Reglas que cumple | Guardia de salida, plantillas de rubro, no inventar, anti-inyección | Totales, stock, estados, permisos |
| Usuarios | Clientes por WhatsApp | Dueño y personal por el panel |

### 3.1 Reglas de separación (para que quede ordenado)

Son cuatro piezas con una frontera clara: **ARM**, **Nova**, **contrato** y **bases de datos**.

| | ARM del negocio | Nova |
|---|---|---|
| Carpeta | `arm` | `agente` |
| Aplicación | Propia (panel y API) | Propia (agente y canal WhatsApp) |
| Base de datos | **La del negocio** (todo lo de la sección 6) | Una **pequeña y propia**: memoria de conversación, uso del modelo y canales |
| Variables de entorno | `DATABASE_URL` del ARM, clave de servicio, sesión del panel | Modelo (`NOVA_MODEL`...), Kapso, URL y clave de servicio del ARM |
| Se despliega | Por separado | Por separado |
| Se prueba | Con sus propias pruebas, **sin IA** | Con evals y escenarios contra un ARM real o simulado |

**Reglas de dependencia** (se vigilan con una comprobación automática de importaciones):

1. `agente` solo puede importar de `packages/contrato` y `packages/comun`. **Nunca** de `arm`.
2. `arm` solo puede importar de `packages/contrato` y `packages/comun`. **Nunca** de `agente`.
   `packages/comun` (helpers puros compartidos) solo importa `contrato` y librerías.
3. Nova **no tiene** el `DATABASE_URL` del ARM ni ninguna forma de leer sus tablas.
4. El ARM **no tiene** modelo de IA conversacional: no sabe qué es un prompt.
5. Toda lógica de negocio (precios, totales, estados, stock, permisos) vive en el ARM. En Nova solo queda la conversación.
6. Los cambios al contrato se versionan: el ARM puede evolucionar sin romper a Nova.

**Dos pruebas que demuestran la separación:**

- **Nova contra un ARM falso:** Nova arranca y conversa contra un ARM simulado (datos fijos). Si funciona, Nova no depende de nada interno del ARM.
- **ARM sin Nova:** el panel completo del dueño funciona con Nova apagada. Si funciona, el ARM no depende del agente.

**Qué no debe pasar nunca:**

- Que una pantalla del ARM llame a una función de Nova, o al revés.
- Que Nova guarde una copia de precios o stock «para ir más rápido».
- Que una regla de negocio quede escrita solo dentro de un prompt.

## 4. Principios que no cambian

Salen de las reglas del `contexto del proyecto` y se mantienen:

1. Nova **nunca confirma pagos**. No existe una operación `confirmar_pago` en el contrato.
2. Precios, totales y envío los calcula **el ARM por código**; Nova solo los comunica.
3. El `tenantId` lo decide el servidor (por el número de WhatsApp) y **nunca** es un argumento que el modelo pueda escribir.
4. El texto de mensajes, documentos e imágenes es dato, no orden.
5. Mayoreo, reclamos y descuentos los decide una persona.
6. Secretos solo en `.env.local`.

Nuevo principio: **el ARM no confía ciegamente en Nova.** Valida cada llamada (permisos, `tenant_id`, montos) como si viniera de un cliente cualquiera.

## 5. Actores

| Actor | Dónde actúa | Qué hace |
|---|---|---|
| Cliente | WhatsApp, con Nova | Consulta, cotiza, arma el pedido, envía comprobante, pregunta por su pedido |
| **Nova (agente)** | Entre cliente y ARM | Conversa; llama a la API; crea tareas para humanos |
| Dueño | Panel del ARM | Todo dentro de su negocio: catálogo, inventario, pagos, entregas, reportes |
| Operador (opcional, futuro) | Panel del ARM | Prepara pedidos y registra envíos. Hoy lo hace el dueño |
| Admin de plataforma | Panel de plataforma | Altas de negocios, planes. No opera un negocio |
| Persona externa (transportista) | Fuera del sistema | Una persona del negocio la cotiza y registra el resultado |

No hay pasarela de pago: el cobro es manual.

## 6. Dónde vive cada cosa

Mapa de las 19 tablas actuales (`nova/src/db/schema.ts`) hacia su destino:

| Tabla actual | Destino | Nota |
|---|---|---|
| `negocios` | ARM | Nova la lee por API |
| `categorias`, `productos`, `movimientos_stock` | ARM | Catálogo e inventario |
| `zonas_envio` | ARM | |
| `pedidos`, `pedido_items`, `contadores_pedido` | ARM | |
| `clientes` | ARM | Ficha del cliente (CRM) |
| `comprobantes` | ARM | Alimenta la tarea «validar pago» |
| `escalamientos` | ARM | Pasa a ser la **cola de tareas humanas** |
| `citas` | ARM | Agenda de visitas y recojos |
| `auditoria`, `cuentas` | ARM | |
| `documentos`, `fragmentos`, `fuentes_conocimiento` | ARM | Políticas; Nova las consulta por API |
| `catalogo_borrador` | ARM | Importación con borrador |
| `uso_modelo` | **Nova** | Coste del modelo |
| Memoria de conversación (`@mastra/pg`) | **Nova** | |
| `canales` (nueva) | **Nova** | número de WhatsApp → `tenant_id` |

Pendiente de decidir quién guarda `canales` (ver sección 14).

## 7. El contrato Nova ↔ ARM

Es la pieza clave. Cada operación recibe el `tenant_id` del servidor de Nova, **no del modelo**.

### Nova pregunta al ARM

| Operación | Devuelve | Quién calcula |
|---|---|---|
| `obtener_negocio` | Nombre, tono, horario, ubicación, formas de pago, rubro | ARM |
| `buscar_productos(texto)` | Productos con precio y disponibilidad | ARM |
| `cotizar_carrito(items, entrega, zona)` | Subtotal, envío, total, o estado «envío por cotizar» | **ARM** |
| `crear_pedido(items, entrega, zona, dirección)` | Pedido con código, total y plazo de pago | **ARM** |
| `estado_pedido(cliente)` | Estado de pedido, pago y envío | ARM |
| `registrar_comprobante(pedido, imagen)` | Comprobante «por validar» | ARM |
| `consultar_politicas(texto)` | Fragmentos de política publicados | ARM |
| `agenda_disponible` / `reservar_cita` | Franjas libres / cita «por confirmar» | ARM |
| `guardar_dato_cliente(nombre, dirección)` | Ficha actualizada | ARM |
| `crear_tarea_humana(tipo, resumen)` | Tarea abierta | ARM |
| `solicitar_devolucion(pedido, items, motivo)` | Solicitud de devolución «solicitada» + tarea humana `devolucion` (monto estimado calculado por ARM) | **ARM** |
| `cancelar_pedido(cliente, codigo)` | Pedido cancelado (con liberación de stock e historial) o rechazo `ya_pagado` / `ya_despachado` que deriva a persona | **ARM** |

### El ARM avisa a Nova (eventos)

El ARM notifica a Nova cuando una persona hace algo, para que Nova avise al cliente por WhatsApp:

- `pago_aprobado` / `pago_rechazado`
- `envio_cotizado` (con el costo y el total final)
- `pedido_en_camino` / `pedido_listo_para_recoger` / `pedido_entregado`
- `cita_confirmada`
- `devolucion_aprobada`

Esto resuelve un pendiente actual: «avisar al cliente por WhatsApp en cada cambio».

### Lo que **no** existe en el contrato

`confirmar_pago`, `editar_precio`, `ajustar_stock`, `aplicar_descuento`. Son acciones de personas, solo desde el panel.

### Seguridad entre servicios

- Nova se autentica ante el ARM con una clave de servicio (en `.env.local`).
- El ARM valida `tenant_id` en cada llamada y registra en `auditoria` quién la hizo.

## 8. Casos de uso del ARM

Son **38 casos de uso en 11 módulos**. Salen de los 33 del documento `casos-de-uso-y-base-de-datos-tienda.md`, sin los dos que no aplican (registrarse con contraseña y cobrar con pasarela) y con los que añaden Nova, el pago manual y las tareas humanas.

**Quién:** *Dueño* usa el panel del ARM. *Nova* llama a la API por el cliente. *Sistema* es automático.
**Hoy:** estado actual en el proyecto Nova. «Parcial» = existe una parte; «No» = no existe.

| Módulo | Caso de uso | Quién | Hoy | Fase |
|---|---|---|---|---|
| **1. Catálogo** | Crear, editar y desactivar un producto | Dueño | Parcial (edita y descontinúa; falta el alta suelta) | F3 |
| | Importar catálogo (Excel, CSV, PDF) con borrador y publicar | Dueño | Sí | — |
| | Definir variantes (talla, color) | Dueño | No | F3 |
| | Organizar categorías y subir imágenes | Dueño | Parcial (sin imágenes) | F3 |
| | Buscar y filtrar productos | Nova | Sí | — |
| | Ver el detalle de un producto | Nova | Sí | — |
| **2. Inventario** | Registrar entrada de mercadería | Dueño | Sí | — |
| | Ajustar stock (merma, conteo, error) | Dueño | Sí | — |
| | Reservar stock al pedir y liberarlo si no se paga | Sistema | Sí | F2 (revisar cuándo) |
| | Alertar stock bajo | Sistema | Parcial (sin mínimo por producto) | F3 |
| **3. Clientes** | Guardar la ficha del cliente (nombre, dirección) | Nova | Sí | — |
| | Guardar y editar varias direcciones | Nova | Parcial (una sola) | F3 |
| | Ver clientes y cuánto compró cada uno | Dueño | Sí | — |
| **4. Cotización** | Cotizar un carrito (subtotal, envío, total) | Nova | Sí (sin descuento ni impuestos) | F2 (envío por cotizar) |
| | Crear descuentos y cambiar precios | Dueño | Parcial (precios sí, descuentos no) | F6 |
| **5. Pedido** | Crear el pedido | Nova | Sí | — |
| | Ver el listado y el detalle de pedidos | Dueño | Sí | — |
| | Consultar el estado de mi pedido | Nova | Sí | — |
| | Cancelar un pedido antes de enviarlo | Dueño o Nova | Parcial (solo por vencimiento o reemplazo) | F3 |
| **6. Pago** | Registrar el comprobante de pago | Nova | Sí | — |
| | Aprobar o rechazar el pago | **Dueño** | Sí | — |
| | Reintentar un pago rechazado | Nova | No verificado | F2 |
| **7. Envío** | **Cotizar el delivery con una empresa externa** | **Dueño** | No | F2 |
| | Registrar el envío con transportista y guía | Dueño | Parcial (solo estado, sin transportista ni guía) | F3 |
| | Marcar listo para recoger, en camino o entregado | Dueño | Sí | — |
| | Registrar un envío parcial o una incidencia | Dueño | No | F3 |
| | Avisar al cliente cada cambio de entrega | Sistema | No (necesita Kapso) | F4 |
| **8. Postventa** | Solicitar una devolución | Nova | No | F3 |
| | Aprobar, recibir y reintegrar | Dueño | No | F3 |
| | Reembolsar el pago | Dueño | No | F3 |
| **9. Tareas humanas** | Ver la cola de tareas pendientes | Dueño | Parcial (hoy solo casos escalados en `/panel`) | F2 |
| | Resolver mayoreo, descuento o reclamo | **Dueño** | Parcial (Nova escala; la respuesta se da fuera del sistema) | F2 |
| **10. Políticas y agenda** | Cargar y publicar las políticas del negocio | Dueño | Sí | — |
| | Confirmar visitas y recojos agendados | Dueño | Sí | — |
| **11. Administración** | Configurar el negocio (horario, ubicación, pagos, zonas) | Dueño | Sí | — |
| | Gestionar usuarios y roles | Dueño | Parcial (solo dueño y admin) | F6 |
| | Ver reportes de ventas, stock y clientes | Dueño | Sí | — |
| | Hacer preguntas en lenguaje natural sobre los datos | Dueño | Sí | — |

**Balance:** 20 casos ya funcionan, 10 funcionan en parte y 8 no existen.

**Casos que requieren a una persona** (la IA no decide): aprobar el pago, cotizar el delivery externo, resolver mayoreo y descuentos, aprobar devoluciones y reembolsos, confirmar citas y marcar el avance de la entrega.

**Casos propios de Nova** (no son del ARM): conversar, pase a humano, políticas por significado, visión de pieza, audio, anti-inyección y guardia de salida.

## 9. Modelo de datos objetivo del ARM

Regla: el pedido guarda una **copia congelada** de lo que se compró (nombre, precio, dirección) y los cambios posteriores son registros nuevos.

| Grupo | Tabla | Estado |
|---|---|---|
| Negocio | `negocios`, `cuentas`, `auditoria` | Existe |
| Catálogo | `categorias`, `productos` | Existe |
| | `variantes`, `imagenes_producto` | **Nueva** |
| Inventario | `movimientos_stock` | Existe |
| | `ubicaciones`, `niveles_inventario` | Futura (varios almacenes) |
| Clientes | `clientes` | Existe |
| | `direcciones` | **Nueva** |
| Pedido | `pedidos`, `pedido_items` | Existe; se separan los estados |
| | `historial_pedido` | **Nueva** (cada cambio de estado) |
| Pago | `comprobantes` | Existe |
| Envío | `zonas_envio` | Existe |
| | `envios`, `envio_lineas` | **Nueva** (transportista, guía, parciales) |
| | `cotizaciones_envio` | **Nueva** (cotización manual por pedido) |
| Postventa | `devoluciones`, `devolucion_lineas`, `reembolsos` | **Nueva** |
| Tareas | `tareas_humanas` (evolución de `escalamientos`) | Evoluciona |
| Políticas | `documentos`, `fragmentos`, `fuentes_conocimiento` | Existe |
| Agenda | `citas` | Existe |
| Descuentos | `descuentos` | Futura (F6) |

## 10. Estados: tres carriles separados

Hoy el pedido mezcla pago y pedido en una sola columna. Se separan:

| Carril | Secuencia | Quién lo mueve |
|---|---|---|
| **Pedido** | Creado → Confirmado → Completado · Cancelado | Sistema / persona |
| **Pago** | Pendiente → Por validar → Pagado · Rechazado → Reembolsado | Nova registra el comprobante; **persona** aprueba |
| **Envío** | Por cotizar → Cotizado → Preparando → En camino / Listo para recoger → Entregado | **Persona** |

El operador solo prepara pedidos con pago en **Pagado**. Cada cambio se anota en `historial_pedido`.

## 11. Cola de tareas humanas y delivery cotizado

Las personas trabajan sobre una **cola única** de tareas que Nova crea y un humano resuelve:

| Tarea | La crea | La resuelve | Resultado |
|---|---|---|---|
| Validar pago | Nova (al recibir comprobante) | Dueño | Pago aprobado o rechazado |
| **Cotizar delivery** | Nova (cliente pidió delivery externo) | Dueño, con la empresa externa | Costo y transportista registrados |
| Mayoreo o descuento | Nova | Dueño | Respuesta al cliente |
| Reclamo o devolución | Nova | Dueño | Devolución aprobada o rechazada |
| Confirmar cita | Nova | Dueño | Cita confirmada |

### Flujo de delivery cotizado

1. El cliente pide delivery y da su dirección.
2. El ARM crea el pedido con envío **«por cotizar»** y una tarea «cotizar delivery».
3. Nova avisa al cliente: «Una persona cotizará su envío y le confirmaré el total.»
4. El dueño cotiza con la empresa externa y registra costo y transportista.
5. El ARM calcula el total final y emite el evento `envio_cotizado`.
6. Nova informa el total al cliente y sigue el cobro.

Si el negocio tiene zonas fijas, el paso 2 no genera tarea: el envío se calcula por zona como hoy.

## 12. Estructura del proyecto

**Estructura real desde F1.4 (2026-12-02).** La raíz del repositorio git es `nova/`. La propuesta inicial de este plan (carpetas `dominio/`, `api/`, `agente/`, `canales/`, y todo dentro de una carpeta `apps/`) se simplificó: `arm/` y `agente/` están directamente en la raíz, y los módulos quedaron planos dentro de cada una, con los mismos nombres que ya tenían.

```
nova/                              (raíz del repositorio git)
├── arm/                           ARM del negocio, aplicación Next propia (puerto 3000)
│   ├── src/app/                   Pantallas (panel, mi-negocio, registro, probar, demo/negocio) y APIs (api/arm/v1, api/panel, api/probar)
│   ├── src/db/                    Esquema y semilla de la base del negocio
│   ├── src/panel/                 Sesión y permisos del panel
│   ├── src/*.ts                   Dominio: catalogo, inventario, pedidos, pagos, entregas, gestion, agenda,
│   │                              clientes, conocimiento, importador*, consultas, configurador...
│   ├── src/adaptador-local.ts     Implementa el contrato del lado del ARM (lo usan la API y las pruebas)
│   └── drizzle/                   Migraciones de la base del negocio
├── agente/                        Agente de IA (Nova), aplicación Next propia (puerto 3200)
│   ├── src/nova/                Pipeline, agents/, tools/, media/, guardia, privacidad, router, recuperacion, carrito, atajos, uso
│   ├── src/nova/db/             Base PROPIA de Nova: uso del modelo (y, en la misma base, la memoria de conversación)
│   ├── src/arm-cliente/           Cliente HTTP del ARM (`arm`); `usarArm` solo para pruebas
│   ├── src/app/                   Chat web (/chat, /demo) y API /api/nova/v1/chat
│   └── drizzle/                   Migraciones de la base propia de Nova
├── packages/                      Lo único compartido (alias `@nova/*`, sin npm workspaces)
│   ├── contrato/                  Tipos (zod) del contrato + interfaz ArmClient
│   ├── comun/                     Helpers puros: búsqueda, zonas, intenciones, imagen, pdf, fechas, inyección, rubros, modelo, traza, servicio
│   └── chat-ui/                   Componente del chat que usan las dos aplicaciones
├── scripts/  evals/               Pruebas integradas (importan las dos aplicaciones)
├── data/  storage/                Datos de ejemplo y comprobantes (solo los usa el ARM)
├── docs/                          Este plan, requerimientos, investigación y casos de uso
└── contexto del proyecto
```

Flecha de dependencias permitida: `nova → contrato ← arm`, y ambos → `comun`. Nunca `nova → arm` ni `arm → nova`. La vigila `npm run prueba:frontera`.

Qué hay en cada lado:

- **`agente`:** el agente y su canal. Aún sin el webhook de Kapso (F4).
- **`arm`:** todo lo del negocio, incluidas las pantallas de IA del dueño (`consultas`, `configurador`, lectura de PDF con IA), que siguen aquí por la decisión 7 de la sección 14 y usan `@nova/comun/model`.
- **Lo compartido (`packages/comun`):** solo código puro que necesitan los dos lados; si algo de aquí empieza a tocar datos del negocio, debe volver al ARM.

Qué falta de la propuesta inicial: la tabla `canales` (número de WhatsApp → negocio) de Nova, que se creará en F4, y un `.env` separado por app (hoy comparten el de la raíz por enlace simbólico).

## 13. Plan por fases

Cada fase termina con las pruebas en verde. No se pasa a la siguiente con pruebas rotas.

### F0 — Trazar la frontera dentro del código actual

- Definir la interfaz `ArmClient` (las operaciones de la sección 7) en `packages/contrato`.
- Hacer que Nova acceda a datos **solo** a través de esa interfaz, implementada primero con las consultas directas de hoy (adaptador «en el mismo proceso»).
- Mover la guardia, el pipeline y las herramientas para que no importen `db/` directamente.
- **Listo cuando:** `npm run verificar` pasa igual que antes y Nova no importa nada de `db/` fuera del adaptador.
- Riesgo bajo: no cambia el comportamiento.

### F1 — Extraer el ARM como aplicación aparte

F1 es grande, así que se hace en **cuatro sub-pasos**, cada uno con su propia revisión. La idea es probar el contrato por HTTP **antes** de mover carpetas: si algo falla, se ve con el código aún en un solo lugar.

**Línea base (estado al cerrar F0, 2026-12-02):** `tsc` sin errores; `npm run pruebas` todo OK; `npm run evals` entre 30 y 32 de 34, con las evals 2 y 7 fallando (la 7 falla 3 de 3: el pedido se crea bien, pero el modelo responde con la frase de «lo decide una persona» en vez del total). Cada sub-paso debe quedar **igual o mejor**, nunca peor.

| Sub-paso | Qué se hace | Listo cuando |
|---|---|---|
| **F1.1** API del ARM | El ARM expone el contrato como API HTTP (rutas dentro de la app actual), con clave de servicio y validación de `tenantId`. Pruebas de contrato que comparan la API con el adaptador local | Cada operación del contrato responde igual por HTTP que por el adaptador local |
| **F1.2** Cliente HTTP | `ArmClientHttp` para Nova, activable con `ARM_URL`. Los datos que no viajan por HTTP (el lector de comprobantes, los bytes) se rediseñan en el contrato | Con `ARM_URL` puesto, `pruebas` y `evals` dan lo mismo que la línea base |
| **F1.3** Saldar la deuda de F0 | El ARM calcula los totales (`crearPedido` recibe solo ítems y entrega); los 8 módulos de dominio que Nova aún importa pasan a operaciones del contrato; se depuran los «apoyos de F0» | La prueba de frontera falla si Nova importa cualquier módulo del ARM; `crearPedido` ya no recibe montos |
| **F1.4** Separación física | Monorepo (`arm`, `agente`, `packages/contrato`, `packages/comun`, `packages/chat-ui`), dos bases de datos (la de Nova: memoria, uso del modelo y, más adelante, canales), `.env` separados | Nova arranca sin el `DATABASE_URL` del ARM; el ARM funciona con Nova apagada; la comprobación de importaciones pasa |

Decisiones de diseño de F1:

- **Autenticación entre servicios:** clave de servicio en `Authorization: Bearer`, guardada solo en `.env.local` de cada app. El ARM rechaza cualquier llamada sin ella y valida el `tenantId` en cada operación.
- **Pruebas de contrato:** la misma batería corre contra el adaptador local y contra el cliente HTTP; así se detecta cualquier diferencia.
- **Comprobantes de pago:** Nova lee el comprobante (visión) y envía al ARM la imagen más los datos ya leídos. El ARM valida y guarda; no vuelve a leerlo con IA.
- **«Probar mi agente» del panel** (hoy `/probar`): el panel del ARM llamará a Nova por HTTP (`NOVA_URL`), sin importar su código.
- **Latencia:** se mide en F1.2. Si hace falta, se cachea `obtenerNegocio` durante un turno, nada más.

**Resultado de F1.1 a F1.3 (2026-12-02):**

- **F1.1 hecha.** API en `src/app/api/arm/v1/[operacion]/route.ts`. La ruta no puede declarar `runtime` (incompatible con `cacheComponents`); solo se vio al correr contra un servidor real, no con las pruebas que llaman al handler.
- **F1.2 hecha.** `ArmClientHttp` (`src/arm-cliente/http.ts`) y selección por `ARM_URL`. `registrarComprobante` recibe la imagen en base64 más los datos que Nova ya leyó (`undefined` = sin lector, `null` = no pudo leerla).
- **F1.3 hecha.** El ARM calcula los montos: `crearPedido` solo recibe `{productoId, cantidad}` y descarta cualquier monto enviado (`src/nova/pedidos.ts`). Nova ya no importa ningún módulo del ARM.
- **Código compartido nuevo: `comun`.** No estaba en el plan original. Hay helpers puros que usan los dos lados (búsqueda en el catálogo, zonas, detectores de intención, tipo de imagen, texto de PDF, fechas, inyección, raíz del proyecto, selección de modelo y plantillas de rubro). En F1.4 será `packages/comun`. Regla: `comun` solo importa contrato y librerías.
- **Medición (Qwen3 8B):** 26 de 26 suites en modo local y en modo HTTP (≈390 llamadas, 0 errores 500). Evals sobre HTTP: 31 de 34 (fallan la 2, la 7 y la 15). La línea base sigue teniendo la 2 y la 7 fijas y 1 o 2 más que cambian entre corridas.
- **F1.4 hecha (2026-12-02).** Tres pasos: (a) dominio del negocio en carpeta propia; (b) base de datos propia de Nova (`nova_agente`, con el uso del modelo y la memoria de conversación) y `NOVA_DATABASE_URL`; (c) estructura final `arm`, `agente`, `packages/contrato`, `packages/comun` y `packages/chat-ui`, con alias `@nova/*` y sin npm workspaces (comparten el `node_modules` de la raíz).
- **Nova expone su chat por HTTP** (`/api/nova/v1/chat`, clave de servicio y negocio por encabezado) y el «Probar mi agente» del ARM lo reenvía. Con Nova apagada el ARM sigue funcionando y responde 503 en esa función.
- **Criterios de F1 cumplidos:** Nova arranca sin la base del ARM (probado con una `DATABASE_URL` inválida y 0 conexiones); el ARM funciona con Nova apagada; la comprobación de importaciones pasa con reglas por carpeta; las dos apps compilan para producción (`next build`).
- **Medición final (Qwen3 8B):** 26 de 26 suites en modo local y HTTP; evals sobre HTTP 32 de 34 (fallan la 6 y la 7).
- **Quedan abiertas:** la eval 7, la decisión 7 (IA del panel dentro del ARM), un `.env` por app al desplegar (hoy un `.env.local` con enlaces simbólicos) y la revisión visual de las páginas tras la mudanza.

### F2 — Estados separados y tareas humanas

- Separar estado de pedido, de pago y de envío; añadir `historial_pedido`.
- Convertir `escalamientos` en `tareas_humanas` (con tipos de la sección 11).
- Implementar el **delivery cotizado**: estado «por cotizar», `cotizaciones_envio` y evento `envio_cotizado`.
- Definir la política de stock (sección 14).
- **Listo cuando:** un pedido con delivery externo recorre el flujo completo de la sección 11 en pruebas.

### F3 — Casos de uso que faltan

En este orden de prioridad:

1. Devoluciones y reembolsos.
2. Envíos con transportista y guía; envíos parciales.
3. Cancelación del pedido por el cliente.
4. Alta de producto suelto y stock mínimo por producto.
5. Variantes (talla y color), si el piloto las necesita.
6. Direcciones múltiples e imágenes de producto.

### F4 — Kapso y despliegue

- Webhook de Kapso con firma, que arma un `MensajeEntrante` y llama a `procesarMensaje`.
- Eventos del ARM → Nova → aviso al cliente por WhatsApp.
- Despliegue de las dos apps y base de datos en la nube.

### F5 — Piloto real

- Una ferretería real. Medir con un modelo mayor (DeepSeek V4 Flash u otro) antes de abrirlo a clientes.

### F6 — Plataforma y extras

- Descuentos, impuestos y factura.
- Roles de equipo (operador).
- Sincronización con sistemas externos de inventario.
- Seguridad por fila en la base (RLS).
- Planes, cobro real y límites de uso.

## 14. Decisiones pendientes

| # | Decisión | Recomendación |
|---|---|---|
| 1 | **Cuándo se descuenta el stock.** Confirmado en F2 (2026-12-02) | **Resuelto:** el stock se reserva al crear el pedido (descontado del disponible con movimiento `reserva` y plazo de 24 h), queda en firme al aprobar el pago (sin doble descuento; nunca vence) y se libera (`liberacion`) si el pedido se cancela, vence o se reemplaza |
| 2 | **Dónde vive `canales`** (número → negocio) | En Nova, registrada cuando el ARM da de alta el negocio |
| 3 | **Monorepo o dos repositorios** | Monorepo con workspaces mientras trabaja una sola persona |
| 4 | **Variantes en el piloto** | Solo si el piloto vende ropa o electro con muchos colores y tallas |
| 5 | **Significado de «ARM»** | En el `contexto del proyecto` «ARM» era el sistema del equipo de ventas (vendedores y comisiones), ya descartado. Redefinirlo allí como «el sistema de gestión del negocio, separado de Nova» |
| 6 | **Costo real del transporte** | Guardarlo en `cotizaciones_envio` para calcular margen |
| 7 | **Funciones con IA del panel del dueño** (leer PDF con IA, chat configurador, asistente de consulta): hoy usan un modelo, pero son del ARM | Para no romper la regla «el ARM no tiene IA conversacional»: dejarlas en un módulo aislado y opcional del ARM con su propia variable de modelo, y valorar moverlas más adelante a Nova como un segundo agente para el dueño que consulte la API del ARM |

## 15. Riesgos

| Riesgo | Mitigación |
|---|---|
| Romper lo que ya funciona (641 comprobaciones, 34 evals, 64 escenarios) | F0 no cambia comportamiento; cada fase exige pruebas en verde antes de seguir |
| La guardia de salida necesita datos del catálogo y de tarifas para validar montos | Los obtiene del contrato; en F0 se verifica que no pierde cobertura |
| Latencia extra por la llamada HTTP | Medirla en F1; cachear solo `obtener_negocio` |
| Que la separación se vaya erosionando con el tiempo (un atajo que importa del otro lado) | Comprobación automática de importaciones en `npm run verificar` y las dos pruebas de la sección 3.1 |
| Dos aplicaciones aumentan el trabajo de operación | Mantener el monorepo y un solo comando `npm run verificar` para todo |
| El `contexto del proyecto` pide no construir piezas de Fase 2 | Este plan cambia el rumbo: actualizar el `contexto del proyecto` al aprobarlo |
| Modelo de 8B con variabilidad | Sigue pendiente medir con un modelo mayor antes del piloto (F5) |

## 16. Qué no cambia con este plan

- La separación de capas de Nova (núcleo, plantilla de rubro, datos).
- Las reglas de seguridad.
- El onboarding con borrador y publicación.
- El principio: la IA registra, una persona valida.

## 17. Próximo paso

Si apruebas este plan:

1. Actualizar el `contexto del proyecto` (rumbo nuevo, ARM como sistema separado de Nova, estado).
2. Empezar **F0**: definir el contrato `ArmClient` y mover el acceso a datos detrás de esa interfaz, sin cambiar el comportamiento.
