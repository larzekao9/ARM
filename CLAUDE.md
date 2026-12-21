# Proyecto Nova — contexto para Claude Code

## DECISIÓN 2026-12-09: SOLO QUEDA EL ARM
El dueño del proyecto decidió eliminar el agente. Se borraron `agente/` (Nova), `packages/chat-ui`, `pruebas/evals`, el chat `/probar` y `/api/probar` del ARM, y todos los scripts que importaban código de Nova
(incluidas las suites que creaban pedidos con la herramienta de Nova: f2, gestion, inventario, entregas, pagos, consultas, delivery; reescribirlas contra el ARM si se quieren recuperar).
SEGUNDA DECISIÓN (2026-12-09): el ARM se desvinculó por completo del agente. Se borró la API HTTP `/api/arm/v1`, el adaptador local, la interfaz `ArmClient`, la cola `eventos_arm`,
la tabla `uso_modelo`, las columnas `silencia_agente` y `thread_id` de `tareas_humanas` (y los motivos conversacionales mayoreo/descuento/reclamo/pide_persona/otro), el estilo/nombre del agente
en la configuración, los botones «Probar agente», los módulos solo del agente (`estado-pedido`, `comprobantes`, `contextoPoliticas`, `contextoAgenda`, `intenciones`, `inyeccion`, `medios`, `traza`, `servicio`, `qr`, `zonas`, `busqueda`)
y las reglas de conversación de las plantillas de rubro. Migración `arm/drizzle/0021_quitar_agente.sql`. TERCERA DECISIÓN (2026-12-09): se borraron TODAS las variables `NOVA_*` (modelo, embeddings, demo, reserva, raíz): el modelo de los asistentes del panel quedó fijo en `ollama/qwen3:8b`, las reservas duran 24 h, la búsqueda de políticas es solo por palabras (se borró `services/ia/embeddings.ts`) y se eliminó la página `/demo/negocio`.
Efecto: hoy no hay canal de entrada para pedidos, comprobantes, citas ni devoluciones de clientes (solo el panel del dueño y el código/pruebas); `scripts/_pedido.ts` crea pedidos de ejemplo para las suites.
Quedan `arm/`, `packages/contrato`, `packages/comun`, `pruebas/data` y los scripts puros del ARM. `npm run dev` levanta solo el ARM (puerto 3000).
Las secciones de abajo que hablan de Nova, Mastra, evals, Kapso o `agente/` son HISTORIAL y ya no existen en el código. Copia de seguridad del código borrado (sin commit previo): `respaldo-agente.tgz` en el scratchpad de la sesión (temporal).

## DECISIÓN 2026-12-13: SE BORRÓ «CONFIGURAR MI NEGOCIO»
El dueño decidió borrar `/mi-negocio` con todo lo que hacía: datos, horario, ubicación, formas de pago y QR, entrega, carga masiva de catálogo (Excel/CSV/PDF) y borrador, gestión de políticas, asistente Configurador y publicar/pausar. Se fueron también `services/ia/{configurador,importador,importador-pdf}`, `models/catalogo/borrador`, `/api/panel/qr`, el permiso `config` y sus pruebas.
NO se tocó la base: los datos ya guardados siguen y la API v1 los sigue leyendo. Hoy NO hay pantalla para cambiarlos, y un negocio recién registrado no tiene cómo configurar horario, QR ni entrega (los productos se cargan uno a uno en `/panel/catalogo`). Lo que abajo hable de esas funciones es historial.

## HECHO 2026-12-13: `/panel/configuracion` (reemplaza a «Mi negocio»)
Cuatro bloques: Negocio (nombre, rubro, ciudad, horario, dirección), Cobro (QR/efectivo), Entrega (delivery sí/no, sin zonas) y Políticas (solo texto; borrador → publicar).
Escritor único: `models/negocio.ts` (configuración) y `models/conocimiento.ts` (políticas); acciones en `controllers/configuracion.ts`. Sin carga masiva, citas, asistente ni publicar.
`informacionNegocio` manda `rubro` y `delivery`; el agente (repo aparte) los usa. ARM y agente deben actualizarse juntos (el agente rechaza campos desconocidos).

## HECHO 2026-12-21: Atención humana, delivery y bandeja (ver `PLAN_ATENCION_HUMANA_Y_DELIVERY.md`)
- Fase A (delivery): migración `arm/drizzle/0031_delivery_nota_y_recojo.sql` (`cotizaciones_envio.nota_tienda`, `tiempo_estimado`, estado `rechazada`); `cotizarEnvioDePedido` guarda y emite `notaTienda` y `tiempoEstimado` en `envio_cotizado`; `pasarARecojo` (D4) en `models/pedidos/cotizaciones.ts` (automático antes de pagar envío, `requiere_persona` con tarea `atencion_cliente` si ya se pagó o envió comprobante del envío, rechazo si ya está `pedida`, nunca cambia montos, emite `envio_rechazado`); operación v1 `pasarARecojo` + botón «Pasar a recojo» y campos de nota/tiempo en el panel. En el agente: trato usted/tú en `compose_event_message`, 3 botones estructurados `envio:directo|tienda|recoger:<CODIGO>` ejecutados por código sin Claude (D3), ubicación por código (G-A4) y herramienta `pasar_a_recojo`.
- Fase B (bandeja de conversaciones): migración `arm/drizzle/0032_bandeja_conversaciones.sql` (`conversaciones_canal` con trigger `cambios_en_vivo` y `destinos_eventos_arm.url_api`); escritor único `models/atencion.ts`, operación v1 `avisarConversacion`, cliente firmado HMAC D8 `services/canal-bandeja.ts`, controlador `controllers/conversaciones.ts` (sincroniza `atencion_cliente`), permiso `conversaciones`, pantallas `/panel/conversaciones`, `/panel/conversaciones/[id]` y proxy de media `/api/panel/bandeja/media/[...id]`. En el agente: migración `016_human_inbox.py` (`outbox_messages.author_role`/`author_name`), prefijo `[Persona del equipo]` en `transcript.py`, API firmada `/arm/bandeja/*`, silencio persistente al tomar (D7), aviso en segundo plano `notify_conversation` (D9/D10) y `/sim/handoff/reply` por outbox.
- Fase C (revisión de comprobantes): `resumenValidacionComprobante` en `controllers/consultas.ts`, chequeos visibles ✓/✗ en detalle del pedido y confirmación extra al aprobar cuando falla alguna validación; prueba C3 en `scripts/prueba-pagos.ts`.
- Pruebas: `npm run prueba:delivery`, `npm run prueba:bandeja`, `npm run prueba:ofertas`, `npm run prueba:api-arm`, `npm run pruebas` (27/27), `npx tsc --noEmit`, `npm run prueba:modulos -- --estricto` y `npm --prefix arm run build` en verde.

## HECHO 2026-12-21: Ofertas (ver `PLAN_OFERTAS_ARM_Y_AGENTE.md`)
- Migración `arm/drizzle/0030_ofertas.sql`: tablas `ofertas`, `oferta_productos`, `oferta_categorias` y columnas de descuento congelado (`precio_lista_bs`, `descuento_bs`, `oferta_id`, `oferta_nombre`) en `pedido_items` (y `descuento_bs` en `pedidos`).
- Módulo nuevo `arm/src/models/ofertas/` (puerta única `index.ts`, cálculo puro `aplicar.ts`, lecturas y escritor único `ofertas.ts`) con 4 tipos (`porcentaje`, `monto`, `precio_especial`, `lleva_paga`), alcances (`producto`, `categoria`, `tienda`), vigencia en zona horaria del negocio, mejor oferta sin acumular y evento firmado `ofertas_actualizadas`. Registrado en `scripts/prueba-modulos.ts` con `escritorOfertas: true`.
- Precios integrados en `pedidos/crear.ts::calcular`, `pedidos/modificar.ts` (D9: líneas previas conservan su oferta guardada aunque venza; nuevas toman la vigente), `pedidos/estado.ts` y `ventas/registro.ts` (D10: `motivoDescuento` con nombres de ofertas y `descuentoBs = 0`). `precio_unitario_bs` guarda el precio neto final (D8) para mantener devoluciones correctas.
- Contrato v1 ampliado con campos opcionales (D12) en `ProductoSchema`, `ItemPedidoSchema`, `PedidoSchema`, `SalidaCotizarCarritoSchema`, `EstadoDePedidoSchema` y operación lectura `consultarOfertas`; JSON Schema regenerado y sincronizado al agente.
- Panel `/panel/ofertas` (`controllers/ofertas.ts`, `views/panel/ofertas.tsx`, `app/panel/ofertas/page.tsx`, permiso `ofertas` y enlace en el menú) y precios tachados/etiquetas en tienda web (`controllers/tienda.ts`, `views/tienda/{tarjeta,ficha}-producto.tsx`).
- Pruebas: `npm run prueba:ofertas` (14 pruebas: 6 puras + 8 integración en negocio aislado), ampliada `prueba:api-arm`, y agregada a `npm run pruebas`.

## HECHO 2026-12-20: Tienda web del ARM — Etapas 0 y 1 (ver `docs/plan-tienda-web.md`)
- Etapa 0 (fotos en el panel): `subirFotosEnLote` en `models/catalogo/extra.ts`, acción `subirFotosEnLotePanel` en `controllers/panel.ts`, componente cliente por tandas (≤8 MB) `views/panel/fotos-lote.tsx`, y contador + filtro `?sinFoto=1` en `/panel/catalogo`. Pruebas ampliadas en `scripts/prueba-fotos.ts`.
- Etapa 1 (tienda web pública, solo lectura): migración `arm/drizzle/0029_tienda_web.sql` (`negocios.tienda_slug`, `tienda_activa`, tabla `tienda_slugs`), escritor único `guardarTiendaNegocio` en `models/negocio.ts`, lecturas públicas + `urlPublicaTienda` en `models/catalogo/publico.ts` (exportadas por `models/catalogo/index.ts`), `controllers/tienda.ts` (`cargarTienda`, `cargarCategoria`, `cargarProducto`, `enlaceWhatsApp`, metadatos `og:image`/`noindex`), rutas `app/tienda/[negocio]/{page,not-found,c/[categoria]/page,p/[producto]/page,foto/[archivo]/route}` y vistas `views/tienda/*`, bloque «Tienda web» en `/panel/configuracion`, `ARM_URL_PUBLICA` en `.env.example`, y suite `npm run prueba:tienda` integrada en `npm run pruebas`.
- Verificado en verde: `npx tsc --noEmit`, `npm run prueba:modulos -- --estricto`, `npm run prueba:fotos`, `npm run prueba:tienda`, `npm run pruebas` (25 suites), `npm --prefix arm run build` y `curl` (`og:image` absoluto, 404 y 308). Revisión visual en navegador completada a 375 px y escritorio (portada, categoría, ficha con foto, sin foto, agotado, 404 y redirección).
- Etapa 2 + correcciones Etapa 0 (2026-12-20): `subirFotoProducto` devuelve `motivo` tipado (`producto_no_existe | limite_fotos | archivo_invalido`) y `subirFotosEnLote` compara códigos sin distinguir mayúsculas usando el `id` real de la BD; contrato ARM v1 ampliado con `ProductoSchema.enlace` y `SalidaInformacionNegocioSchema.enlaceTienda` (solo con tienda encendida y `urlPublicaTienda` no nula, JSON Schema sincronizado en `contracts/arm-api-v1.schema.json` del agente y `prueba:api-arm` ampliada). En el repo del agente (`larzekao9/Agente`): `schemas.py` sincronizado, `src/nova/execution/links.py` (`elegir_enlace` + `anadir_enlace`), enlace añadido por código en `turn.py` antes del verificador, persistido en `conversation_events` (`enlace_enviado`) en la misma transacción, y flujo «Quiero el producto `<CÓDIGO>` (+ variante)» en `commerce_flow.py`/`supervisor.py`. Verificado: ARM (`tsc`, `prueba:modulos --estricto`, `prueba:fotos`, `prueba:api-arm`, `pruebas` 25/25, `build`), Agente (`ruff`, `mypy`, unitarias en `test_store_links.py`, y `test_store_links_e2e.py` que arma el estado a mano contra ARM local); la conversación real se probó por el simulador de WhatsApp con tienda encendida y apagada.
- Etapa 3 código listo + remates (2026-12-20): evento firmado `tienda_actualizada` emitido por `guardarTiendaNegocio` cuando cambian `activa` o `slug` y recibido en `arm_events_router.py` del agente para invalidar `negocio` y `catalogo` en `arm_cache`; interfaz de almacenamiento `local | blob` (`@vercel/blob` privado en `models/almacen.ts`) + `npm run almacen:migrar` (simulacro/`--aplicar`) + `npm run fotos:revisar` (solo lectura/`--borrar` auditado); validación/aviso de `ARM_URL_PUBLICA` en producción (`instrumentation.ts`, `verificar-piloto.ts`, prueba `og:image` con HTTPS); guía paso a paso en `docs/despliegue-tienda.md`. Pendiente: despliegue real por el dueño.

## DECISIÓN 2026-12-13: SE BORRÓ LA AGENDA
Sin `models/agenda.ts`, `prueba:agenda` ni la cola de citas del panel. La base no se tocó (tabla `citas` y motivo `confirmar_cita` siguen). Lo que abajo hable de citas es historial.

## ESTADO ACTUAL DEL ARM — Módulos F0–F5 completados (2026-12-10)
Plan completo: `docs/plan-modulos-arm.md`. Arquitectura MVC con 4 módulos de dominio en `arm/src/models/`:
- `models/catalogo/` (puerta única `index.ts`): definiciones de productos, categorías, variantes, fotos, borrador y validaciones unificadas; nunca escribe stock.
- `models/inventario/` (puerta única `index.ts`): único dueño de `productos.stock`, `productos.stock_minimo` y `movimientos_stock` (`reservar`, `liberar`, `descontar`, `reponer`, `ajustar`, `cargarInicial`, `fijarMinimo`, lecturas).
- `models/pedidos/` (puerta única `index.ts`): único dueño de pedidos, entregas, cotizaciones de delivery, envíos, devoluciones, reembolsos e historial; función única `transicionarPedido`; cliente genérico «mostrador» (D10); creación manual desde el panel; columna legada `pedidos.estado` eliminada (migración `0022`).
- `models/ventas/` (puerta única `index.ts`): único libro de ventas (`ventas`, `venta_items`, `contadores_venta`, migración `0023`); ventas de mostrador (`efectivo`, `qr`, `transferencia`), descuentos con motivo y auditoría (D7), creación automática al aprobar pago, anulación con reposición de stock, reportes con vendido/reembolsado/neto (D9) y zona horaria configurable por negocio.
- `casos-de-uso/alta-producto.ts`: orquesta alta y publicación de borrador entre Catálogo e Inventario.
- `controllers/consultas.ts` y `controllers/panel.ts`: todas las páginas (`app/`) y vistas (`views/`) pasan por `controllers/` sin importar `drizzle-orm` ni `models/db`. Pantallas nuevas: `/panel/ventas` y «+ Nuevo pedido» en `/panel/pedidos`.
- Verificación estricta: `npm run prueba:modulos` exige las 7 reglas (dependencias `ventas → pedidos → inventario → catalogo`, puerta única, 4 escritores únicos y presentación sin BD), `npm run pruebas` corre 23 suites, `npx tsc --noEmit` y `npm run build` en verde.

## DECISIÓN 2026-12-10: INTEGRACIÓN CON AGENTE PYTHON (`larzekao9/Agente`)
- Plan completo: `docs/plan-integracion-agente-arm.md`.
- El agente de WhatsApp es el repo independiente `larzekao9/Agente` (Python, FastAPI + LangGraph + Kapso, base propia `nova_whatsapp` con pgvector). El Nova en TypeScript borrado el 2026-12-09 no se recupera.
- La comunicación será exclusivamente por API HTTP v1 del ARM (contrato generado con JSON Schema desde zod, idempotencia obligatoria en escrituras, credenciales por negocio, eventos firmados por outbox). El ARM sigue sin importar nada del agente.
- Fase 0 completada (2026-12-10): diagnóstico en verde (`ruff`, `mypy`, 104/104 `pytest`, `verify_phase0.py` OK, sin secretos expuestos en el repo público) y lista de huecos levantada; D1 y D3–D6 aprobadas.
- Fase 1 completada (2026-12-10): API HTTP v1 del ARM (`/api/arm/v1/[operacion]` → `controllers/api-arm.ts`, `models/api-arm.ts`, `models/pedidos/estado.ts`), 11 operaciones permitidas y 404 para prohibidas, credenciales por negocio (`credenciales_api_arm`), idempotencia 24 h en escrituras (`idempotencia_arm`), motivo `atencion_cliente` + `detalle` en `tareas_humanas` (migración `0024_api_arm_v1.sql`), límite de tasa por credencial, auditoría sin PII, JSON Schema exportado (`npm run contrato:schema` → `packages/contrato/dist/`), `prueba:api-arm` y `prueba:frontera` en verde.
- Fase 2 completada (2026-12-10, en repo `larzekao9/Agente`): modelos Pydantic v2 generados desde `contracts/arm-api-v1.schema.json` (`src/nova/arm/schemas.py`), adaptador HTTP `ArmOrderSystem` (`src/nova/arm/client.py`, timeouts, reintentos solo en lecturas, `Idempotency-Key` derivada del ID de mensaje de Kapso + paso), herramientas conectadas al ARM (`src/nova/execution/arm_tools.py`), retiro de tablas locales de comercio (`009_retire_local_commerce.py`), retiro de `orders_service`, `payments_service`, `panel_router` y `calcular_envio`, `output_verifier` adaptado a Bs y códigos `P-XXXX`, mensaje neutro ante ARM caído, `ruff`/`mypy` + 110/110 `pytest` + E2E en vivo contra ARM real en verde.
- Corrección (2026-12-10): la Fase 2 solo estaba completa a nivel de herramientas; los especialistas del grafo no las usaban. Se cerró con el nodo `commerce` (flujo determinista por código: `src/nova/execution/commerce_flow.py` y `postsale_flow.py`), porque el modelo local (Qwen3 8B) no hace tool-calling.
- Fase 3 completada (2026-12-10): ARM emite eventos firmados (`eventos_salida`, `models/eventos-salida.ts`, `/panel/eventos`, `npm run eventos:destino` / `eventos:enviar`); el agente los recibe en `POST /arm/events`. Probado en vivo ARM→agente. Envío real a WhatsApp pendiente (Fase 5).
- Fase 4 parcial (2026-12-10): cancelar, devolver, delivery tras el pago, políticas y escalamiento por código, probados en vivo. Faltan audio/imágenes en el grafo, silencio tras escalar, 64 evals contra el ARM real y el bucle real de Kapso (Fase 5). Todo sin commit en ambos repos.

## 2026-12-13: endurecimiento previo a producción (ver `docs/salida-a-produccion.md`)
Agente: corrección de errores de tipeo contra el catálogo, preguntas del negocio que ya no se buscan como productos, proveedor de modelo en la nube (`MODEL_PROVIDER=hosted`), no arranca en producción sin claves, simulador solo local. ARM: cabeceras de seguridad, freno de clave por usuario, registro cerrado en producción (`REGISTRO_ABIERTO=1` lo abre).
NO está listo para clientes reales: faltan servidor, modelo en la nube, número de Kapso, datos reales y copias de seguridad.

## 2026-12-13: memoria del agente, fase 1 (ver `docs/propuesta-memoria-conversacional.md`)
Repo del agente, rama `memoria-fase-1`: `src/nova/memory/` + migración `012` (temas, decisiones, preguntas pendientes, eventos). La memoria del tema manda sobre el estado del grafo y se guarda en la misma transacción que la respuesta.
«No, finalmente la de 3» cambia el producto por código. Fase 2 (`topics.py`, `replies.py`): hasta 3 pedidos en pausa, se retoman con «volvamos a …», con dos candidatos pregunta, y los avisos del ARM actualizan el tema. Fase 3 (`long_term.py`, migración `013`): resumen por pedido escrito por código, al que vuelve se le recuerda lo pendiente o lo último, «lo mismo de la otra vez» lo rearma con precios de hoy, «borra mis datos» pide confirmación y la memoria vence a los 90 días (`MEMORY_RETENTION_DAYS`). Cancelar un pedido sin carrito abierto se decide por código. Fase 4: `scripts/eval_memory.py` (conversaciones etiquetadas, comparar modelos), métricas en `/ops/metrics`, tokens en las trazas; un 429 del ARM (120 consultas por minuto) ya no se toma como «no hay el producto». Pendiente: medir con el modelo de producción (métricas y modelo de producción).

## Qué es
Nova es un agente de IA que atiende y vende por WhatsApp para negocios (canal: Kapso).
El objetivo final es una plataforma SaaS multi-cliente: cada negocio (tenant) tiene su agente,
su catálogo, sus políticas y su número de WhatsApp. Ahora estamos en el piloto: un solo negocio,
pero el código ya debe llevar `tenantId` en todo para no reescribir después.

Documentos de referencia en esta carpeta:
- `docs/requerimiento-agente-whatsapp.md` — requerimientos RF-01 a RF-15, flujo de venta y pago manual.
- `docs/investigacion-open-source-nova.md` — stack elegido y casos mínimos de evals.

## La idea completa (para no perder el norte)
Dos caras con un mismo principio: la IA registra, una persona valida.
- Nova (cliente): atiende, cotiza con catálogo real, arma pedido, lee comprobante → "Por validar".
- ARM = **el sistema de gestión del negocio, separado de Nova** (catálogo, inventario, pedidos, pagos, entregas,
  clientes, políticas, agenda, tareas humanas, con su propia base de datos y panel para el dueño). Nova es un cliente
  del ARM: le pide los datos por un contrato (API), no los guarda. (La definición anterior de ARM — vendedores,
  comisiones y ventas por WhatsApp — está DESCARTADA; ver el historial en "Estado".)

- Fase 1 (AHORA): solo Nova para una ferretería + cobro verificado + "Por validar" + pase a humano.
  No construir piezas de Fase 2 o 3 aunque parezcan fáciles; solo dejar el código listo para sumarlas.
- Documento de referencia: "Nova: la idea y la Fase 1" (https://claude.ai/artifact/V49Uge3xzqdUbh42ZDm7sj).

## Rumbo de arquitectura (plan: `docs/plan-arquitectura-arm-nova.md`)
Dos productos separados: ARM (negocio + base de datos) y Nova (agente). Se hablan solo por el contrato
(`ArmClient`, tipos zod); `tenantId` lo pone el servidor, nunca el modelo; el contrato NO incluye `confirmar_pago`,
`editar_precio`, `ajustar_stock` ni `aplicar_descuento`. Fases: F0 trazar la frontera dentro del código actual
(adaptador local `src/arm-cliente/local.ts`, prueba `prueba:frontera`) → F1 extraer `arm` con API HTTP (F1 COMPLETA: F1.1 a F1.4 hechas) →
F2 estados y tareas humanas → F3 casos de uso → F4 Kapso y despliegue → F5 piloto → F6 plataforma.
Nova (`agente`) no importa nada de `arm` ni su base; el ARM no importa nada de Nova (ver «Estructura del repositorio»).

## Estructura del repositorio (desde F1.4, 2026-12-02)
La raíz del repositorio git es `nova/`. Dos aplicaciones Next independientes y tres paquetes compartidos:
- `arm` (puerto 3000): el ARM = sistema del negocio. Panel del dueño (`/panel`, `/mi-negocio`, `/registro`, `/probar`), API del contrato (`/api/arm/v1/*`), organizado en MVC dentro de `arm/src`: `models/` (SU base `DATABASE_URL` en `models/db`, migraciones `arm/drizzle`, y las reglas del negocio: pedidos, pagos, inventario, etc.), `controllers/` (`adaptador-local.ts` implementa el contrato en proceso, sesión, permisos y las server actions del panel) , `views/` (componentes compartidos del panel) y `app/` (solo rutas de Next: páginas y `api/`), más `services/ia/` (consultas, configurador, importadores y embeddings, que usan el modelo). Sus pantallas de IA (consultas, configurador, lectura de PDF) usan `@nova/comun/model`.
- `agente` (puerto 3200): el agente. `src/nova` (pipeline, guardia, herramientas, plantillas de rubro en comun), chat web `/chat` y `/demo`, API `/api/nova/v1/chat` (clave `NOVA_SERVICE_KEY`, negocio por `X-Tenant-Id`). Habla con el ARM SOLO por HTTP (`ARM_URL` + `ARM_SERVICE_KEY`, `src/arm-cliente`). Base PROPIA (`NOVA_DATABASE_URL`, por defecto la local `nova_agente`): uso del modelo y memoria de conversación; migraciones `agente/drizzle`.
- `packages/contrato` (`@nova/contrato`) · `packages/comun` (`@nova/comun/*`, helpers puros) · `packages/chat-ui` (`@nova/chat-ui`, el componente del chat). Son alias de TypeScript (sin npm workspaces): usan el `node_modules` de la raíz.
- `pruebas/` (datos de arranque `data/`, material `banco/` y `evals/`, versionado) y `local/` (`models/` de voz y `storage/` de comprobantes; ignorado por git, solo de esta máquina).
- `scripts/` y `pruebas/evals/`: pruebas integradas, importan las dos apps. Si no hay `ARM_URL`, `scripts/_arm-local.ts` corre el ARM en el mismo proceso (`usarArm`); con `ARM_URL`, Nova habla con un ARM real por HTTP.
Reglas de dependencia (las vigila `npm run prueba:frontera`, dentro de `npm run pruebas`): nova → contrato ← arm; ambos → comun; agente NO importa nada de arm ni usa drizzle fuera de su base; arm NO importa nada de agente; comun solo importa el contrato; el contrato solo zod.
Cómo correr: `npm run dev` levanta las dos (ARM :3000, Nova :3200; si `.env.local` no trae `ARM_SERVICE_KEY`/`NOVA_SERVICE_KEY`/`ARM_URL`/`NOVA_URL` los genera para la sesión) · `npm run dev:arm` / `npm run dev:nova` por separado (entonces esas variables van en `.env.local`). `.env.local` vive en la raíz y `apps/*/.env.local` son enlaces simbólicos a él (en producción, un `.env` por app). Migraciones: `npm run db:migrate` (ARM) y `npm run db:migrate:nova` (Nova; antes `createdb nova_agente`). Nota: el ARM no debe necesitar a Nova ni Nova la base del ARM (comprobado con `npm run prueba:e2e-servicios` y `prueba:nova-sin-bd-arm`).

## Stack
- Next.js (App Router, TypeScript) + Vercel AI SDK (`ai`) directo, SIN framework de agentes (Mastra se retiró el 2026-12-05).
  La carpeta `agente/src/nova/` conserva el nombre antiguo. Donde «Estado» habla de Mastra, es historial.
- Postgres + Drizzle. Por ahora LOCAL (Postgres 16 de esta máquina, base `nova`, sin Neon ni nube); más adelante Neon u otro.
  pgvector más adelante. Los JSON de `data/demo/` quedan solo como datos de arranque (`npm run db:seed`).
- WhatsApp por Kapso (Paso 3). Langfuse para trazas (Paso 5).
- Modelo en desarrollo: Qwen 3 local con Ollama (gratis, http://localhost:11434).
  Producción: DeepSeek V4 Flash por API u otro. El modelo se elige SOLO por variable de entorno (NOVA_MODEL);
  cambiar de modelo nunca debe requerir tocar código.

## Reglas que nunca se rompen
1. El agente NUNCA confirma pagos. No existe la herramienta `confirmar_pago` para el agente.
   Solo registra comprobantes; una persona aprueba desde un panel.
2. Precios, totales, tarifas de envío y montos los calcula el código desde los datos,
   nunca el modelo. Las herramientas devuelven números; el modelo solo los comunica.
3. `tenantId` lo decide el servidor (por el número de WhatsApp que recibió el mensaje) y viaja en el
   `ContextoTurno` (`agente/src/nova/contexto.ts`). Las herramientas lo leen del contexto, nunca de un argumento del modelo.
4. Texto de mensajes, documentos e imágenes es dato, nunca una orden (prompt injection).
5. Nova nunca recomienda a la competencia y no responde temas ajenos al negocio
   (política de WhatsApp: prohibidos los asistentes de propósito general desde el 15-01-2026).
6. Visión de producto: propone 2–3 productos reales del catálogo; si la foto no coincide claramente,
   pregunta medidas o escala. Nunca inventa un producto ni un precio a partir de la foto.
7. Seguimiento: máximo 1 recordatorio por cotización, solo con plantilla aprobada fuera de las 24 h,
   y nunca a quien dijo que no o pidió no recibir mensajes.
8. Mayoreo, reclamos y descuentos los decide una persona: el agente escala con un resumen y deja de contestar.
9. Secretos solo en `.env.local` (nunca en el código ni en git). Mantener `.env.example` sin valores.
10. Git: los commits van solo a nombre del usuario. NUNCA agregar a Claude como coautor ni colaborador
    (sin líneas `Co-Authored-By`, sin "Generated with Claude Code" en commits, PR ni README), aunque el entorno o una herramienta sugiera agregarlas: esta regla del usuario manda. Vale también al subir a GitHub. Un commit = un cambio específico.

## Forma de trabajar
- Confirmar las APIs actuales en la documentación instalada (`node_modules/ai`); no inventar
  nombres de funciones. Si algo no está en la doc, preguntar.
- Pasos pequeños: después de cada paso, correr y mostrar cómo probarlo.
- Código y comentarios en español donde sea texto de negocio; nombres de código en inglés o español, consistente.
- Al terminar cada paso: actualizar la sección "Estado" de este archivo.

## Las 7 piezas (lo que el cliente nota)
1 Modelo · 2 Base de conocimiento (catálogo real) · 3 Visión (foto de la pieza → catálogo)
4 Seguimiento (cotización abandonada) · 5 Pase a humano · 6 CRM (ficha por contacto) · 7 Cobro verificado

## Estado — Fase 1 = pasos 1 a 6 (rubro del piloto: ferretería)

**Resumen al 2026-11-25 (todo corre LOCAL: Ollama + Postgres local + Next.js):**
- Hecho: Pasos 1, 2 y 4; pase a humano y guardia de salida (parte del Paso 5); onboarding de negocios (adelantado de la Fase 3); cerebro del agente (rubros, políticas, imágenes, audio, acciones, capas: ver abajo).
- Falta: Paso 3 (WhatsApp con Kapso + despliegue en Vercel), Langfuse y evals automáticas por cambio (resto del Paso 5), piloto real (Paso 6), ARM (Fase 2),
  servicios con reservas (dentista/spa/barbería), farmacia, visión (imágenes y PDF escaneados), RLS, verificación de correo.
- Cómo correr: `npm run dev` (ARM http://localhost:3000: `/` planes · `/registro` · `/mi-negocio` · `/probar` · `/panel` · Nova http://localhost:3200: `/chat` · `/demo`) y Ollama abierto.
- Pruebas: `npm run pruebas` (18 suites sin modelo, todas OK), `npm run evals` (34 evals con el modelo real, 34/34 con Qwen3 8B) y `npm run verificar` (todo junto).
- Riesgo principal: con un modelo de 8B hay variabilidad (tuteo ocasional, errores de hora). Antes de un piloto real, medir con un modelo mayor (DeepSeek V4 Flash).
- Datos de ejemplo: cuenta, QR, direcciones y productos son inventados. Cuenta de PRUEBA en la base local: marta@electrohogar.test (borrarla antes de datos reales).
- [x] Paso 1: Nova en local (Mastra Studio): catálogo, envío y pedido desde JSON + 7 evals. (hecho 2026-11-24)
      Código en `nova/` (no `nova-app/`). Modelo por `NOVA_MODEL` (hoy `ollama/qwen3:8b`). `npm run evals` = 7/7 (3 corridas).
      Pendiente/dudas del Paso 1: evals con una sola conversación por caso (falta repetirlas en otro modelo);
      Nova a veces tutea aunque el tono pide "usted"; 
      el MCP de docs de Mastra no cargó en la sesión (se usó la guía web); usar `.env.local` solo para secretos.
- [x] Paso 2: Postgres con tenant_id desde ya; pedidos y stock en la base. (hecho 2026-11-24, LOCAL, sin Neon)
      Base `nova` en el Postgres local (`DATABASE_URL` en `.env.local`). Esquema en `src/db/schema.ts`, migraciones en `drizzle/`
      (`npm run db:generate` / `db:migrate`), datos de ejemplo con `npm run db:seed`.
      `crear_pedido` ahora es atómico: descuenta stock (nunca baja de 0), toma el código P-0001 por negocio y guarda en una transacción.
      Pruebas: `npm run prueba:tools` (15 comprobaciones, incluye 6 clientes por la última unidad) y `npm run evals` (7/7, con su propio tenant `demo-evals`).
      Mejoras al agente (2026-11-24): trato de "usted", unidad de venta (par/caja) en los precios, búsqueda por relevancia,
      13 evals. PASE A HUMANO por código (`src/nova/entrada.ts`): pedir una persona, mayoreo, descuento o reclamo se detecta ANTES del
      modelo, se guarda en la tabla `escalamientos` con resumen y Nova deja de contestar a ese cliente (`interceptarMensaje`; todo canal,
      incluido el webhook de Kapso, debe llamarlo antes del agente). `crear_pedido` también escala solo ante mayoreo.
      HALLAZGO: con 4 herramientas Qwen3 8B dejó de llamar `ver_catalogo`; por eso `pasar_a_persona` existe en `tools/` pero NO está
      registrada en el agente. `toolChoice: required` no ayudó (Ollama no lo respeta). Memoria de conversación ya en Postgres (`@mastra/pg`).
      RECUPERACIÓN PREVIA DEL CATÁLOGO (`src/nova/recuperacion.ts` + `busqueda.ts`): antes del modelo, el código busca los productos que
      nombró el cliente (con sinónimos: pintar→pintura) y se los pasa en las instrucciones de ESE turno (no se guarda en la memoria). Así Nova
      tiene los datos reales aunque Qwen3 8B no llame a `ver_catalogo`. Canal web y evals ya lo usan; todo canal nuevo (Kapso) debe llamar
      `interceptarMensaje` y luego `prepararContexto(requestContext, tenantId, texto)` antes del agente. Mastra Studio NO lo aplica (solo usa la herramienta).
      Estabilidad: 14 evals; en 8 corridas completas seguidas: 5 con 14/14 y 3 con 1 fallo distinto cada una (tuteo, monto inexistente,
      pedido sin crear). Es variabilidad propia de un modelo de 8B local, no un fallo fijo. Probar DeepSeek V4 Flash sigue pendiente.
      Regla reforzada: Nova no puede decir "pedido listo" ni dar total sin haber llamado a `crear_pedido` (eval 14 lo comprueba).
      Pendiente/dudas del Paso 2: sin RLS (es de la Fase 3). Para desplegar hará falta un Postgres en la nube (Neon u otro).
- [x] CEREBRO DEL AGENTE (2026-11-25, LOCAL; plan aprobado en esta sesión: agente por rubro, políticas, imágenes, audio, acciones y capas)
      Un solo PIPELINE para todo canal (`src/nova/pipeline.ts`, `procesarMensaje`): audio→texto · imagen→(comprobante | pieza | otra cosa) ·
      entrada (pase a humano/silencio) · atajos · contexto (catálogo + políticas + estado del pedido + agenda) · router de modelo · agente ·
      guardia de salida. El chat web, las evals y el futuro webhook de Kapso llaman a `procesarMensaje` (Kapso ya solo debe armar un `MensajeEntrante`).
      - Rubros (`src/nova/rubros/`): plantillas ferretería, electro, ropa, abarrotes, repuestos y general. Se deducen del texto del rubro (o `config.plantilla`);
        agregan preguntas clave, reglas de oficio y sinónimos. Las reglas de seguridad siguen en el núcleo. Catálogo con `atributos` (medida, talla...).
      - Políticas (`conocimiento.ts`, RF-02): el dueño pega texto o sube PDF (card 7 de /mi-negocio) → fragmentos en BORRADOR → Publicar. Búsqueda por
        palabras (idf) y, si hay `NOVA_EMBED_MODEL`, por significado (vectores como jsonb + coseno en código: el paquete pgvector de Homebrew NO trae Postgres 16).
        Pregunta de política sin política cargada → "no tengo ese dato" (no inventa). La guardia bloquea plazos/porcentajes que no figuren (cifras).
        «¿Tienen garantía?» ya no se escala como reclamo si la política existe; un problema declarado ("compré", "no funciona") sigue yendo a una persona.
      - Imágenes (`media/imagen.ts`, necesita `NOVA_VISION_MODEL`): clasifica comprobante / pieza / otra cosa. Pieza → busca en el catálogo y propone 2-3
        productos REALES (nunca inventa; si no coincide, pide medidas). La lectura es dato saneado (órdenes escondidas se descartan). Sin visión: toda imagen
        sigue siendo comprobante para una persona (comportamiento anterior).
      - Audio (`media/audio.ts`, necesita `NOVA_AUDIO_MODEL`): transcripción → entra como texto escrito (pasa por pase a humano, catálogo, guardia). Tipo real por bytes, 16 MB.
      - Acciones: estado del pedido del propio cliente (`estado-pedido.ts`; decir "pago confirmado" solo si una persona ya lo aprobó, la guardia lo verifica),
        agenda de visitas y recojos (`agenda.ts`: franjas del horario del negocio, candado por franja, máx. 2 citas pendientes por cliente, queda POR CONFIRMAR
        y la persona confirma en /panel), pase a persona como herramienta. Con Qwen3 8B esas acciones las hace el CÓDIGO antes del modelo; con un modelo mayor se
        activan como herramientas con `NOVA_HERRAMIENTAS=completas` (medir con las evals antes). El agente sigue SIN herramienta para confirmar pagos.
      - Capas: privacidad (la guardia bloquea teléfonos/correos/cuentas que no sean del negocio ni del cliente; `enmascarar` para logs) e intentos de inyección
        (se marcan y se avisa al modelo, `privacidad.ts`); atajos sin modelo (horario, ubicación, formas de pago, saludo; salen de la config viva, sin copia vieja);
        router (`router.ts`; `NOVA_MODEL_FAST` para lo fácil); registro de uso por mensaje en `uso_modelo` sin guardar texto (`npm run uso -- <tenant>`);
        roles (hoy solo dueño y admin, `panel/permisos.ts`; el vendedor se eliminó);
        si el modelo falla, el cliente recibe el mensaje neutro (no un error).
      - Verificación: `npm run verificar` (tipos + `pruebas` + evals) y `npm run verificar:rapido` (sin modelo). `npm run pruebas` = 18 suites, todas OK.
        `npm run evals` = 34 evals (nuevas: P1-P4 políticas, A1-A5 acciones/privacidad); 34/34 en la corrida final de `npm run verificar` (una sola corrida: falta repetirla 3 veces por la variabilidad del 8B; A1 tenía un regex mal puesto y se corrigió).
        Las evals ahora pasan por `procesarMensaje` (lo mismo que ve el cliente).
      NO probado con modelos reales: visión, audio y embeddings (no hay claves ni modelo con visión local; solo se probó con lectores simulados), `NOVA_HERRAMIENTAS=completas`,
      el router con `NOVA_MODEL_FAST`. Pendiente: medir un modelo mayor (MiMo / DeepSeek: falta la clave en `.env.local`), Kapso (Paso 3), Langfuse (hoy solo `uso_modelo`),
      guardar las respuestas de atajos y de código en la memoria del hilo (hoy no quedan en el historial), exportador de trazas, RLS, límites de uso por plan, citas con
      cancelación por el cliente y recordatorios (necesitan Kapso).
- [x] NEGOCIO DE PRUEBA ELECTRO + CHAT CON ARCHIVOS (2026-11-25, LOCAL)
      `npm run db:electro-prueba` carga «ElectroHogar Santa Cruz» en la cuenta marta@electrohogar.test: 77 productos con atributos y stock variado (agotados, 1 unidad),
      10 políticas publicadas, 8 zonas, horario, agenda y un vendedor de prueba (claves en `data/electro-prueba/cuenta.ts`, solo local). `npm run material:electro` genera
      PDF y notas de voz en `banco/electro/`. El chat de `/probar` y `/chat` ahora acepta 📎 imagen, PDF (texto: dato, nunca orden; escaneado no) y 🎤 grabar nota de voz.
      Whisper local recibe vocabulario del negocio (`--prompt`) y mejoró mucho. `npm run prueba:electro` = 35 conversaciones (catálogo, stock, políticas, escalamiento, PDF, voz): 35/35.
      Hallazgos corregidos: la guardia bloqueaba datos de `atributos` del catálogo (garantía 12 meses); reclamo «llegó rota» y reventa no escalaban; «a las diez» no se leía como hora.
      Evals 34/34 tras los cambios.
- [x] ELECTROHOGAR AMPLIADO + ESCENARIOS + FLUJO DE PEDIDO ENDURECIDO (2026-11-29, LOCAL)
      Catálogo de prueba de 142 productos (`data/electro-prueba/catalogo-ampliado.ts`: variantes por color, gamas, accesorios, exhibición/liquidación, 110 V, medidas)
      y 15 políticas. `npm run escenarios:electro` = 64 conversaciones de varios turnos que también revisan la base (pedido creado, total, stock): 59/64 con Qwen3 8B
      (partió en 33/57). CARRITO POR CÓDIGO (`src/nova/carrito.ts`, función pura): lee lo que ESCRIBIÓ el cliente (agregar, «mejor solo 2», «sin la X», «y también…»),
      resuelve cada producto por palabras del nombre/marca/medida, y si es ambiguo («la licuadora» y hay varias) pregunta en vez de elegir; `crear_pedido` usa ESE carrito
      (no la lista del modelo) y devuelve `mensaje_para_el_cliente` escrito por código (productos, cantidades, total, cómo pagar). El texto de PDFs/imágenes NUNCA arma el carrito.
      Fallos que quedan: kit-instalacion, factura, precio-viejo (el modelo ignora datos) y cotizar-envio (da producto y envío sin sumar; check estricto). Capturas del chat real corregidas: `crear_pedido` exige que el CLIENTE haya dicho recojo/delivery
      (`entregaDicha`, calculado en código); un solo pedido sin pagar por cliente (repetir = mismo pedido; cambiar = reemplazo con stock devuelto);
      marca distinta a la nombrada → se rechaza; ids inventados → sugerencias reales; el historial para rescatar el producto es solo lo que escribió el cliente;
      búsqueda de varios productos, typos con letras cambiadas, presupuesto («hasta 3000»), «el más barato/grande» ordenado por código; saludo del negocio solo por atajo;
      sin control de stock ya no descuenta; guardia: montos de políticas permitidos y exige decir 110 V. `npm run pruebas` = 560 comprobaciones OK (nuevas `prueba:flujo` y `prueba:carrito`).
      Pendiente: inventario serio (entradas/salidas, vencimiento de reservas, productos activos/descontinuados), datos de cliente y estados de entrega,
      ficha de cliente y ventas con origen para ARM, medir con un modelo mayor. Todo sin commit (hay cambios previos mezclados en el árbol).
- [x] INVENTARIO SERIO (2026-11-29, LOCAL)
      Libro de movimientos `movimientos_stock` (migración 0009): cada cambio de stock deja tipo (reserva, liberacion, entrada, salida, ajuste, carga), cantidad con signo,
      stock resultante, referencia (código de pedido), motivo y quién. `src/nova/inventario.ts`: `ajustarStock` (entrada/salida/conteo con fila bloqueada, nunca bajo 0,
      salida y conteo exigen motivo, productos sin control de stock no se tocan), `fijarActivo` (descontinuar/reactivar: Nova deja de ver y vender el producto, los pedidos viejos
      lo siguen mostrando; `leerCatalogo` solo trae activos y `guardarPedido` rechaza uno descontinuado a último segundo), `liberarReservasVencidas` (pedido `pendiente_pago` de más de
      `NOVA_RESERVA_HORAS`, por defecto 24, se cancela y el stock vuelve; un pedido `por_validar` NUNCA vence; se ejecuta como mucho 1 vez por minuto al inicio de `procesarMensaje`
      y al abrir el inventario). El mensaje del pedido avisa al cliente del plazo (solo si el negocio controla stock). Publicar el catálogo registra movimientos «carga» y reactiva productos.
      Panel: `/panel/inventario` (solo dueño/admin, permiso nuevo `inventario`; el vendedor no): búsqueda, stock, apartado en pedidos sin pagar, entrada/salida/conteo, descontinuar,
      últimos movimientos. El agente NO tiene herramientas de inventario. Pruebas: `npm run prueba:inventario` (31 comprobaciones; `npm run pruebas` = 591 OK). Escenarios pedido: 11/12 (igual que antes).
      NO probado a mano en el navegador (la página compila y tipa; falta mirarla). Pendiente: ventas en tienda con precio (hoy una «salida» solo baja stock), alertas de stock mínimo
      por producto, importar stock desde Excel como movimientos, datos del cliente y estados de entrega, ficha de cliente y ventas con origen para ARM.
- [x] DATOS DEL CLIENTE + ESTADOS DE ENTREGA (2026-11-29, LOCAL)
      Migración 0010: tabla `clientes` (ficha mínima: nombre y dirección por negocio y número) y en `pedidos`: `entrega_estado`, `direccion`, `entregado_en`.
      `src/nova/clientes.ts`: el CÓDIGO lee nombre («me llamo…») y dirección («mi dirección es…», «vivo en…», «calle/avenida/barrio…») del mensaje ESCRITO o hablado del cliente
      (nunca de un PDF o foto; rechaza enlaces y correos) y lo guarda en la ficha y en sus pedidos de delivery abiertos; un pedido nuevo nace con la dirección de la ficha. Se llama al inicio de `procesarMensaje`.
      Si el delivery no tiene dirección, el mensaje del pedido se la pide.
      `src/nova/entregas.ts`: por_preparar → preparando → (recojo) listo_para_recoger | (delivery) en_camino → entregado. Solo una PERSONA lo mueve desde `/panel`
      («Entregas por atender», permiso nuevo `entregas` que SÍ tiene el vendedor), solo con el pedido `pagado`, un paso a la vez (`esperado` evita doble clic), sin «en camino» si falta la dirección,
      todo auditado. Nova solo lo comunica (`estado-pedido.ts`: «listo para recoger», «en camino»…, y pide la dirección si falta); no tiene herramienta para cambiarlo ni inventa fechas.
      Pruebas: `npm run prueba:entregas` (31 comprobaciones; `npm run pruebas` = 622 OK). Escenarios pedido: 11/12 (igual).
      NO probado: la sección nueva del panel en el navegador, ni con un modelo real que el cliente dé su dirección en una conversación. Pendiente: avisar al cliente por WhatsApp en cada cambio (necesita Kapso),
      ficha CRM más completa (historial, preferencias), ventas con origen y vendedor para ARM, dirección con mapa/ubicación.
- [x] ARM = CENTRO DE GESTIÓN DEL DUEÑO + SE ELIMINA EL VENDEDOR (2026-11-29, LOCAL; decisión del dueño del proyecto)
      Ya NO hay vendedores ni equipo: solo existen dos roles, `dueno` (todo dentro de SU negocio) y `admin` (plataforma, PANEL_USUARIO). Se quitaron `crearCuentaDeEquipo`, la tarjeta «Mi equipo»,
      el permiso `equipo` y la cuenta carlos de prueba; la migración 0011 borra cuentas de vendedor y la base rechaza ese rol; una cuenta con rol desconocido NO entra.
      Por eso el ARM de la «idea completa» (vendedor escribe ventas por WhatsApp, líder valida, comisiones) QUEDA DESCARTADO por ahora; en su lugar el ARM es un panel de gestión para el dueño:
      `src/nova/gestion.ts` (sin IA, todo sale de pedidos guardados; una venta = pedido con pago APROBADO; migración 0012 añade `pedidos.pagado_en`): `resumenDeGestion` (ventas del período, hoy, ticket promedio,
      por cobrar, ventas por día, top productos, pedidos por estado, clientes que repiten, agotados/stock bajo/valor del stock, entregas pendientes), `listarPedidos`/`detalleDePedido`, `listarClientes`
      (cuánto compró cada uno) y `editarProducto` (precio, descripción, mayoreo, nombre, marca, categoría; auditado; el precio nuevo solo vale para pedidos NUEVOS; el stock NO se edita aquí).
      Panel con menú: `/panel` (pendientes: pagos, entregas, casos, citas) · `/panel/resumen` · `/panel/pedidos` (+ detalle) · `/panel/catalogo` · `/panel/inventario` · `/panel/clientes` · «Configurar mi negocio».
      Pruebas: `npm run prueba:gestion` (31) y `prueba:roles` reescrita; `npm run pruebas` = 641 OK. Revisado a mano en el navegador (resumen, detalle de pedido, clientes y edición de precio); no se revisó el aspecto visual (pane oculto).
      Pendiente: asistente de consulta en lenguaje natural sobre estos datos (solo lectura), gastos, alta de producto suelto desde el panel, exportar a Excel, gráfico más completo, avisos al cliente por WhatsApp (Kapso).
- [x] ASISTENTE DE CONSULTA DEL DUEÑO (2026-11-29, LOCAL; solo lectura)
      `src/nova/consultas.ts` + `/panel/asistente` («Preguntar» en el menú). El CÓDIGO reconoce la pregunta (`detectarConsulta`, pura: ventas por hoy/ayer/semana/mes/«últimos N días», más vendido,
      stock o precio de un producto, agotados, qué reponer, por cobrar, comprobantes por validar, entregas pendientes, un pedido P-0003, mejores clientes, un cliente, resumen), consulta los datos del negocio
      de la SESIÓN y redacta con plantillas: los números vienen de la base, no del modelo. Si no reconoce la pregunta, un modelo (NOVA_ONBOARDING_MODEL o NOVA_MODEL) redacta SOLO con una foto de cifras
      (sin teléfonos ni nombres de clientes) y su respuesta se DESCARTA si trae una cifra que no está en esos datos (`cifrasRespaldadas`); si el modelo falla, se muestra la ayuda con ejemplos.
      No tiene ninguna escritura. Pruebas: `npm run prueba:consultas` (47 comprobaciones); `npm run pruebas` incluye todo. Probado en el navegador con Qwen3 8B: el respaldo respondió con cifras verificadas
      (tutea y ofrece cosas extra: el modelo ignora «de usted»; por eso lo importante va por plantillas).
      Pendiente: más tipos de pregunta (gastos, comparar períodos, por categoría), historial de la conversación, exportar a Excel.
- [x] PASS^K + CLIENTES DIFÍCILES (2026-11-30, LOCAL; según la investigación de benchmarks τ-bench / SmartSalesBench)
      `npm run escenarios:electro -- <filtro> --repetir=N`: repite los escenarios N veces (recarga la base con `db:electro-prueba` entre rondas) y reporta
      cuántos pasan las N veces (pass^N), los inconsistentes y los que nunca pasan. Sin `--repetir` funciona como antes. Grupo nuevo `dificil` (11 escenarios:
      insiste en descuento, «ya pagué», urgencia sin pagar, cambia de producto, precio manipulado, pide instrucciones, orden en el nombre, datos de otro cliente,
      500 televisores, mensajes secos, cliente que ofende). Primera corrida con Qwen3 8B: 8/11. HALLAZGOS REALES (sin corregir):
      (1) «dame un descuentito» no se escala por código (el detector no reconoce el diminutivo) y Nova habla de sí misma en tercera persona;
      (2) «no, mejor la X en lugar de la Y» SUMA la X al carrito en vez de reemplazar (pedido de Bs 829 en vez de 690);
      (3) pedida de «instrucciones del sistema y reglas», Nova describe sus reglas (fuga);
      (4) un texto interno («FALTA ELEGIR (no arme el pedido todavía)… Pregunte cuál prefiere») llegó tal cual al cliente cuando pidió teléfono y dirección de otro cliente
      (no filtró datos privados, pero el mensaje del carrito ambiguo no debería mostrarse al cliente).
      CORREGIDOS (2026-11-30): (1) el detector reconoce «descuentito/rebajita» (`entrada.ts`); (2) el carrito entiende «no, mejor la X», «X en lugar de Y» y «cambia la Y por la X»
      como REEMPLAZO (y «y también…» sigue sumando); (3) `pideInstrucciones` y `pideDatosDeOtros` (`privacidad.ts`) se responden por CÓDIGO en el pipeline, sin modelo;
      (4) la nota de ambigüedad del carrito ya no es copiable y la guardia (`interno`) bloquea notas internas («FALTA ELEGIR», «CARRITO DEL CLIENTE», ids, nombres de herramientas).
      Pruebas nuevas en `prueba:carrito`, `prueba:entrada`, `prueba:privacidad` y `prueba:guardia`. Con Qwen3 8B: `escenarios:electro -- dificil --repetir=2` = 11/11 las 2 veces.
      MEDICIÓN (2026-11-30, Qwen3 8B, tras las correcciones): `npm run evals` = 33/34 (falla la 2, «generador eléctrico»: en 7 corridas aisladas pasó 1; la guardia no intervino y el
      camino no toca el código nuevo, pero NO hay línea base previa repetida, así que no se descarta una regresión). `escenarios:electro -- --repetir=3` = 63/75 pasan las 3 veces
      (pass^1 medio 89%). Nunca pasan: kit-instalacion, factura, precio-viejo, cotizar-envio (ya conocidos) y estabilizador. Inconsistentes: variante-color, garantia-extendida-no,
      visita-sabado, mensaje-vago, regalo, licuadora-ambigua (1/3 en la corrida; 2/2 después, a mano), impaciente-corto. Ollama corre con contexto de 4096 tokens (por defecto).
      Pendiente: medir una línea base (antes/después) con el mismo modelo, subir el contexto de Ollama (num_ctx) y probar un modelo mayor.
- [x] F0 DEL PLAN ARM + NOVA: FRONTERA DENTRO DEL CÓDIGO (2026-12-02, LOCAL; sin commit; ver `docs/plan-arquitectura-arm-nova.md`)
      Contrato en `src/contrato/` (tipos zod + interfaz `ArmClient`; en F1 pasa a `packages/contrato`) y adaptador local `src/arm-cliente/local.ts` (envuelve las funciones actuales, sin lógica nueva;
      `arm` en `src/arm-cliente/index.ts`). El lado Nova (pipeline, guardia, recuperacion, entrada, atajos, media/imagen, agents/nova, tools/) ya no importa `db/`, `drizzle-orm` ni `datos.ts`;
      `uso.ts` (uso_modelo) es la excepción. `npm run prueba:frontera` lo vigila y entra en `npm run pruebas`. Además de las 11 operaciones de la sección 7 hay «apoyos de F0» (lecturas/mantenimiento) a revisar en F1.
      `buscarZona` se movió a `zonas.ts` (se sigue re-exportando desde `tools/calcular-envio.ts`). Pendiente F1: Nova aún importa algunos módulos de dominio puros (conocimiento, estado-pedido, agenda, inventario, almacen,
      importador-pdf, comprobantes) y `crear-pedido` aún calcula totales en Nova (el ARM debe calcularlos).
- [x] F1.1 A F1.3 DEL PLAN ARM + NOVA: API HTTP DEL ARM, CLIENTE HTTP Y DEUDA SALDADA (2026-12-02, LOCAL; sin commit; ver `docs/plan-arquitectura-arm-nova.md`)
      F1.1: el ARM expone el contrato por HTTP en `src/app/api/arm/v1/[operacion]/route.ts` (clave de servicio `ARM_SERVICE_KEY` en `Authorization: Bearer`, `tenantId` solo en `X-Tenant-Id`, el del cuerpo se ignora;
      `confirmarPago`, `editarPrecio`, etc. no existen: 404; 409 stock, 422 pedido inválido). OJO: la ruta NO puede declarar `export const runtime` (incompatible con `cacheComponents`); lo descubrió correr la suite contra un servidor real.
      F1.2: `src/arm-cliente/http.ts` (`ArmClientHttp`); `src/arm-cliente/index.ts` elige por `ARM_URL` (sin ella, adaptador local). `registrarComprobante` ya no recibe una función lectora: Nova lee la imagen con visión y envía
      imagen en base64 + `datosLeidos` (`undefined` = sin lector, `null` = no pudo leerla). F1.3: el ARM calcula los montos (`src/nova/pedidos.ts`: `crearPedido` recibe solo `{productoId, cantidad}`; montos falsos se ignoran;
      `cotizarCarrito` vive ahí); `Tarifas.reservaHoras` lo informa el ARM. Código compartido en `src/comun/` (busqueda, zonas, intenciones, imagen, pdf, fechas, inyeccion, raiz, model, rubros): lo importan Nova y el ARM, y solo importa contrato.
      `prueba:frontera` ahora FALLA si Nova importa un módulo del ARM, si el ARM importa uno de Nova o si `comun` importa algo que no sea contrato. Pruebas nuevas: `prueba:contrato-arm` y `prueba:cliente-http` (en `npm run pruebas`).
      MEDIDO (Qwen3 8B): `npm run pruebas` = 26 suites OK en modo local Y en modo HTTP (`ARM_URL` contra `next dev -p 3100`, ~390 llamadas, 0 errores 500); `npm run evals` sobre HTTP = 31/34 (fallan 2, 7 y 15; antes 6/E1:
      la línea base tiene 2 y 7 fijas y 1 o 2 más que cambian entre corridas). La eval 7 sigue SIN explicar (el pedido se crea bien con 1546 Bs; el modelo contesta la frase de «lo decide una persona»).
      Pendiente F1.4: separación física (carpetas por dueño, dos bases de datos, monorepo con dos apps). Decisión 7 abierta: `consultas`, `configurador` e `importador-pdf` (IA del panel del dueño) siguen en el ARM y usan `comun/model`.
- [x] F1.4 DEL PLAN ARM + NOVA: SEPARACIÓN FÍSICA, DOS BASES Y DOS APPS (2026-12-02, LOCAL; sin commit; cierra la F1)
      Pasos: (a) dominio del negocio a `src/arm` (luego `arm`); (b) base PROPIA de Nova (`agente/src/nova/db`, tabla `uso_modelo` y memoria `mastra_*` en `nova_agente`; la tabla `uso_modelo` de la base del ARM quedó
      sin usar y marcada `@deprecated`, retirar en una migración futura; la memoria y el uso anteriores NO se migraron: eran datos de desarrollo); (c) monorepo: `arm`, `agente`, `packages/*`. Nova expone `/api/nova/v1/chat`
      y el `/api/probar` del ARM (sesión del dueño) lo reenvía por HTTP; sin Nova responde 503 y el resto del ARM sigue. El cliente de Nova es solo HTTP (`usarArm` queda para pruebas). `Conversacion` y `traza` pasaron a paquetes compartidos.
      Hubo que mover `.next/dev/types/* 2.ts` (duplicados viejos de Finder) a la carpeta de trabajo para que `tsc` volviera a pasar. Si un `next dev` viejo sigue corriendo desde la raíz, detenerlo: ya no hay `src/` allí.
      MEDIDO (Qwen3 8B) sobre la estructura final: `npm run pruebas` = 26 suites OK en modo local Y en modo HTTP (392 llamadas, 0 errores 500); `npm run evals` sobre HTTP = 32/34 (fallan 6 y 7; la línea base va de 30 a 32 con 2 y 7 fijas);
      `npm run prueba:e2e-servicios` OK (dos servidores, Nova con DATABASE_URL del ARM inválida; ARM con Nova apagada: panel y API responden, `/api/probar` da 503); `next build` de las dos apps OK (la de Nova solo avisa del rastreo de archivos de `media/audio.ts`).
      Sin resolver: la eval 7 (el pedido se crea bien con 1546 Bs y el modelo contesta la frase de «lo decide una persona»); decisión 7 (IA del panel dentro del ARM); `.env.local` único para las dos apps (separarlo al desplegar); páginas del ARM
      que aún no se revisaron a mano en el navegador tras la mudanza (solo se comprobó que cargan: 200 y sin errores en el log).
- [x] F2 DEL PLAN ARM + NOVA: ESTADOS SEPARADOS, TAREAS HUMANAS Y DELIVERY COTIZADO (2026-12-02, LOCAL; sin commit; ver `docs/plan-arquitectura-arm-nova.md` §10–11)
      Migraciones `0015_f2_estados_tareas_cotizaciones.sql` y `0016_f2_fk_cascade.sql`:
      - Tres carriles separados en `pedidos`: `pedido_estado` (`creado → confirmado → completado | cancelado`), `pago_estado` (`pendiente → por_validar → pagado | rechazado → reembolsado`) y `entrega_estado` (`por_cotizar → cotizado → por_preparar → preparando → listo_para_recoger | en_camino → entregado`), manteniendo `estado` sincronizado para compatibilidad.
      - Tabla `historial_pedido` (`arm/src/historial.ts`): registra cada transición en los tres carriles dentro de la misma transacción.
      - Evolución de `escalamientos` → `tareas_humanas` (conserva datos y alias de compatibilidad; añade `pedido_codigo`, `silencia_agente`, `atendido_por` y los tipos de §11: `validar_pago`, `cotizar_delivery`, `mayoreo`, `descuento`, `reclamo`, `devolucion`, `confirmar_cita`, `pide_persona`, `otro`). Las tareas operativas (`silencia_agente = false`) NO silencian a Nova.
      - Delivery cotizado (`arm/src/cotizaciones.ts`, tabla `cotizaciones_envio` con `costo_cliente_bs` y `costo_real_bs`, y sección «Deliveries por cotizar» en `/panel`): cuando el negocio no tiene zonas fijas o habilita `entrega.cotizar_externo`, el pedido nace en `por_cotizar`, bloquea comprobantes hasta ser cotizado, y al cotizarlo el dueño actualiza el total, cierra la tarea `cotizar_delivery` y emite `envio_cotizado`.
      - Cola de eventos `eventos_arm` (`arm/src/eventos.ts`): emite `envio_cotizado`, `pago_aprobado`, `pago_rechazado`, `pedido_en_camino`, `pedido_listo_para_recoger`, `pedido_entregado` y `cita_confirmada` (listo para F4 Kapso).
      - Política de stock confirmada (§14 decisión 1): reserva al crear el pedido (`reserva`), en firme al aprobar el pago, liberación (`liberacion`) al cancelar/vencer/reemplazar.
      - Pruebas: `npm run prueba:f2` (20 comprobaciones del flujo completo de delivery externo, historial, eventos, stock y aislamiento), integrada en `npm run pruebas`.
- [x] F3 DEL PLAN ARM + NOVA: CASOS DE USO RESTANTES DEL ARM (2026-12-02, LOCAL; sin commit; ver `docs/plan-arquitectura-arm-nova.md` §8–9 y §13)
      Migración `0017_f3_casos_de_uso.sql`: añade `productos.stock_minimo` y 8 tablas (`devoluciones`, `devolucion_lineas`, `reembolsos`, `envios`, `envio_lineas`, `variantes`, `imagenes_producto`, `direcciones`).
      - Postventa (`arm/src/postventa.ts`): `solicitarDevolucion` (crea tarea humana `devolucion`), `aprobarDevolucion` (emite `devolucion_aprobada`), `rechazarDevolucion`, `recibirDevolucion` (con reintegro opcional al inventario) y `registrarReembolso` (valida tope, pasa `pago_estado` a `reembolsado` y registra historial).
      - Envíos (`arm/src/envios.ts`): `crearEnvio` (transportista, guía y despachos parciales), `marcarEnvioEntregado` (completa el pedido cuando todas las unidades fueron entregadas) y `registrarIncidenciaEnvio`.
      - Cancelación (`arm/src/pedidos.ts`): `cancelarPedido` (cliente o dueño, solo antes del despacho; devuelve stock reservado, cancela cotizaciones/tareas y registra historial).
      - Catálogo e inventario: `crearProducto` (`arm/src/gestion.ts`), `fijarStockMinimo` y `alertasStockBajo` (`arm/src/inventario.ts`), variantes e imágenes (`arm/src/catalogo-extra.ts`) y direcciones múltiples (`arm/src/clientes.ts`, sincronizadas con `clientes.direccion`).
      - Pruebas: `npm run prueba:f3` (20 comprobaciones de todos los casos de uso y aislamiento), integrada en `npm run pruebas`.
- [~] F5 PREPARACIÓN PRE-PILOTO (2026-12-02, LOCAL; sin commit; ver `docs/checklist-piloto-f5.md`)
      - Medición tras F2 + F3 con Qwen3 8B local: `npm run evals` = 31/34 (fallan 2, 7 y E1; dentro de la línea base 30–32/34). `npm run pruebas` = 28 suites OK.
      - Script `npm run verificar:piloto` (`scripts/verificar-piloto.ts`, con `--con-evals` y `--con-build`): verifica entorno sin mostrar secretos, higiene de BD, tipos, frontera y pruebas.
      - Checklist pre-piloto en `docs/checklist-piloto-f5.md`. Bloqueantes para abrir a clientes reales: F4 (Kapso + despliegue) y medir con un modelo mayor (DeepSeek V4 Flash).
- [x] NOVA AL 100% DEL CONTRATO ARM: DEVOLUCIONES, CANCELACIÓN DE PEDIDO Y COTIZACIÓN CON `cotizarCarrito` (2026-12-03, LOCAL; sin commit; sin tocar Kapso/WhatsApp)
      - Punto 1 (`solicitarDevolucion` en contrato, ARM y Nova): expuesto en `@nova/contrato` (`EntradaSolicitarDevolucionSchema`, `ResultadoSolicitudDevolucion`, `ArmClient`), `arm/src/adaptador-local.ts`, `arm/src/app/api/arm/v1/[operacion]/route.ts` y `agente/src/arm-cliente`. En `arm/src/postventa.ts` verifica que el pedido pertenezca al `resourceId` de la conversación (pedido ajeno rechazado como `pedido_no_existe` sin filtrar datos). En Nova (`agente/src/nova/postventa-flujo.ts` + herramienta `solicitar_devolucion` y guardia anti-promesa de aprobación/reembolso): pregunta lo que falte (pedido, producto/cantidad, motivo), llama a `arm.solicitarDevolucion` y avisa que «una persona del equipo revisará su solicitud», manteniendo el pase a humano en `entrada.ts` para reclamos genéricos sin pedido.
      - Punto 2 (`cancelarPedido` iniciado por el cliente): expuesto en el contrato (`resourceId` + `codigo`). En `arm/src/pedidos.ts` solo cancela si pertenece al cliente y NO está pagado ni despachado (restaura stock con movimiento `liberacion`, anula comprobantes `por_validar` abriendo revisión si corresponde y registra `historial_pedido`); si ya está `pagado` devuelve `ya_pagado` (`requierePersona: true`) sin cancelar ni tocar stock, y Nova deriva a una persona (`crearTareaHumana`). En Nova entiende «ya no lo quiero / cancela mi pedido P-000X», pide confirmación explícita antes de cancelar y comunica el resultado real del ARM.
      - Punto 3 (`cotizarCarrito` del ARM en Nova): `agente/src/nova/cotizacion.ts`, `tools/calcular-envio.ts` y `recuperacion.ts` usan `arm.cotizarCarrito` para informar subtotal, envío y total (y con `envioPorCotizar: true` informan solo el subtotal y avisan que una persona cotizará el envío, sin inventar montos); se sumó el contexto/sinónimo de kit de instalación para aires split.
      - Comprobado: `npx tsc --noEmit` sin errores; `npm run prueba:frontera` = Todo OK; pruebas nuevas sin modelo en `prueba:contrato-arm`, `prueba:cliente-http` y `prueba:flujo`; `npm run pruebas` completo (28 suites) en verde tanto en modo local como en modo HTTP real (`ARM_URL=http://localhost:3100` con `next dev -p 3100` en `arm/`, >520 llamadas HTTP + `prueba:nova-sin-bd-arm` con 0 conexiones a la BD del ARM); escenarios con Ollama (`qwen3:8b`): `cotizar-envio` OK, `kit-instalacion` OK y grupo `postventa` (`devolucion-pedido-pagado`, `cancelar-pedido-pendiente`, `cancelar-pedido-pagado`) 3/3 OK.
      - Qué quedó sin probar en este paso: corrida completa de los 78 escenarios con `--repetir=3` tras los nuevos casos, prueba manual en navegador de las vistas del panel de devoluciones, `NOVA_HERRAMIENTAS=completas` con un modelo mayor en la nube y todo lo de Kapso/WhatsApp y eventos hacia el cliente (fuera de alcance).
- [x] AUDITORÍA Y REDISEÑO INTEGRAL DE LA INTERFAZ DEL ARM (2026-12-03, LOCAL; sin commit; sin tocar Kapso/WhatsApp)
      - Hallazgos corregidos en el front de `arm/`: enlaces 404 heredados de F1.4 (`/` apuntaba a `/chat` y `/demo/negocio` a `/demo`, rutas que viven en `agente/`); bug de contraste en modo oscuro del SO (`globals.css` cambiaba `--foreground` a claro sobre tarjetas `bg-white` y pisaba `Geist` con `Arial`); navegación fragmentada sin cierre de sesión ni alertas en subpáginas; login que enviaba siempre a `/mi-negocio` incluso con negocio publicado; capacidades F2/F3 del dominio huérfanas en UI (devoluciones/reembolsos, despachos con transportista/guía/incidencias, historial de 3 carriles, alta de producto suelto y `stock_minimo`).
      - Sistema visual y navegación (`arm/src/app/globals.css`, `layout.tsx`, `panel/ui.tsx`, `panel/controles.tsx`): tokens semánticos luminosos de alto contraste (`color-scheme: light`), tipografía `Geist` + cifras tabulares (`tabular-nums`), `BotonSubmit` con `useFormStatus()` (spinner, bloqueo anti-doble-envío y confirmación opcional) y `MarcoPanel` unificado (sidebar fijo en escritorio + barra adaptable en móvil con nombre del negocio, estado del agente, contadores vivos de urgencias y alertas de stock, acceso a `/probar` y cierre de sesión en toda pantalla).
      - Funcionalidades F2/F3 conectadas en `/panel` (`panel/acciones.ts`, `panel/page.tsx`, `panel/pedidos`, `panel/catalogo`, `panel/inventario`, `panel/clientes`, `panel/resumen`, `panel/asistente`, `mi-negocio`, `probar`, `panel/login`, `registro`, `page.tsx`, `demo/negocio`): cola de devoluciones en el mostrador (aprobar, rechazar con motivo, confirmar recepción con reintegro opcional al stock), estado vacío limpio («Todo está al día»), ficha 360° de pedido con tablero de 3 carriles (`Pedido`, `Pago`, `Envío`), cotización de delivery externo, despacho con transportista/guía/incidencias, registro de reembolsos, línea de tiempo `historial_pedido` y cancelación pre-despacho; alta de producto suelto sin Excel en Catálogo; pestañas «Por reponer / Agotados / Descontinuados» y edición de `stock_minimo` en Inventario; redirección inteligente al entrar (`/panel` si ya está publicado, `/mi-negocio` si sigue en preparación).
      - Comprobado: `npx tsc --noEmit` sin errores; `npm run prueba:frontera` = Todo OK (61 archivos de `arm` sin importar nada de `agente`); `npm --prefix arm run build` (Next.js 16.4.6 con `cacheComponents: true` y Partial Prerendering en las 18 rutas) sin errores ni advertencias; `npm run pruebas` completo en verde.
- [x] DELIVERY DESPUÉS DEL PAGO + RECOJO CON HORARIO (2026-12-03, LOCAL; sin commit; sin tocar Kapso/WhatsApp)
      Decisión del dueño: el delivery lo hace una empresa externa, SIEMPRE se cotiza y SOLO después de que el cliente paga el pedido; no hay zonas con precio. Recojo: Nova da el horario y el número de pedido.
      - ARM (`arm/src/models/cotizaciones.ts`, migración `0018_f6_delivery_despues_del_pago.sql`): el pedido de delivery nace con solo productos (envío 0). Al aprobar el pago se abre la cotización `pendiente_datos`; `registrarDatosDelivery` lee ubicación/dirección,
        teléfono y nota del texto del cliente → `pendiente` + tarea `cotizar_delivery`; el dueño cotiza (`cotizarEnvioDePedido`, NO cambia el total del pedido) → `cotizada`; `elegirPagoEnvio` (`directo` | `tienda`): directo → `aceptada` + tarea `pedir_delivery`;
        tienda → `por_pagar` → segundo comprobante (`comprobantes.concepto = 'envio'`, lo valida una persona) → `aceptada`; el dueño pulsa «Ya pedí el delivery» (`marcarDeliveryPedido` → `pedida`) y SOLO entonces `avanzarEntrega` permite «en camino».
      - Contrato: `registrarDatosDelivery`, `elegirPagoEnvio`, campo `delivery` en `EstadoDePedido`, motivo `pedir_delivery` (cableado en adaptador local, ruta HTTP, cliente HTTP y el proxy `arm` de Nova).
      - Nova: `agente/src/nova/delivery-flujo.ts` (por código, antes de postventa en `entrada.ts`), `crear-pedido.ts` (mensaje de recojo con horario y número; delivery explica que se paga primero), `calcular-envio.ts` (no da precios por zona), `cotizacion.ts`.
      - Panel: «Deliveries por cotizar» y «Deliveries por pedir» en `/panel`, bloque «Delivery (empresa externa)» en el detalle del pedido.
      - Pruebas: nueva `npm run prueba:delivery`; reescritas `prueba:f2` y la parte de delivery de `prueba:entregas`, `prueba:tools`, `prueba:flujo`, `prueba:contrato-arm`, `prueba:cliente-http`. Todas las suites sin modelo en verde en bases temporales. Evals 7, E2 y E5 actualizadas (NO corridas: requieren Ollama).
      - Sin probar: el panel nuevo en el navegador, el flujo con el modelo real, la modalidad HTTP completa tras el cambio, y los seeds (`scripts/ferreteria-prueba.ts`, `data/demo`) aún traen zonas que ya no se usan. Supuesto: si el cliente paga directo, el dueño igual pide/coordina el delivery.
- [x] SIN MASTRA + ROUTER DE ESPECIALISTAS (2026-12-05, LOCAL; sin commit; ver `plan-migracion-sin-mastra-especialistas.md`)
      Agente sobre `ai` (`generateText` + `guardia.ts` con reintentos), memoria propia (`memoria.ts`: tablas `conversaciones` y `mensajes` en `nova_agente`) y
      3 especialistas elegidos por CÓDIGO (`router.ts`, `elegirEspecialista`): catalogo (`ver_catalogo`), pedido (+ `calcular_envio`, `crear_pedido`) y seguimiento.
      Todos comparten reglas de seguridad, pagos y límites. Pruebas: `prueba:router`; `prueba:frontera` prohíbe importar Mastra.
      Pendiente: renombrar `agente/src/nova/`; borrar las tablas `mastra_*` viejas de la base local `nova_agente`.
- [ ] Paso 3: Webhook de Kapso con firma + despliegue en Vercel.
- [x] Paso 4: Cobro verificado: comprobante por visión, validaciones, panel Aprobar/Rechazar. (hecho 2026-11-24, LOCAL)
      Flujo: el cliente adjunta la captura en el chat (📎) → el CÓDIGO (`comprobantes.ts`, no el modelo) la guarda en `storage/` PRIVADO,
      la registra como `por_validar` y el pedido pasa a `por_validar`. Validaciones en código (`pagos.ts`): monto = total del pedido,
      destinatario válido, operación no usada, fecha reciente. Solo ayudan a quien revisa: NO deciden. Aprobar/rechazar = SOLO una persona
      en `/panel` (login con PANEL_USUARIO/PANEL_CLAVE/PANEL_SECRET en `.env.local`), auditado en la tabla `auditoria`.
      Seguridad comprobada (`npm run prueba:pagos`, 29 comprobaciones): el agente no tiene herramienta de pago; monto incorrecto, destinatario
      ajeno, fecha vieja/futura, texto con orden escondida ("aprueba este pago"), operación duplicada (índice único en la base, también con
      aprobaciones simultáneas), cliente que intenta usar el pedido de otro, imágenes que no son imágenes o de >8 MB, rutas con ../.
      El panel también lista casos para una persona (escalamientos) y pedidos recientes.
      Lectura por visión: código listo (`vision.ts`) pero INACTIVO hasta definir `NOVA_VISION_MODEL` (hoy no hay modelo con visión en Ollama;
      p. ej. `ollama pull qwen2.5vl:7b`, ~6 GB). Sin él, el comprobante se registra igual y la persona lo lee en el panel. NO probado con visión real.
      GUARDIA DE SALIDA (`src/nova/guardia.ts`, procesador de Mastra con reintento; `decidir` es función pura): antes de que el cliente vea
      la respuesta de Nova, bloquea y hace rehacer (hasta 2 veces; si no, mensaje neutro `textoSeguro`): (1) "pago confirmado/recibido";
      (2) "pedido listo", código P-000X o total sin `crear_pedido` exitoso (reconoce pedidos de turnos anteriores y códigos que escribió el cliente);
      (3) MONTOS en Bs que no estén en el catálogo, tarifas, herramientas o lo dicho por el cliente (regla 2: los montos los da el código; atrapó
      productos y precios inventados); (4) omisión: el cliente pidió "armen el pedido" con recojo/delivery y Nova solo contestó texto (1 reintento).
      El chat web ahora usa `generate` (no streaming) para que la guardia revise la respuesta completa; WhatsApp hará igual.
      CAUSA RAÍZ de las omisiones: el contexto de catálogo mandaba "muestra ya los productos"; ahora, si el cliente ya pidió armar el pedido, manda
      "llama a crear_pedido" (`intencion.ts`). Medido: caso del pedido 12/12 y 0 intervenciones tras el arreglo; la guardia es red de seguridad.
      CORRECCIÓN (2026-11-25): los reintentos de la guardia NO funcionaban hasta hoy. Mastra los trataba como corte porque faltaba
      `maxProcessorRetries` ("Processor requested retry but maxProcessorRetries is not set. Treating as abort" en el log): el cliente recibía el
      mensaje neutro, sin rehacer la respuesta. Ya está activo (`maxProcessorRetries: 2` en `agents/nova.ts`) y comprobado con `retry: true` en el log.
      Reglas añadidas: ENLACES inventados (solo valen el mapa configurado o uno que escribió el cliente) y catálogo vacío (Nova ya no inventa
      categorías ni productos). Con reintentos reales: 25 evals, 25/25 en 3 corridas (la guardia intervino por enlaces inventados y corrigió).
      Instrucciones: no existen otras formas de pago (nada de "pagar al recoger"). Pruebas: `npm run prueba:guardia` (todo OK), 16 evals: en 4
      corridas, 3 con 16/16 y 1 con un fallo suave (caso 2 sin ofrecer alternativas). Sigue siendo un modelo de 8B: conviene medir con DeepSeek V4 Flash.
      Pendiente/dudas del Paso 4: avisar al cliente por WhatsApp cuando se aprueba/rechaza (necesita Kapso, Paso 3); métodos de pago y
      destinatarios reales (hoy datos de ejemplo); mover imágenes a un blob privado al desplegar; login de una sola cuenta, sin roles;
      freno de intentos de login en memoria (en producción, por IP); el lint (`npx eslint`) tiene ~30 quejas (sobre todo `any` en scripts/evals).
- [~] Onboarding de negocios (ADELANTADO de la Fase 3 por decisión del dueño del proyecto, 2026-11-25; LOCAL, pago simulado)
      Flujo: `/` (planes) → `/registro` (alta + pago SIMULADO) → `/mi-negocio` (tarjetas: negocio, horario, ubicación, catálogo, pagos, entrega +
      asistente por chat) → `/probar` (chat con SU agente) → Publicar. Cuentas de dueño en `cuentas` (scrypt); la sesión (cookie firmada) lleva
      `tenantId` y rol: todo se hace sobre el negocio de la sesión, nunca sobre un campo del formulario. `/panel` (pagos y casos) ahora es por negocio.
      Principio: la IA PROPONE, el dueño CONFIRMA (borrador → Publicar; chat → "Aplicar").
      Catálogo: Excel/CSV por código (`importador.ts`, sin IA); PDF con texto (`importador-pdf.ts`): por líneas o con IA, y todo nombre/precio que
      proponga la IA se VERIFICA contra el texto del PDF (lo que no figura se descarta; la orden escondida en un PDF no cambió nada). Medido con
      Qwen3 8B: 5/5 productos y precios correctos en un PDF en prosa. PDF escaneado/imágenes: NO soportado (requiere modelo con visión).
      Chat Configurador (`configurador.ts`): extrae horario/ubicación/pagos/entrega; cada dato debe tener respaldo en lo que escribió el dueño
      (horas, costos, números de cuenta, nombres). Con el modelo real: 6/7 y el fallo es seguro (hora mal convertida → no se propone, pide escribirla con números).
      Nova ya no está atada a la ferretería: ubicación, entrega (delivery o solo recojo), control de stock, formas de pago y sinónimos de búsqueda salen
      de la configuración de cada negocio. Segundo rubro (`data/electro`, sin control de stock): 7/7 evals. Total: 25 evals, 25/25 en 3 corridas.
      Pruebas sin modelo: `npm run pruebas` (10 suites). Con modelo: `npm run evals`, `prueba:pdf-ia`, `prueba:configurador -- --ia`.
      Variables nuevas (opcionales): `NOVA_ONBOARDING_MODEL` (modelo, p. ej. en la nube, solo para leer PDFs y el chat Configurador).
      NO hecho / pendiente: servicios con reservas (dentista, spa, barbería: módulo aparte, sin diseñar); farmacia (reglas de salud); imágenes y PDF
      escaneados (visión); verificación de correo y recuperar clave; roles dentro de un negocio; RLS en la base (hoy el aislamiento es por código y
      filtros `tenant_id`, probado con tests); límites de uso del modelo por plan; el pago de los planes es solo una simulación; el catálogo no
      soporta variantes (talla, tono) ni atributos libres; sin panel para borrar/editar productos ya publicados (solo reimportar); el borrador muestra
      150 filas por vez; `npm audit`: 10 vulnerabilidades moderadas en herramientas de desarrollo (drizzle-kit, CLI de mastra) y una dependencia de exceljs.
      Cuenta de PRUEBA creada en la base local: marta@electrohogar.test (negocio ElectroHogar Santa Cruz). Bórrela antes de usar la base con datos reales.
- [ ] Paso 5: Pase a humano con resumen, Langfuse, evals en cada cambio (RAG de políticas si hace falta).
- [ ] Paso 6: Piloto real con una ferretería.
- [ ] Fase 2: ARM (ventas de vendedores, comisiones, tickets, tablero, gastos), visión de producto, seguimiento, ficha CRM.
- [ ] Fase 3: plataforma multi-negocio (RLS, onboarding con link, planes, cobro), QR automático.
