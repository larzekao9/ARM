# ARM #4 — idempotencia durable (Sprint 2)

Base RED: `4626434`, sandbox `d18d47e597d0`, 12/14; dos duplicaciones demostradas. Este documento explica el diseño y el plan GREEN, no certifica ejecución.

## Contrato y frontera

- La clave sigue siendo (tenant autenticado, operación, clave), con hash de parámetros Zod canónico que incluye resourceId. No modificar el contrato HTTP ni obligar a NOVA a usar ARM.
- Una transacción PostgreSQL adquiere un advisory lock xact no bloqueante sobre el ámbito, inserta la reserva, ejecuta la escritura y persiste el resultado. Las transacciones existentes de los modelos son savepoints sobre la misma conexión mediante ámbito AsyncLocalStorage. Las lecturas por db del modelo también usan esa conexión. No se permiten tareas desacopladas ni uso directo de pool en una escritura API; los eventos se insertan en outbox. Fuera de ese ámbito, panel y workers mantienen sus transacciones normales.
- Error de dominio: rollback del savepoint del negocio y guardar respuesta terminal en la reserva. Error inesperado: rollback exterior. La auditoría HTTP se escribe tras commit; un fallo de auditoría o respuesta jamás borra una clave. La primera respuesta es el JSON persistido.
- 200/replay (o el status original de error terminal), 422 conflicto de parámetros, 409 en curso con Retry-After 1 para lock activo. 409 con detalles.requiereReconciliacion=true para estado legado incierto; no crear nueva clave para sortearlo. La PK sigue siendo defensa adicional; colisión del hash del lock solo causa un 409 temporal.
- Nueva caída antes del commit: PostgreSQL revierte reserva y negocio y libera lock; reintento seguro. Caída tras commit: replay. No necesita lease temporal de reserva nueva ni un proceso de limpieza.
- Se retienen resultados completados y claves históricas sin reutilización automática, incluso si expira_en está vencida. El campo se conserva por compatibilidad; no es autorización de reejecución. El coste de retención (incluye datos comerciales), política de privacidad y eventual archivo/tombstone irreversible requieren acuerdo posterior. No se reconstruyen claves borradas por versiones anteriores.
- Una fila en_curso visible creada por código legado puede corresponder a negocio ya confirmado: no existe correlación fiable para reconstruirlo de modo automático. Bloqueo conservador; conciliación humana autorizada con evidencia del pedido, movimientos y auditoría, nunca DELETE/TTL/retry ciego. No se declara recuperada una clave histórica sin prueba. Antes de un futuro despliegue, detener y drenar todas las instancias antiguas; no mezclar escritores antiguos y nuevos. No hay despliegue en este trabajo.

## Siete operaciones

| Escritor | Frontera |
|---|---|
| crearPedido | cálculo, reserva, contador, cabecera, líneas, historial en transacción exterior; mantiene propiedad/reemplazo #3 |
| cancelarPedido | estados, inventario, historial, tareas y eventos en la misma transacción |
| solicitarDevolucion | devolución, líneas, tarea humana y auditoría |
| registrarDatosDelivery | cotización, dirección y tarea |
| elegirPagoEnvio | cotización, modalidad y tarea |
| pedirPersona | inserción de tarea |
| registrarComprobante | comprobante, estado por_validar, tarea y bytes privados dentro de PostgreSQL |

Migración 0027 añade tabla imagenes_comprobante con FK compuesta por tenant y comprobante y borrado en cascada con el comprobante. La imagen API nueva es privada en BD (base64 acotado a 8 MiB de imagen original), no se escribe en el filesystem y no se incluye en listados ni respuestas API. La ruta privada del panel mantiene sesión, permiso pagos y tenant; resuelve la referencia db:comprobante o rutas históricas. No convierte archivos viejos ni cambia QR/fotos/panel/manual. El acceso de usuarios DB y las copias de seguridad requieren controles de privacidad. La aprobación humana continúa registrando venta; no se cambia asociación ambigua ni autorización adicional de ARM #6.

## GREEN y límites

Provisión de bases de fixture congeladas c522372 usando Agente s2-guardrail; el test marca consumido antes de migrar, aplica migraciones desde checkout candidato solo tras verificar nombre/rol/puerto y estado inicial. No usar .env.local ni runner de IA. Una base nueva por suite. La suite durable conserva todas las invariantes RED (archivo original en commit 4626434) y endurece: fallo de resultado debe revertir todo; caída real debe permitir reintento inmediato; TTL completado debe hacer replay; legado en curso debe bloquear aun vencido; pruebas de rollback/replay por operación, datos privados, ventas solo tras aprobación y errores terminales. Regresión API y módulo por launcher seguro, propiedad #3 por script aislado existente.

No se ha certificado TypeScript ni ejecución PostgreSQL del candidato en el entorno remoto de edición. Confirmar local en D:\Arm, registrar evidencia en #4 y mantenerlo abierto mientras no se verifique. No merge/deploy ni borrado de sandboxes. ARM #5/#6 y Agente #9 mantienen sus propios criterios, incluida recuperación coordinada extremo a extremo sin IA.
