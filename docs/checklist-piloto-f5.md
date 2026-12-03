# Checklist pre-piloto — Fase F5 (Ferretería real)

Fecha de medición: 2026-12-02 · Estado tras completar F0, F1, F2 y F3.

## 1. Línea base medida hoy (Qwen3 8B local)

| Verificación | Resultado | Nota |
|---|---|---|
| `npx tsc --noEmit` | ✅ OK | 0 errores en `arm/`, `agente/`, `packages/*` y `scripts/` |
| `npm run prueba:frontera` | ✅ OK | Separación ARM / Nova / contrato / comun intacta |
| `npm run pruebas` | ✅ OK | 28 suites en verde (incluye `prueba:f2` y `prueba:f3`) |
| `npm run evals` (Qwen3 8B) | ⚠️ 31/34 | Fallan: **2** (generador eléctrico, inestable conocida), **7** (el pedido se crea bien con 1546 Bs, el modelo responde con frase de persona) y **E1** (variabilidad 8B) |

> **Conclusión de calidad:** el motor determinista del ARM + contrato + guardia está en verde al 100 %, pero con Qwen3 8B local persiste variabilidad (30–32/34). **Antes de abrir a clientes reales**, medir un modelo mayor (p. ej. DeepSeek V4 Flash vía `NOVA_MODEL`) y exigir **34/34** en 3 corridas consecutivas (`EVAL_INTENTOS=3 npm run evals`) y `npm run escenarios:electro -- dificil --repetir=2` en 11/11.

## 2. Puerta automática pre-piloto

Ejecutar antes del lanzamiento:

```bash
npm run verificar:piloto
# Con evals y builds de producción:
npm run verificar:piloto -- --con-evals --con-build
```

Comprueba sin imprimir secretos:
- Variables obligatorias (`DATABASE_URL`, `NOVA_DATABASE_URL` distintas, `PANEL_SECRET ≥ 32`, `ARM_SERVICE_KEY`, `NOVA_SERVICE_KEY`).
- Alerta si `NOVA_MODEL` sigue apuntando a `ollama/qwen3:8b`.
- Alerta si sigue existiendo la cuenta de prueba `marta@electrohogar.test` o si no hay un negocio real publicado.
- `tsc --noEmit`, `prueba:frontera` y todas las suites de `npm run pruebas`.

## 3. Bloqueantes técnicos antes de abrir a clientes reales

- [ ] **Completar F4 (Kapso y despliegue):**
  - Webhook de Kapso con verificación de firma que arma `MensajeEntrante` y llama a `procesarMensaje`.
  - Tabla `canales` en la base propia de Nova (número de WhatsApp → `tenant_id`).
  - Consumidor de `eventos_arm` (`envio_cotizado`, `pago_aprobado`, `pago_rechazado`, `pedido_en_camino`, `pedido_listo_para_recoger`, `pedido_entregado`, `cita_confirmada`, `devolucion_aprobada`) para avisar al cliente por WhatsApp.
  - Despliegue separado de `arm` y `agente`, cada uno con su propio `.env` (sin enlaces simbólicos compartidos) y bases Postgres en la nube (Neon u otro).
  - Mover imágenes de comprobantes de `storage/` local a un almacenamiento privado en la nube (blob/S3).
- [ ] **Medición con modelo de producción (DeepSeek V4 Flash u otro):**
  - Configurar `NOVA_MODEL` y clave API solo en `.env.local` / secretos del proveedor.
  - Correr `npm run evals` (objetivo: 34/34 en 3 corridas seguidas) y revisar la eval 7.
  - Correr `npm run escenarios:electro -- dificil --repetir=2` (objetivo: 11/11).
  - Decidir si activar `NOVA_HERRAMIENTAS=completas` solo tras medir con evals.
- [ ] **Revisión manual en navegador tras F1.4 / F2:**
  - `/panel` (pagos por validar, deliveries por cotizar, entregas por atender, casos y citas).
  - `/panel/resumen`, `/panel/pedidos`, `/panel/catalogo`, `/panel/inventario`, `/panel/clientes`, `/panel/asistente` y `/mi-negocio`.

## 4. Checklist operativo con la ferretería piloto

- [ ] **Limpieza de datos de desarrollo:** eliminar `marta@electrohogar.test` y tenants `demo*` de la base de producción.
- [ ] **Alta del negocio real:**
  - Nombre, rubro (`ferreteria`), horario real, ubicación y enlace de mapa real.
  - Catálogo real importado (Excel/CSV/PDF) y publicado, con precios revisados y `stock_minimo` en los productos clave.
  - Métodos de pago reales (QR / cuenta bancaria) y `destinatarios_validos` exactos del titular.
  - Zonas de delivery con tarifas fijas **o** `entrega.cotizar_externo = true` si cotizan con transportista externo.
  - Políticas publicadas (garantía, cambios/devoluciones, tiempos de entrega).
- [ ] **Operación humana acordada con el dueño:**
  - Capacitación breve en `/panel`: aprobar/rechazar pagos (siempre verificando en el banco), cotizar deliveries externos, avanzar entregas, atender casos escalados y registrar devoluciones/reembolsos.
  - Regla de oro confirmada con el dueño: **la IA registra, una persona valida** (Nova nunca confirma pagos, nunca da descuentos ni cotiza mayoreo).
- [ ] **Monitoreo inicial (primeros 7 días):**
  - Revisar `npm run uso -- <tenantId>` diariamente (latencia, tokens, reintentos de guardia, respuestas cortadas).
  - Revisar trazas de escalamientos y posibles falsos positivos/negativos en la ferretería real.
