# Plan de implementación: conectar el agente de WhatsApp con el ARM

Fecha: 2026-12-10 · Estado: PROPUESTA (pendiente de aprobación del dueño)

Agente = repo `larzekao9/Agente` (Python, FastAPI + LangGraph, canal Kapso). **DECIDIDO por el dueño: este es el agente que se usa.** No hay plan B: el Nova en TypeScript borrado el 2026-12-09 no se recupera; solo se consulta como referencia de funciones que el agente Python aún no tenga.
ARM = este repo (Next.js, Postgres propio, panel del dueño).

## 1. Objetivo

El agente atiende al cliente por WhatsApp (catálogo, cotización, pedido, comprobante, estado, devoluciones) y el ARM es el único dueño de catálogo, stock, pedidos, pagos, entregas y ventas. El agente no guarda nada de eso: lo pide y lo manda por una API HTTP.

## 2. Principios (no se negocian)

1. El ARM calcula montos, stock y estados. El agente solo los comunica.
2. El agente NO tiene `confirmar_pago`, reembolsos, edición de precios, ajuste de stock ni descuentos. Eso es solo del panel.
3. `tenantId` lo pone el servidor (header), nunca el modelo ni el cuerpo.
4. Todo texto del modelo es no confiable: el ARM valida cada entrada.
5. Toda escritura es idempotente (clave de idempotencia, deduplicación en el ARM).
6. Los eventos del ARM hacia el agente se entregan "al menos una vez", firmados; el receptor deduplica.
7. Cada repo vive en su carpeta, con su base y su despliegue. Solo comparten el contrato (JSON Schema generado desde zod).
8. Sin MCP en esta versión. Se puede envolver la API en un servidor MCP más adelante.

## 3. Decisiones que requieren aprobación del dueño (Fase 0)

| # | Decisión | Propuesta |
|---|---|---|
| D1 | Revertir en parte la desvinculación del 2026-12-09 (el ARM vuelve a tener una API para un agente) | Sí, API mínima, el ARM sigue sin importar nada del agente |
| D2 | Qué agente se usa | **DECIDIDO:** el agente Python (`larzekao9/Agente`). Sin plan B |
| D3 | Envío | Manda el ARM (delivery cotizado después del pago). El agente pierde `shipping_zones` |
| D4 | Pagos | Manda el ARM (QR, efectivo, transferencia; aprobación en su panel). El agente pierde su panel de pagos |
| D5 | Pase a persona | El silencio del agente vive en el agente; el ARM recibe una tarea humana para avisar al dueño (requiere un motivo nuevo, ver Fase 1) |
| D6 | Identidad del cliente | Teléfono normalizado como clave; si Kapso solo trae `business_scoped_user_id`, se guarda como identificador alterno |

## 4. Fases

Esfuerzo relativo: S (≤1 día), M (2–4 días), L (≥1 semana). Son estimaciones, no compromisos.

### Fase 0 — Diagnóstico del agente y decisiones (S)

**Objetivo:** conocer el estado real del agente Python y cerrar las decisiones, antes de tocar código.

Tareas:
1. En el repo `Agente`: `uv sync`, `uv run pytest`, `uv run ruff check src`, `uv run mypy src`, `scripts/verify_phase0.py`. Registrar qué pasa y qué falla, y corregir lo roto antes de la Fase 2.
2. Revisar que el repo público no contenga secretos (`.env.example` sin valores, historial de git).
3. Hacer la lista de huecos: qué funciones del Nova en TypeScript borrado (commit `4423209`) aún no tiene el agente Python (carrito por código, delivery tras el pago, postventa, cancelaciones, guardia de salida, pase a humano). Cada hueco entra como tarea en la Fase 2 o 4, implementada en Python.
4. Anotar el cambio en `contexto del proyecto` (agente = repo Python, conectado por API).

Entregable: informe corto con el estado de las pruebas y la lista de huecos.
Criterio de cierre: el dueño aprueba D1 y D3–D6 (D2 ya está decidida).

### Fase 1 — API del ARM v1 (M)

**Objetivo:** una API estrecha, segura y repetible, sin tocar la lógica de negocio existente.

Tareas:
1. Inventariar contra `arm/src/models/*` qué operaciones del contrato anterior siguen siendo posibles. Recuperar de git la ruta `arm/src/app/api/arm/v1/[operacion]/route.ts` y los esquemas de `packages/contrato`.
2. Operaciones de la v1 (cada una pasa por `controllers/`, nunca por `models/db`):

| Operación | Escritura | Notas |
|---|---|---|
| `buscarProductos` | no | solo activos |
| `cotizarCarrito` | no | subtotal; el envío se cotiza tras el pago |
| `crearPedido` | sí | recibe `{productoId, cantidad}`; el ARM calcula y reserva stock |
| `estadoDePedido` | no | solo pedidos del cliente de esa conversación |
| `registrarComprobante` | sí | queda `por_validar`; nunca marca pagado |
| `cancelarPedido` | sí | solo si no está pagado ni despachado |
| `solicitarDevolucion` | sí | crea tarea humana |
| `registrarDatosDelivery`, `elegirPagoEnvio` | sí | flujo de delivery después del pago |
| `consultarPoliticas` | no | políticas publicadas |
| `pedirPersona` | sí | crea tarea humana (ver punto 5) |

3. **Idempotencia:** encabezado `Idempotency-Key` obligatorio en las escrituras. Tabla `idempotencia_arm` (tenant, clave, operación, hash de parámetros, respuesta guardada, estado). Misma clave y mismos parámetros → misma respuesta guardada; mismos parámetros distintos → 422; en ejecución → 409; retención 24 h. Las lecturas no llevan clave.
4. **Credencial por negocio:** tabla de credenciales de servicio (clave guardada con hash, negocio, alcance, revocable). Reemplaza una única `ARM_SERVICE_KEY` global. `tenantId` solo en `X-Tenant-Id` y debe coincidir con el negocio de la credencial.
5. **Pase a persona:** migración pequeña que agrega a `tareas_humanas` un motivo `atencion_cliente` (con campo de detalle). No se restaura `silencia_agente`.
6. Operaciones prohibidas (`confirmarPago`, `editarPrecio`, `ajustarStock`, `aplicarDescuento`, reembolsos) → 404.
7. Respuestas de error con códigos estables que el modelo pueda entender (`stock_insuficiente`, `pedido_no_existe`, `ya_pagado`, `ya_registrado`).
8. Generar JSON Schema desde zod (`npm run contrato:schema`) a `packages/contrato/dist/`.
9. Límite de tasa por credencial y registro de auditoría de cada llamada (sin datos personales en claro).

Pruebas nuevas: `npm run prueba:api-arm` (contrato, 404 de operaciones prohibidas, tenant del cuerpo ignorado, cliente ajeno rechazado, idempotencia en 4 casos, límite de tasa).
Criterio de cierre: `npx tsc --noEmit`, `npm run prueba:modulos`, `npm run pruebas` y `npm run build` en verde; `npm run prueba:frontera` sigue prohibiendo que el ARM importe código del agente.

### Fase 2 — Adaptador y rebanada de punta a punta (L)

**Objetivo:** un flujo real completo funcionando contra el ARM.

Tareas (en el repo del agente):
1. Generar los modelos pydantic desde el JSON Schema del ARM.
2. Crear `ArmOrderSystem` implementando su interfaz `SistemaPedidos` con `httpx`: timeouts, reintentos solo en lecturas, claves de idempotencia derivadas del ID del mensaje de Kapso más el paso (nunca generadas por el modelo).
3. Ajustar herramientas: `buscar_catalogo`, `crear_pedido`, `consultar_pedido`, `registrar_comprobante`, `escalar_a_humano`. Quitar `calcular_envio` por zonas.
4. Retirar del agente sus tablas y servicios de productos, pedidos, pagos y zonas, y su panel de pagos. Conservar bandeja del webhook, memoria, RAG, guardrails, verificador de salida y observabilidad.
5. El silencio del agente al pasar a una persona se guarda en la base del agente.
6. Adaptar el verificador de salida para comparar montos y códigos contra lo que devolvió el ARM.
7. Si el ARM no responde: mensaje neutro al cliente, sin inventar datos.
8. Adaptar las evals existentes para correr contra un ARM real (datos de ejemplo del ARM).

Flujo mínimo a cubrir: buscar → cotizar → crear pedido → comprobante → consultar estado.
Criterio de cierre: las evals de ese flujo pasan contra el ARM; prueba manual de la conversación completa; caso de ARM caído probado.

### Fase 3 — Eventos del ARM hacia el agente (M)

**Objetivo:** que el cliente se entere de cada cambio sin que el agente consulte todo el tiempo.

Tareas:
1. Tabla `eventos_salida` (outbox) escrita en la misma transacción que el cambio de pedido o pago.
2. Proceso de envío con reintentos (espera exponencial con aleatoriedad, ventana de 24–72 h).
3. Firma HMAC-SHA256 sobre los bytes crudos, con encabezados `X-Arm-Signature`, `X-Arm-Timestamp` y `X-Arm-Delivery-Id`; el receptor rechaza fuera de una ventana de 5 minutos.
4. Eventos: `pago_aprobado`, `pago_rechazado`, `envio_cotizado`, `pedido_en_camino`, `pedido_listo_para_recoger`, `pedido_entregado`, `devolucion_aprobada`.
5. En el agente: receptor que verifica la firma antes de interpretar el JSON, guarda el `Delivery-Id` con restricción única y procesa en segundo plano; usa plantilla si pasaron más de 24 h.
6. Panel del ARM: vista de eventos pendientes y fallidos.

**Estado (2026-12-10): COMPLETADA.** ARM: `eventos_salida`, envío con reintentos, firma, 7 eventos, vista `/panel/eventos`, `prueba:eventos`. Agente: `POST /arm/events` (firma, ventana de 5 min, deduplicación por `Delivery-Id`, mensaje escrito por código, plantilla de respaldo), `tests/test_arm_events.py`. Probado en vivo: aprobar un pago en el ARM llegó al agente y quedó en `outbox_messages`. El envío real por Kapso no se probó (el simulador devolvió 404; falta Fase 5).

Criterio de cierre: aprobar un pago en el panel produce el mensaje correcto al cliente; el mismo evento enviado dos veces no duplica el mensaje; un evento con firma inválida se rechaza.

### Fase 4 — Flujos completos (L)

**Objetivo:** cubrir todo el recorrido del cliente.

Tareas:
1. Delivery después del pago (`registrarDatosDelivery`, `elegirPagoEnvio`) con segundo comprobante.
2. Devoluciones y cancelaciones.
3. Políticas: el agente indexa las que el ARM publica (`consultarPoliticas`).
4. Audio e imágenes (comprobante, foto de pieza) con extractor aislado: el agente lee y manda `datosLeidos`, el ARM valida.
5. Escalamiento: mayoreo, descuento y reclamo van por `pedirPersona` y el agente se silencia.

**Estado (2026-12-10): PARCIAL.** Hecho por código (`commerce_flow.py` y `postsale_flow.py`, nodo `commerce` del grafo): buscar, cotizar, crear pedido con confirmación, estado del pedido, cancelar con confirmación, devolución (pedido, producto, motivo), datos de delivery y pago del envío, políticas desde el ARM (sin dato: «no tengo ese dato») y escalamiento de mayoreo/descuento/reclamo con tarea `atencion_cliente`. Probado en vivo contra un ARM real (pedido, cancelación, escalamiento). Pendiente: audio e imágenes (comprobante y foto de pieza) dentro del grafo, silencio del agente tras escalar (no verificado), las 64 evals contra el ARM real, y cargar políticas del negocio de prueba.

Criterio de cierre: las 64 evals del agente y las suites del ARM en verde; casos difíciles (cliente que insiste en descuento, dice haber pagado, intenta ver pedidos ajenos, inyección en imagen) sin pagos confirmados por el agente.

### Fase 5 — Kapso real, despliegue y piloto (L)

Tareas:
1. Webhook de Kapso con firma y túnel o HTTPS público para el agente.
2. Plantillas aprobadas (pago confirmado, recordatorio, pedido en camino) y manejo del error de ventana de 24 h.
3. Despliegue: agente en un servidor siempre encendido; ARM con su Postgres; secretos solo en variables de entorno.
4. Inferencia: medir con un modelo mayor que el de desarrollo antes de abrir a clientes.
5. Piloto con un negocio, medición de costo por conversación (tokens + mensajes de WhatsApp).
6. Actualizar `contexto del proyecto` con la nueva frontera y la decisión.

Criterio de cierre: checklist del piloto (`docs/checklist-piloto-f5.md`) completo.

## 5. Dependencias entre fases

```
Fase 0 ─▶ Fase 1 ─▶ Fase 2 ─▶ Fase 3 ─▶ Fase 4 ─▶ Fase 5
                        └─────────────▶ (Fase 4 puede empezar por flujos que no usan eventos)
```

Las Fases 1 (ARM) y 2 (agente) tocan repos distintos; se pueden llevar en sesiones separadas una vez fijado el JSON Schema.

## 6. Riesgos y mitigación

| Riesgo | Mitigación |
|---|---|
| El agente Python no funciona como dice su plan | Fase 0 lo mide; lo roto se corrige en el propio repo del agente antes de la Fase 2 (no hay plan B) |
| Funciones del Nova en TypeScript que el agente Python no tiene | Lista de huecos de la Fase 0; se implementan en Python en las Fases 2 y 4 |
| Duplicados por reintentos de Kapso o del modelo | Idempotencia en el ARM (Fase 1) y claves derivadas del mensaje |
| El ARM caído deja al agente inútil | Mensaje neutro + escalar a persona; sin datos inventados |
| Dos stacks (Python y TypeScript) | Contrato por JSON Schema, un CI por repo, despliegues separados |
| El aprobador confía ciegamente en un resumen del agente | El panel muestra siempre el comprobante original y las discrepancias |
| Acoplarse a un protocolo de terceros que cambia | API HTTP propia; MCP solo como envoltorio opcional |
| Revertir la desvinculación sin control | La API v1 es mínima, solo lectura o escritura de las operaciones listadas, y la vigila `prueba:frontera` |

## 7. Qué NO entra

- Multi-negocio real en el agente (primero un negocio piloto).
- Que el agente escriba precios, stock, descuentos o confirme pagos.
- MCP, ERP o CRM externos adicionales.
- Cualquier cambio de la base del agente que mezcle datos del ARM.

## 8. Fuentes de la investigación

Salesforce Agentforce (acciones finas y deterministas), Stripe (idempotencia), Nango (reintentos de herramientas), OWASP Top 10 for Agentic Applications, especificación de MCP (anotaciones como pistas, autorización), LangGraph (`interrupt` y checkpointer), Odoo (API JSON-2) y guías de webhooks con outbox. Detalle y enlaces en la conversación del 2026-12-10.
