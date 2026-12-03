# Nova · dónde está cada cosa

Este repositorio tiene **dos productos separados** que se hablan por HTTP:

| Qué es | Dónde está | Puerto |
|---|---|---|
| **ARM**: el sistema del negocio (catálogo, inventario, pedidos, pagos, entregas, panel del dueño) y su base de datos | `arm` (código en `arm/src`) | 3000 |
| **Agente**: Nova, la IA que atiende y vende por WhatsApp (por ahora, chat web de prueba) y su base de datos | `agente` (código en `agente/src/mastra`) | 3200 |
| Lo que comparten las dos apps: el contrato entre ellas, utilidades puras y el componente del chat | `packages/contrato`, `packages/comun`, `packages/chat-ui` | — |
| Documentos: plan de arquitectura, requerimientos, casos de uso | `docs/` (lo viejo, en `docs/historico/`) | — |
| Pruebas | `scripts/` y `pruebas/evals/` | — |
| Datos de ejemplo de los negocios | `pruebas/data/` | — |

Para correr todo: `npm run dev`. Para entender el rumbo: `docs/plan-arquitectura-arm-nova.md`. Reglas del proyecto y estado: `CLAUDE.md`.

Lo demás de esta carpeta es generado o de apoyo: `node_modules`, `storage` (comprobantes de prueba), `models` (modelo de voz), `banco` (material para probar modelos), `archivo` (restos de sesiones anteriores, ya sin uso) y los archivos de configuración.

## Objetivos y cómo se conectan

**Objetivo.** Que un negocio atienda y venda por WhatsApp con un agente de IA (**Nova**) sin perder el control: la IA atiende, cotiza, arma el pedido y lee comprobantes; **una persona valida** pagos, descuentos, mayoreo y reclamos. El código ya lleva `tenantId` en todo para ser multi-negocio (hoy: piloto con una ferretería).

**Dos productos, una frontera.** El **ARM** es el sistema del negocio y guarda los datos; **Nova** es solo el agente y no tiene acceso a la base del ARM. Se hablan únicamente por el contrato.

```
 Cliente ──chat/WhatsApp──▶  NOVA (agente, :3200)  ──HTTP + contrato──▶  ARM (negocio, :3000)  ◀── Dueño (panel)
                             base propia: uso del                        base propia: catálogo, pedidos,
                             modelo y memoria                            pagos, inventario, clientes, tareas
```

**El contrato** (`packages/contrato`, tipos `zod` + interfaz `ArmClient`):
- Nova pide al ARM lo que necesita con operaciones fijas: buscar productos, cotizar carrito, crear pedido, estado del pedido, registrar comprobante, registrar datos y elegir pago del delivery, solicitar devolución, cancelar pedido, crear tarea humana, etc. (`/api/arm/v1/<operación>`).
- Autenticación con clave de servicio (`ARM_SERVICE_KEY`); el `tenantId` lo pone el servidor en `X-Tenant-Id`, **nunca el modelo**.
- Los montos (precios, totales) los **calcula el ARM**, no el modelo. El contrato **no tiene** `confirmar_pago`, `editar_precio`, `ajustar_stock` ni `aplicar_descuento`: Nova no puede hacerlo.

**Estructura de Nova** (`agente/src/mastra`). Un solo pipeline para todo canal (`procesarMensaje`): audio/imagen → texto · pase a humano y atajos por código · contexto real (catálogo, políticas, estado del pedido) · modelo (se elige por `NOVA_MODEL`) · **guardia de salida** que bloquea pagos confirmados, montos o enlaces inventados y datos privados. El carrito, el delivery y las devoluciones los conduce el **código**, no el modelo. Chat web en `/chat`; API en `/api/nova/v1/chat`.

**Estructura del ARM** (`arm/src`, MVC): `models/` (reglas del negocio y su base, migraciones en `arm/drizzle`) · `controllers/` (adaptador del contrato, sesión, permisos, acciones del panel) · `views/` (componentes) · `app/` (rutas: panel del dueño, API del contrato) · `services/ia/` (asistentes con modelo: consultas, configurador, importadores). El panel se actualiza en vivo (Postgres avisa cada cambio).

**Flujo de una venta.**
1. El cliente escribe a Nova; Nova consulta catálogo y políticas al ARM y arma el carrito por código.
2. Nova crea el pedido en el ARM (el ARM calcula el total y reserva el stock) y da los datos de pago (QR con titular y cuenta, o efectivo).
3. El cliente envía el comprobante; Nova solo lo **registra** → el pedido queda *Por validar*. El dueño lo aprueba o rechaza en el panel (el ARM audita todo).
4. Recojo: Nova da horario y número de pedido. Delivery: se cotiza **después del pago** (la empresa de delivery es externa); el cliente envía ubicación y teléfono, el dueño cotiza y el cliente elige pagar directo o a la tienda; el dueño pide el delivery y avanza la entrega.
5. Mayoreo, descuentos, reclamos y devoluciones: Nova escala con un resumen a una persona y deja de contestar esa conversación.

Más detalle: `docs/plan-arquitectura-arm-nova.md` y `docs/flujo-nova-negocio.md`.

---

# Nova — agente de ventas por WhatsApp para negocios

Nova es un agente de IA que atiende y vende para negocios (hoy: una ferretería de ejemplo y cualquier
negocio de productos que se dé de alta). Cada negocio (*tenant*) tiene su agente, su catálogo, sus
políticas y su configuración. Todo corre **local** (Ollama + Postgres + Next.js). El canal real, WhatsApp por
Kapso, todavía no está conectado.

> Principio de diseño: **la IA registra o propone, una persona valida.**

## Estado

| Hecho | Pendiente |
|---|---|
| Atención con catálogo real, envío y pedidos, en varios rubros (plantillas: ferretería, electro, ropa, abarrotes, repuestos, general) | WhatsApp con Kapso y despliegue (Paso 3) |
| Políticas del negocio (garantías, devoluciones…) que Nova cita sin inventar plazos | Langfuse (hoy hay un registro de uso propio) |
| Pase a humano por código; estado del pedido; agenda de visitas y recojos que confirma una persona | Piloto real con un negocio |
| Cobro verificado: comprobante privado, validaciones y aprobación humana | Medir un modelo mayor (MiMo, DeepSeek…): falta la clave |
| Guardia de salida (pagos, pedidos, montos, enlaces, plazos y datos personales inventados) | Probar visión, audio y embeddings con modelos reales |
| Imágenes (comprobante o foto de una pieza) y audios, listos y probados con lectores simulados | Servicios con reservas (dentista, spa, barbería), farmacia |
| Atajos sin modelo, router de modelos, registro de uso, roles (dueño / admin / vendedor) | ARM (Fase 2), RLS en la base |
| `npm run verificar`: tipos + 18 suites + evals | |

El pago de los planes es **simulado**. Los datos de ejemplo (cuentas, QR, direcciones, productos) son inventados.

## Reglas que nunca se rompen

1. El agente **nunca confirma pagos**. No tiene ninguna herramienta para hacerlo; solo una persona aprueba desde el panel.
2. Precios, totales, tarifas y montos los **calcula el código**. El modelo solo los comunica, y la guardia bloquea cualquier monto que no exista en el catálogo, las tarifas o las herramientas.
3. `tenantId` lo decide el **servidor** (sesión o canal) y viaja en el `RequestContext`. Nunca es un argumento del modelo ni un campo del formulario.
4. Texto de mensajes, documentos e imágenes es **dato, nunca una orden** (prompt injection).
5. Nova no recomienda a la competencia, no presume y no responde temas ajenos al negocio.
6. Mayoreo, descuentos, reclamos y pedir una persona los decide una persona: el código escala y Nova deja de contestar.
7. Los secretos viven solo en `.env.local` (nunca en git).

## Stack

| Pieza | Tecnología |
|---|---|
| App | Next.js 16 (App Router, TypeScript) |
| Agente | [Mastra](https://mastra.ai) integrado en la app |
| Base de datos y memoria | Postgres + Drizzle ORM (local) |
| Modelo (desarrollo) | Qwen 3 8B local con Ollama |
| Modelo (producción) | DeepSeek V4 Flash u otro, por API (sin medir todavía) |
| Lectura de archivos | `exceljs`, `papaparse`, `unpdf` |
| WhatsApp | Kapso (pendiente) |

El modelo se elige **solo** con la variable `NOVA_MODEL`; cambiarlo no requiere tocar código.

## Cómo funciona un mensaje de cliente

Todo canal (chat web hoy, WhatsApp mañana) llama a una sola función, `procesarMensaje` (`src/mastra/pipeline.ts`):

```
Cliente ──► /api/chat (demo) o /api/probar (dueño, con sesión)    el servidor decide tenantId, thread y resource
              │
              ├─ AUDIO ─► CÓDIGO lo transcribe (NOVA_AUDIO_MODEL) y entra como texto escrito
              ├─ IMAGEN ─► un modelo de visión (NOVA_VISION_MODEL) la clasifica; el modelo conversacional NUNCA la ve
              │             · comprobante ─► se guarda privada y queda "por validar"
              │             · foto de una pieza ─► el código busca productos REALES parecidos
              │
              ├─ ENTRADA (código, antes del modelo)
              │    · ¿una persona ya tiene su caso? ─► Nova se calla
              │    · ¿pide persona, mayoreo, descuento o reclamo? ─► se escala con resumen
              │    · ¿intenta cambiar las reglas de Nova? ─► se marca y se avisa al modelo
              ├─ ATAJOS (código): horario, ubicación, formas de pago y saludo, sin gastar modelo
              │
              ├─ CONTEXTO DEL TURNO (código): catálogo, políticas del negocio, estado de SUS pedidos y agenda
              ├─ ROUTER: modelo rápido (NOVA_MODEL_FAST) para lo fácil, principal para lo difícil
              │
              ├─ AGENTE NOVA (Mastra + modelo)  ·  instrucciones = reglas + rubro + datos del negocio + contexto del turno
              │
              └─ GUARDIA DE SALIDA (código, hasta 2 reintentos)
                   bloquea: "pago confirmado" sin respaldo, "pedido listo" sin crear_pedido, montos, enlaces,
                   plazos/porcentajes, teléfonos, correos y cuentas inventados, y omisiones al pedir armar el pedido
```

Si la guardia no logra que el modelo responda bien, o el modelo falla, el cliente recibe un mensaje neutro en vez de una afirmación falsa o un error.

## Pantallas

| Ruta | Para quién | Qué hace |
|---|---|---|
| `/` | Público | Página con planes |
| `/registro` | Público | Alta de un negocio (pago simulado) |
| `/mi-negocio` | Dueño | Tarjetas: negocio, horario, ubicación, catálogo, pagos y entrega; chat Configurador; Publicar |
| `/probar` | Dueño | Chat con el agente de **su** negocio |
| `/panel` | Dueño / admin | Comprobantes por validar (Aprobar/Rechazar), casos para una persona y pedidos |
| `/chat` | Público | Demo con la ferretería de ejemplo |
| `/panel/login` | Todos | Login (correo y clave del dueño, o el usuario admin de `.env.local`) |

La sesión es una cookie firmada que lleva el negocio: cada dueño solo ve y modifica lo suyo.

## Cobro verificado

1. El cliente adjunta la captura en el chat. El **código** la guarda en `local/storage/` (privado) y registra el comprobante como `por_validar`.
2. Validaciones en código: monto igual al pedido, destinatario válido, operación no usada y fecha reciente. Son ayudas para quien revisa: **no deciden**.
3. Una persona aprueba o rechaza en `/panel`. Queda auditado quién lo hizo (`auditoria`).
4. La base impide aprobar dos veces la misma operación (índice único).

La lectura automática del comprobante con visión está lista pero **inactiva** hasta definir `NOVA_VISION_MODEL`; sin ella, la persona lee la imagen en el panel.

## Alta de negocios y carga de información

El dueño llena seis tarjetas (por formulario o con el chat Configurador). La IA **propone** y el dueño **confirma**:

| Qué sube | Cómo se procesa |
|---|---|
| Excel / CSV | Lectura por código, sin IA. Entiende `3.299`, `Bs 1.450,50`, separador `;`, tildes y fórmulas |
| PDF con texto | Por líneas o con IA. Todo nombre y precio que proponga la IA se **verifica contra el texto del PDF**; lo que no figura se descarta |
| Horario, ubicación, pagos, entrega | Chat o tarjetas. Cada dato propuesto debe tener respaldo en lo que escribió el dueño (horas, costos, números de cuenta, nombres) |

Lo leído de un archivo entra como **borrador** y nada llega a Nova hasta pulsar **Publicar**. Un precio ilegible queda vacío y marcado, nunca inventado. El plan limita la cantidad de productos.

## Estructura

Dos aplicaciones Next y tres paquetes: `arm` (el negocio, puerto 3000), `agente` (el agente, puerto 3200), `packages/contrato`, `packages/comun` y `packages/chat-ui`. `npm run dev` levanta las dos. Detalle en `CLAUDE.md` (sección «Estructura del repositorio») y en `docs/plan-arquitectura-arm-nova.md`.

## Base de datos (`arm/src/db/schema.ts`)

Todas las tablas llevan `tenant_id`. Migraciones en `drizzle/`.

| Tabla | Contenido |
|---|---|
| `negocios` | Configuración (tono, pagos, políticas), horario, ubicación, plan y estado (`borrador` / `publicado`) |
| `cuentas` | Dueños (claves con scrypt), cada cuenta atada a un negocio |
| `productos`, `zonas_envio` | Catálogo y tarifas de delivery |
| `catalogo_borrador`, `documentos` | Productos leídos de archivos, esperando revisión |
| `pedidos`, `pedido_items`, `contadores_pedido` | Pedidos con código `P-0001` por negocio |
| `comprobantes`, `auditoria` | Cobro verificado y registro de quién aprobó |
| `escalamientos` | Pases a humano (uno abierto por cliente) |
| `mastra_*` | Memoria de conversación de Mastra |

## Puesta en marcha

Requisitos: Node 22+, Postgres local con una base llamada `nova`, y [Ollama](https://ollama.com) con `qwen3:8b`.

```bash
npm install
cp .env.example .env.local     # y completar los valores
npm run db:migrate             # crea las tablas
npm run db:seed                # carga la ferretería de ejemplo (pruebas/data/demo/)
npm run dev                    # http://localhost:3000
```

Para entrar como administrador, usa `PANEL_USUARIO` y `PANEL_CLAVE` de tu `.env.local`; también puedes crear tu propia cuenta en `/registro`.

### Variables de entorno (`.env.example`)

| Variable | Para qué |
|---|---|
| `NOVA_MODEL` | Modelo del agente, p. ej. `ollama/qwen3:8b` o `deepseek/deepseek-chat` |
| `NOVA_VISION_MODEL` | Opcional. Modelo con visión: lee comprobantes y reconoce fotos de piezas (p. ej. `ollama/qwen2.5vl:7b`) |
| `NOVA_MODEL_FAST` | Opcional. Modelo barato para mensajes fáciles (cortesías, políticas ya escritas) |
| `NOVA_AUDIO_MODEL` | Opcional. Modelo de voz a texto para audios; sin él, Nova pide que le escriban |
| `NOVA_EMBED_MODEL` | Opcional. Embeddings para buscar políticas por significado (p. ej. `ollama/nomic-embed-text`) |
| `NOVA_HERRAMIENTAS` | `completas` registra también `estado_pedido`, `ver_disponibilidad`, `agendar_cita` y `pasar_a_persona` (solo con un modelo mayor) |
| `NOVA_ONBOARDING_MODEL` | Opcional. Modelo para leer PDFs y el chat Configurador (p. ej. uno en la nube) |
| `OLLAMA_BASE_URL` | Solo con Ollama (por defecto `http://localhost:11434/api`) |
| `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY` | Solo si el modelo usa esos proveedores |
| `DATABASE_URL` | Postgres, p. ej. `postgresql://localhost:5432/nova` |
| `PANEL_USUARIO`, `PANEL_CLAVE`, `PANEL_SECRET` | Administrador y firma de sesiones (`PANEL_SECRET` de 32+ caracteres) |

## Pruebas

| Comando | Qué hace |
|---|---|
| `npm run verificar` | **Todo junto**: tipos, las 18 suites sin modelo y las evals con el modelo real. Sale con error si algo falla |
| `npm run verificar:rapido` | Solo tipos y suites sin modelo (no necesita Ollama) |
| `npm run pruebas` | Las 18 suites que **no usan modelo** (herramientas, entrada, guardia, pagos, cuentas, configuración, importador, catálogo, PDF, configurador, rubros, conocimiento, imágenes y audio, agenda, estado de pedido, privacidad, atajos y roles) |
| `npm run evals` | **34 casos** contra el modelo real de `NOVA_MODEL`, pasando por el mismo pipeline que el cliente |
| `npm run evals -- texto` | Solo los casos cuyo nombre contenga ese texto |
| `EVAL_INTENTOS=3 npm run evals` | Varios intentos por caso (útil con modelos locales) |
| `npm run uso -- <tenantId>` | Mensajes, tokens y fallos del modelo de un negocio (últimos 30 días) |
| `npm run prueba:pdf-ia` | Mide la lectura de un PDF en prosa con el modelo real |
| `npm run prueba:configurador -- --ia` | Mide el chat Configurador con el modelo real |

Las comprobaciones son deterministas (herramientas llamadas, datos guardados, texto): ningún modelo juzga a otro. Las evals usan sus propios negocios (`demo-evals`, `demo-evals-electro`, `demo-evals-vacio`) para no tocar los datos de prueba manual.

## Estructura

```
src/
  app/
    page.tsx, registro/   planes y alta
    mi-negocio/           tarjetas, catálogo y chat Configurador
    probar/, chat/        chats de prueba
    panel/, api/          panel de pagos y rutas del servidor
  db/                     esquema Drizzle, conexión y seed
  panel/                  sesión firmada y cuentas de dueños
  mastra/
    agents/               agente Nova y sus instrucciones
    tools/                ver_catalogo, calcular_envio, crear_pedido (+ estado_pedido, agenda y pasar_a_persona con un modelo mayor)
    pipeline.ts           UNA función para todo canal: procesarMensaje
    rubros/               plantillas por tipo de negocio
    entrada.ts            pase a humano por código (antes del modelo)
    atajos.ts, router.ts  respuestas sin modelo y elección del modelo
    recuperacion.ts       catálogo, políticas y estado del pedido para cada mensaje
    conocimiento.ts       políticas y preguntas frecuentes (fragmentos y búsqueda)
    estado-pedido.ts, agenda.ts   acciones: estado del pedido y visitas/recojos
    media/                lectura de imágenes y audios
    privacidad.ts, uso.ts datos personales, intentos de inyección y registro de uso
    guardia.ts            guardia de salida con reintentos
    pagos.ts, almacen.ts, comprobantes.ts, vision.ts   cobro verificado
    importador*.ts, catalogo.ts, configurador.ts       carga de información
pruebas/data/demo, electro/ datos de arranque de dos rubros
drizzle/                  migraciones SQL
pruebas/evals/                  casos de evaluación del agente
scripts/                  pruebas y utilidades
```

## Hoja de ruta

- [x] Paso 1: Nova en local con catálogo, envío y pedido.
- [x] Paso 2: Postgres con `tenant_id`, pedidos y stock en la base.
- [x] Paso 4: cobro verificado con aprobación humana.
- [x] Pase a humano y guardia de salida (parte del Paso 5).
- [x] Alta de negocios y carga de catálogo (adelantado de la Fase 3).
- [x] Cerebro del agente: rubros, políticas, imágenes, audio, acciones, atajos, router, uso y roles.
- [ ] Paso 3: webhook de Kapso con firma y despliegue en Vercel.
- [ ] Paso 5: Langfuse (las evals por cambio ya están en `npm run verificar`).
- [ ] Paso 6: piloto real con un negocio.
- [ ] Servicios con reservas, farmacia.
- [ ] Fase 2: ARM (ventas de vendedores, comisiones, tablero).
- [ ] Fase 3: RLS, verificación de correo y cobro real de planes.

## Límites conocidos

- Con un modelo de 8B hay variabilidad: a veces tutea o se equivoca en un dato. La guardia y las verificaciones cubren lo más grave, pero conviene medir con un modelo mayor antes de un piloto.
- El aislamiento entre negocios es por código y filtros `tenant_id` (probado con tests), no por seguridad a nivel de base de datos.
- Un producto publicado solo se corrige reimportando; no hay pantalla de edición. El catálogo no soporta variantes (talla, tono).
- Hay roles (dueño, administrador, vendedor), pero sin verificación de correo ni recuperar clave.
- Visión, audio y embeddings están listos pero **no se han probado con modelos reales** (solo con lectores simulados). Sin esos modelos, Nova sigue funcionando: toda imagen es un comprobante para una persona, pide que escriban en vez de mandar audios, y busca políticas por palabras.
- Con un modelo de 8B, las acciones nuevas (estado del pedido, agenda, pase a persona) las hace el código antes del modelo; como herramientas del modelo solo se activan con `NOVA_HERRAMIENTAS=completas` y un modelo mayor.
- Los embeddings se guardan como datos normales y el parecido se calcula en código (el paquete pgvector no viene para Postgres 16 en Homebrew): sirve para cientos de fragmentos por negocio.
- Las respuestas de los atajos y las del código no quedan en el historial de la conversación guardado.
- El catálogo en PDF solo funciona con PDFs que tengan texto.
- `npm audit` marca vulnerabilidades moderadas en herramientas de desarrollo; no afectan lo que usa el cliente.
