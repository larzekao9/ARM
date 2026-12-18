# ARM #6 — Comprobantes ambiguos y asociación determinista

Diseño aprobado en https://github.com/larzekao9/ARM/issues/6 (2026-12-17).

## Contrato (API v1)
- `registrarComprobante` (escritura, `Idempotency-Key`):
  - Entrada retrocompatible: añade campos opcionales `pedidoCodigo` (`string | null`) y `concepto` (`"pedido" | "envio" | null`).
  - Salida sin cambios: siempre `estado: "por_validar"`. La aprobación de pagos sigue siendo exclusivamente humana (`aprobarComprobante`, solo panel).
- Error nuevo estable:
  - `comprobante_ambiguo` (409): `detalles.candidatos[]` con `{ pedidoCodigo, concepto, montoBs }` solo de las obligaciones pendientes del propio `(tenantId, resourceId)`.
- Anti-enumeración:
  - `sin_pedido_por_pagar` (404) se devuelve tanto si el cliente no tiene pagos pendientes como si el `pedidoCodigo` indicado no existe, pertenece a otro cliente o tenant, está cancelado, ya está pagado o no tiene envío `por_pagar`.

## Reglas de resolución
- Nunca se infiere pedido ni concepto a partir de monto OCR, fecha, visión ni eligiendo el pedido más reciente por defecto.
- Candidatos elegibles del `(tenantId, resourceId)`:
  - `concepto: "pedido"`: pedidos no cancelados con `pago_estado` en `('pendiente','por_validar','rechazado')` y `entrega_estado != 'por_cotizar'`.
  - `concepto: "envio"`: filas de `cotizaciones_envio` en `estado = 'por_pagar'` ligadas a pedidos no cancelados del mismo cliente.
- Matriz de decisión:
  - 0 candidatos (tras aplicar `pedidoCodigo`/`concepto` si vienen explícitos) → `sin_pedido_por_pagar` (404).
  - 1 candidato → asociación inequívoca, registra en `por_validar`.
  - ≥ 2 candidatos → `comprobante_ambiguo` (409), cero escrituras comerciales.

## Orden de bloqueos y efectos transaccionales
Toda la resolución y escritura ocurre dentro de `db.transaction` (savepoint bajo `transaccionApi` en API v1):
1. `pedidos` no cancelados del cliente (`FOR UPDATE`, ordenados por `codigo ASC`).
2. `cotizaciones_envio` en `por_pagar` de esos pedidos (`FOR UPDATE`, ordenadas por `id ASC`).
3. Validación de límite `MAX_COMPROBANTES_POR_PEDIDO`, `operacion_nueva` e inserción atómica de `comprobantes`, `imagenes_comprobante`, transición a `por_validar`, `tareas_humanas` y `auditoria`.

El orden fijo `pedidos → cotizaciones_envio` evita carreras y deadlocks con `aprobarComprobante`, `cancelarPedido` y envíos concurrentes. Ante `409`/`404`/`429`, `ErrorApiNegocio` revierte el savepoint (cero escrituras comerciales) y persiste la respuesta bajo la `Idempotency-Key` (#4). No requiere migración de base de datos.

## Pruebas
- `scripts/prueba-comprobantes-ambiguos-red.ts <sandbox nuevo>`: sonda RED histórica (perfil `s2-guardrail`).
- `scripts/prueba-comprobantes-ambiguos.ts <sandbox nuevo>`: suite GREEN aislada (21/21, incluyendo E19, E20, colisión pedido/envío, aislamiento cliente/tenant, estados cancelado/pagado, concurrencia, replay idempotente y aprobación humana).
