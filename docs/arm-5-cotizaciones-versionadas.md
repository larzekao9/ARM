# ARM #5 — Cotizaciones comerciales versionadas

Diseño aprobado en https://github.com/larzekao9/ARM/issues/5 (2026-12-17).

## Contrato (API v1)
- `cotizarCarrito` no cambia: es una vista previa de solo lectura. El agente desplegado valida con `extra="forbid"`, así que añadirle campos lo rompería.
- `emitirCotizacion` (escritura, `Idempotency-Key`)
  - Entrada: `resourceId`, `items`, `tipoEntrega`, `deliveryExterno?`.
  - Salida: `quote_id`, `version`, `vigenteHasta`, `lineas` exactas, totales, `envio_bs` (`null` si el delivery se cotiza después del pago).
- `confirmarCotizacion` (escritura, `Idempotency-Key`)
  - Entrada: `resourceId`, `quote_id`, `version`, `reemplazar?`, `direccion?`. Sin items: el pedido sale del snapshot.
- Errores nuevos:
  - `cotizacion_invalida` (404): inexistente o ajena, sin distinguir cuál.
  - `cotizacion_vencida` (409).
  - `cotizacion_no_vigente` (409): consumida o reemplazada. Si fue consumida, añade `detalles.pedidoCodigo`.
  - `cotizacion_cambiada` (409): `detalles.cambios[]` con motivo `precio` (antes/ahora), `stock`, `no_disponible`, `moneda` o `entrega`.
  - `cotizacion_requerida` (422).

## Reglas
- Vigencia de 2 h por defecto, configurable con `negocios.config.cotizacion.vigencia_minutos` (entre 5 y 1440). Se compara con `now()` de la base.
- Emitir no reserva stock.
- Una sola cotización `emitida` por cliente.
  - Misma huella: misma `quote_id`, `version`+1.
  - Otra huella (otros items o cantidades, otro tipo de entrega): otra `quote_id`.
  - Las anteriores quedan `reemplazada`.
- Cambio material: precio, disponibilidad o visibilidad, stock, moneda o que el negocio deje de hacer delivery. La dirección no cuenta.
- El snapshot es inmutable. Los triggers de la migración 0028 bloquean cambios de importes y líneas, y la reapertura de cotizaciones cerradas.
- Credenciales: `credenciales_api_arm.exigir_cotizacion` (por defecto `false`). Con `true`, `crearPedido` responde `cotizacion_requerida` sin efectos. El panel (`crearPedidoManual`) no cambia.

## Orden de bloqueos en la confirmación
1. Fila de la cotización (`FOR UPDATE`, filtrada por tenant, `quote_id`, `version` y `resource_id`).
2. Reemplazos de #3.
3. Contador.
4. `reservar`, que hace `UPDATE` de los productos en orden de `productoId`.
5. Comparación con el catálogo vigente.

Cualquier rechazo se lanza dentro del savepoint de `guardarPedido` (contador, liberaciones y reservas se revierten) y se guarda como resultado idempotente (#4). Las emisiones del mismo cliente se serializan con un advisory lock y nunca toman pedidos ni contador, así que no se forma un ciclo.

## Pruebas
- `scripts/prueba-cotizaciones.ts <sandbox nuevo>` (perfil `s2-guardrail`): consume el sandbox.
- `scripts/prueba-cotizaciones-red.ts` queda como evidencia histórica del comportamiento legado. Su aserción sobre `quote_id` en `cotizarCarrito` falla por diseño, porque el wire final usa `emitirCotizacion`.

## Pendiente (Agente)
- Guardar `quote_id`, `version`, líneas y `vigenteHasta` en `pending_cart`, y mostrar las líneas del ARM.
- Confirmar con `confirmarCotizacion`.
- Ante `cotizacion_cambiada` o `cotizacion_vencida`, volver a emitir y pedir aceptación.
- Una negación o un «sí, pero…» condicional no compran.
- Regenerar los modelos Pydantic desde `packages/contrato/dist/api-v1.schema.json`.
