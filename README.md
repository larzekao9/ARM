# Nova — agente de ventas por WhatsApp para negocios

Nova es un agente de IA que atiende y vende para negocios (hoy: una ferretería de ejemplo y cualquier
negocio de productos que se dé de alta). Cada negocio (*tenant*) tiene su agente, su catálogo, sus
políticas y su configuración. Todo corre **local** (Ollama + Postgres + Next.js). El canal real, WhatsApp por
Kapso, todavía no está conectado.

> Principio de diseño: **la IA registra o propone, una persona valida.**

## Estado

| Hecho | Pendiente |
|---|---|
| Atención con catálogo real, envío y pedidos | WhatsApp con Kapso y despliegue (Paso 3) |
| Pase a humano por código | Langfuse y evals automáticas por cambio |
| Cobro verificado: comprobante privado, validaciones y aprobación humana | Piloto real con un negocio |
| Guardia de salida (pagos, pedidos, montos y enlaces inventados) | Lectura de imágenes y PDF escaneados (necesita un modelo con visión) |
| Alta de negocios: planes, cuentas, catálogo por Excel/CSV/PDF y chat Configurador | Servicios con reservas (dentista, spa, barbería) |
| Funciona en más de un rubro (ferretería y electrodomésticos probados) | Farmacia (reglas de salud), ARM (Fase 2), RLS en la base |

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

```
Cliente ──► /api/chat (demo) o /api/probar (dueño, con sesión)
              │   el servidor decide tenantId, thread y resource
              │
              ├─ ¿Adjuntó una imagen? ─► CÓDIGO: la guarda en storage/ privado y registra
              │                          el comprobante "por validar" (el modelo nunca la ve)
              │
              ├─ CAPA DE ENTRADA (código, antes del modelo)
              │    · ¿una persona ya tiene su caso? ──► Nova se calla
              │    · ¿pide persona, mayoreo, descuento o reclamo? ──► se escala con resumen
              │
              ├─ RECUPERACIÓN DE CATÁLOGO (código): busca lo que nombró el cliente y se lo
              │    entrega a Nova en ese turno (así responde con datos reales)
              │
              ├─ AGENTE NOVA (Mastra + modelo)  ·  instrucciones armadas desde la config del negocio
              │     herramientas: ver_catalogo · calcular_envio · crear_pedido
              │
              └─ GUARDIA DE SALIDA (código, hasta 2 reintentos)
                   bloquea: "pago confirmado", "pedido listo" sin crear_pedido,
                   montos inventados, enlaces inventados, y omisiones al pedir armar el pedido
```

Si la guardia no logra que el modelo responda bien, el cliente recibe un mensaje neutro en vez de una afirmación falsa.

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

1. El cliente adjunta la captura en el chat. El **código** la guarda en `storage/` (privado) y registra el comprobante como `por_validar`.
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

## Base de datos (`src/db/schema.ts`)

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
npm run db:seed                # carga la ferretería de ejemplo (data/demo/)
npm run dev                    # http://localhost:3000
```

Para entrar como administrador, usa `PANEL_USUARIO` y `PANEL_CLAVE` de tu `.env.local`; también puedes crear tu propia cuenta en `/registro`.

### Variables de entorno (`.env.example`)

| Variable | Para qué |
|---|---|
| `NOVA_MODEL` | Modelo del agente, p. ej. `ollama/qwen3:8b` o `deepseek/deepseek-chat` |
| `NOVA_VISION_MODEL` | Opcional. Modelo con visión para leer comprobantes (p. ej. `ollama/qwen2.5vl:7b`) |
| `NOVA_ONBOARDING_MODEL` | Opcional. Modelo para leer PDFs y el chat Configurador (p. ej. uno en la nube) |
| `OLLAMA_BASE_URL` | Solo con Ollama (por defecto `http://localhost:11434/api`) |
| `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY` | Solo si el modelo usa esos proveedores |
| `DATABASE_URL` | Postgres, p. ej. `postgresql://localhost:5432/nova` |
| `PANEL_USUARIO`, `PANEL_CLAVE`, `PANEL_SECRET` | Administrador y firma de sesiones (`PANEL_SECRET` de 32+ caracteres) |

## Pruebas

| Comando | Qué hace |
|---|---|
| `npm run pruebas` | Las 10 suites que **no usan modelo** (herramientas, entrada, guardia, pagos, cuentas, configuración, importador, catálogo, PDF y configurador) |
| `npm run evals` | **25 casos** contra el modelo real de `NOVA_MODEL`, en dos rubros (ferretería y electrodomésticos) |
| `npm run evals -- texto` | Solo los casos cuyo nombre contenga ese texto |
| `EVAL_INTENTOS=3 npm run evals` | Varios intentos por caso (útil con modelos locales) |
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
    tools/                ver_catalogo, calcular_envio, crear_pedido
    entrada.ts            pase a humano por código (antes del modelo)
    recuperacion.ts       catálogo relevante para cada mensaje
    guardia.ts            guardia de salida con reintentos
    pagos.ts, almacen.ts, comprobantes.ts, vision.ts   cobro verificado
    importador*.ts, catalogo.ts, configurador.ts       carga de información
data/demo/, data/electro/ datos de arranque de dos rubros
drizzle/                  migraciones SQL
evals/                    casos de evaluación del agente
scripts/                  pruebas y utilidades
```

## Hoja de ruta

- [x] Paso 1: Nova en local con catálogo, envío y pedido.
- [x] Paso 2: Postgres con `tenant_id`, pedidos y stock en la base.
- [x] Paso 4: cobro verificado con aprobación humana.
- [x] Pase a humano y guardia de salida (parte del Paso 5).
- [x] Alta de negocios y carga de catálogo (adelantado de la Fase 3).
- [ ] Paso 3: webhook de Kapso con firma y despliegue en Vercel.
- [ ] Paso 5: Langfuse y evals automáticas en cada cambio.
- [ ] Paso 6: piloto real con un negocio.
- [ ] Servicios con reservas, farmacia, lectura de imágenes.
- [ ] Fase 2: ARM (ventas de vendedores, comisiones, tablero).
- [ ] Fase 3: RLS, verificación de correo y cobro real de planes.

## Límites conocidos

- Con un modelo de 8B hay variabilidad: a veces tutea o se equivoca en un dato. La guardia y las verificaciones cubren lo más grave, pero conviene medir con un modelo mayor antes de un piloto.
- El aislamiento entre negocios es por código y filtros `tenant_id` (probado con tests), no por seguridad a nivel de base de datos.
- Un producto publicado solo se corrige reimportando; no hay pantalla de edición. El catálogo no soporta variantes (talla, tono).
- Login de una cuenta por negocio, sin roles, sin verificación de correo ni recuperar clave.
- El catálogo en PDF solo funciona con PDFs que tengan texto.
- `npm audit` marca vulnerabilidades moderadas en herramientas de desarrollo; no afectan lo que usa el cliente.
