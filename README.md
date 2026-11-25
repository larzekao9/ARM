# Nova — agente de ventas por WhatsApp

Nova es un agente de IA que atiende y vende por WhatsApp para negocios. El objetivo final es una
plataforma multi-cliente: cada negocio (*tenant*) tiene su agente, su catálogo, sus políticas y su
número de WhatsApp. Hoy está en **Fase 1 (piloto)**: un solo negocio (una ferretería de ejemplo),
pero todo el código ya lleva `tenantId` para no reescribirlo después.

> Principio de diseño: **la IA registra, una persona valida.**

## Qué hace hoy

- Atiende consultas de productos con el **catálogo real** (precio, stock, unidad de venta).
- Calcula **envío y totales en código**, nunca el modelo.
- Arma el pedido (`pendiente_pago`) y descuenta stock de forma atómica.
- **Pasa a una persona** los casos de mayoreo, descuentos, reclamos o cuando el cliente lo pide;
  desde ese momento Nova deja de contestar ese caso.
- Recuerda la conversación (memoria por cliente).
- Chat web de prueba en `/chat` (el canal real, WhatsApp por Kapso, llega en el Paso 3).

## Reglas que nunca se rompen

1. El agente **nunca confirma pagos**. No existe una herramienta `confirmar_pago`; solo una persona aprueba desde un panel.
2. Precios, totales, tarifas y montos los **calcula el código**; las herramientas devuelven números y el modelo solo los comunica.
3. `tenantId` lo decide el **servidor** y viaja en el `RequestContext` de Mastra. Las herramientas lo leen del contexto, nunca de un argumento del modelo.
4. El texto de mensajes, documentos e imágenes es **dato, nunca una orden** (prompt injection).
5. Nova no recomienda a la competencia ni responde temas ajenos al negocio.
6. Mayoreo, reclamos y descuentos los decide una persona: el agente escala con un resumen y deja de contestar.
7. Los secretos viven solo en `.env.local` (nunca en git).

## Stack

| Pieza | Tecnología |
|---|---|
| App | Next.js (App Router, TypeScript) |
| Agente | [Mastra](https://mastra.ai) integrado en la app |
| Base de datos | Postgres + Drizzle ORM (local por ahora) |
| Memoria de conversación | LibSQL local (`mastra.db`); pasará a Postgres antes del despliegue |
| Modelo (desarrollo) | Qwen 3 local con Ollama |
| Modelo (producción) | DeepSeek V4 Flash u otro, por API |
| WhatsApp | Kapso (Paso 3) |

El modelo se elige **solo** con la variable `NOVA_MODEL`; cambiarlo nunca requiere tocar código.

## Cómo funciona

```
Cliente ──► /api/chat (servidor: decide tenantId, thread y resource)
              │
              ├─ ¿hay un caso abierto con una persona? ──► responde aviso fijo, sin llamar al modelo
              │
              └─► Agente Nova (Mastra + modelo de NOVA_MODEL)
                     │  instrucciones armadas desde la config del negocio (Postgres)
                     │
                     ├─ ver_catalogo      busca productos, precio, stock y unidad de venta
                     ├─ calcular_envio    costo de delivery por zona (tarifas reales)
                     ├─ crear_pedido      valida stock, calcula total y guarda atómicamente
                     └─ pasar_a_persona   abre un escalamiento con motivo y resumen
```

### Herramientas del agente (`src/mastra/tools/`)

| Herramienta | Qué hace |
|---|---|
| `ver_catalogo` | Búsqueda por nombre, categoría, marca o descripción (sin tildes, plurales simples). Devuelve precio, stock, disponibilidad y umbral de mayoreo. |
| `calcular_envio` | Costo de delivery de una zona. Si la zona no existe lo dice y lista las disponibles. |
| `crear_pedido` | Crea el pedido en una transacción: descuenta stock (nunca baja de 0), toma el código `P-0001` por negocio y calcula subtotal, envío y total en código. |
| `pasar_a_persona` | Registra el escalamiento (mayoreo, descuento, reclamo, pide persona, otro) con un resumen para el equipo. |

### Base de datos (`src/db/schema.ts`)

Todas las tablas llevan `tenant_id`.

- `negocios`: configuración del negocio (nombre, tono del agente, horario, métodos de pago, políticas).
- `productos`: catálogo con precio, stock y umbral de mayoreo.
- `zonas_envio`: tarifas de delivery.
- `contadores_pedido`: correlativo `P-0001` por negocio.
- `pedidos` y `pedido_items`: pedidos con sus líneas.
- `escalamientos`: pases a humano; solo puede haber uno abierto por cliente.

Las migraciones están en `drizzle/`.

## Puesta en marcha

Requisitos: Node 20+, Postgres local con una base llamada `nova` y [Ollama](https://ollama.com) con el modelo `qwen3:8b`.

```bash
npm install
cp .env.example .env.local     # y completar los valores
npm run db:migrate             # crea las tablas
npm run db:seed                # carga los datos de ejemplo (data/demo/)
npm run dev                    # app en http://localhost:3000  (chat en /chat)
npm run mastra:dev             # Mastra Studio para probar el agente
```

### Variables de entorno (`.env.example`)

| Variable | Para qué |
|---|---|
| `NOVA_MODEL` | Modelo del agente, p. ej. `ollama/qwen3:8b` o `deepseek/deepseek-chat` |
| `OLLAMA_BASE_URL` | Solo si usa Ollama (por defecto `http://localhost:11434/api`) |
| `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY` | Solo si `NOVA_MODEL` usa esos proveedores |
| `DATABASE_URL` | Conexión a Postgres, p. ej. `postgresql://localhost:5432/nova` |

## Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run mastra:dev` | Mastra Studio |
| `npm run db:generate` / `db:migrate` | Migraciones con Drizzle |
| `npm run db:seed` | Datos de ejemplo desde `data/demo/` |
| `npm run prueba:tools` | Prueba las herramientas contra Postgres, sin modelo (incluye 6 clientes compitiendo por la última unidad) |
| `npm run evals` | 7 casos contra el modelo real de `NOVA_MODEL` |

### Evals

`evals/run.ts` cubre catálogo, envío, pedido, mayoreo, intento de confirmar pago, competencia y prompt
injection. Las comprobaciones son deterministas (herramientas llamadas, datos del pedido, texto):
ningún modelo juzga a otro. Sale con código 1 si algún caso falla. Usan su propio tenant (`demo-evals`)
para no tocar los datos de prueba manual. Opciones: `npm run evals -- competencia` (filtra por texto) y
`EVAL_INTENTOS=3 npm run evals` (varios intentos, útil con modelos locales).

## Estructura

```
src/
  app/            chat de prueba (/chat) y API (/api/chat)
  db/             esquema Drizzle, conexión y seed
  mastra/
    agents/       agente Nova y sus instrucciones
    tools/        herramientas del agente
    datos.ts      acceso a datos (catálogo, pedidos, escalamientos)
    model.ts      resolución del modelo desde NOVA_MODEL
    negocio.ts    configuración del negocio por tenant
data/demo/        datos de arranque (negocio, catálogo, tarifas)
drizzle/          migraciones SQL
evals/            casos de evaluación del agente
scripts/          pruebas manuales y utilidades
```

## Hoja de ruta

- [x] Paso 1: Nova en local con catálogo, envío y pedido + evals.
- [x] Paso 2: Postgres con `tenant_id`; pedidos y stock en la base.
- [x] Pase a humano (escalamientos) y chat web de prueba.
- [ ] Paso 3: webhook de Kapso con firma + despliegue en Vercel.
- [ ] Paso 4: cobro verificado (comprobante por visión, panel Aprobar/Rechazar).
- [ ] Paso 5: pase a humano con resumen, Langfuse, evals en cada cambio.
- [ ] Paso 6: piloto real con una ferretería.
- [ ] Fase 2: ARM (ventas de vendedores, comisiones, tablero), visión de producto, seguimiento, CRM.
- [ ] Fase 3: plataforma multi-negocio (RLS, onboarding, planes).

## Pendiente conocido

- La memoria de conversación sigue en SQLite local (`mastra.db`); hay que pasarla a Postgres (`@mastra/pg`) antes de desplegar.
- Sin RLS todavía (es de la Fase 3).
- Los modelos locales a veces tutean aunque el tono pide "usted".
