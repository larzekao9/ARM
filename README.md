# ARM — Sistema de gestión comercial multi-negocio

Sistema web de gestión para negocios de productos (catálogo, inventario, pedidos, ventas de mostrador, cobros verificados, entregas, devoluciones, clientes y reportes). Todo está aislado por negocio (`tenant_id`) y cuenta con un panel administrativo para el dueño y su equipo.

## Módulos y arquitectura

El código del ARM vive en `arm/src/` con arquitectura MVC y **cuatro módulos de dominio** con dependencias unidireccionales estrictas:

```
ventas ──► pedidos ──► inventario ──► catalogo
              │
              └──► pagos, clientes (apoyo)
```

- **`arm/src/models/catalogo/`**: productos, categorías, variantes, fotos, importación (Excel/CSV/PDF) y borrador de catálogo. Nunca modifica stock.
- **`arm/src/models/inventario/`**: único dueño de `productos.stock`, `productos.stock_minimo` y `movimientos_stock` (`reservar`, `liberar`, `descontar`, `reponer`, `ajustar`, `cargarInicial`, `fijarMinimo`, alertas de stock bajo). Respeta la configuración de cada negocio sobre si lleva o no control de stock.
- **`arm/src/models/pedidos/`**: único dueño de pedidos, tres carriles de estado (`pedido_estado`, `pago_estado`, `entrega_estado`), `transicionarPedido`, cotizaciones de delivery, envíos parciales, devoluciones, reembolsos e historial. Soporta creación manual desde el panel y cliente genérico «mostrador».
- **`arm/src/models/ventas/`**: único libro de ventas (`ventas`, `venta_items`, `contadores_venta`). Cubre ventas de mostrador (`efectivo`, `qr`, `transferencia`), descuentos con motivo obligatorio y auditoría, registro automático al aprobar el pago de un pedido, anulación con reposición de stock y reportes (vendido, reembolsado y neto) con zona horaria por negocio.
- **`arm/src/casos-de-uso/`**: flujos que coordinan varios módulos (p. ej. alta de producto y publicación de borrador con carga inicial de stock).
- **`arm/src/controllers/`**: sesión firmada, permisos por rol (`dueno`, `admin`, `vendedor`), consultas y acciones del panel. Las vistas y páginas no consultan la base de datos directamente.
- **`arm/src/services/ia/`**: asistentes opcionales del panel (consultas, configurador de negocio e importador de PDF) usando Ollama local.

Las reglas de dependencia, puerta única (`index.ts`), escritores únicos por tabla y separación de vistas se verifican automáticamente con `npm run prueba:modulos`.

Más detalle técnico y diagramas en:
- `docs/plan-modulos-arm.md` — decisiones de diseño y fases implementadas (F0–F5).
- `docs/diagramas/README.md` — diagramas SVG de cada módulo y flujo.
- `docs/flujo-de-compra.md` — ciclo completo de compra, pago, entrega y postventa.

## Estructura del repositorio

```
arm/
  drizzle/              migraciones SQL (PostgreSQL)
  src/
    app/                rutas de Next.js (panel, alta, configuración y API interna)
    casos-de-uso/       orquestación entre módulos
    controllers/        sesión, permisos, consultas y acciones del panel
    models/
      catalogo/         catálogo, categorías, variantes, fotos e importación
      inventario/       stock, reservas y movimientos
      pedidos/          pedidos, estados, entregas, envíos y devoluciones
      ventas/           libro de ventas, mostrador y reportes
      db/               esquema Drizzle, conexión y seed
      (apoyo)           pagos, clientes, cuentas, negocio, configuración, agenda, conocimiento
    services/ia/        asistentes del panel (configurador, consultas, importador PDF)
    views/              componentes de interfaz del panel
packages/
  comun/                utilidades puras compartidas (fechas, imágenes, PDF, rubros, ubicación)
  contrato/             tipos y esquemas Zod compartidos
docs/                   documentación de arquitectura, planes y diagramas SVG
pruebas/data/           datos de arranque de ejemplo (ferretería y electro)
scripts/                suites de prueba y scripts de utilidad
```

## Pantallas

| Ruta | Para quién | Qué hace |
|---|---|---|
| `/` | Público | Página de inicio y planes |
| `/registro` | Público | Alta de un nuevo negocio y cuenta de dueño |
| `/mi-negocio` | Dueño | Configuración del negocio: datos, horario, ubicación, catálogo, pagos y entrega |
| `/panel` | Dueño / equipo | Bandeja principal: comprobantes por validar, tareas humanas y actividad en vivo |
| `/panel/catalogo` | Dueño / equipo | Gestión de productos, categorías, variantes, fotos e importación |
| `/panel/inventario` | Dueño / equipo | Stock actual, ajustes, mínimos, alertas y libro de movimientos |
| `/panel/pedidos` | Dueño / equipo | Listado de pedidos y creación manual («+ Nuevo pedido») |
| `/panel/pedidos/[codigo]` | Dueño / equipo | Detalle del pedido, pagos, envíos, delivery y devoluciones |
| `/panel/ventas` | Dueño / equipo | Libro de ventas, registro de venta de mostrador y anulaciones |
| `/panel/clientes` | Dueño / equipo | Directorio de clientes y direcciones |
| `/panel/resumen` | Dueño / admin | Reporte de ventas (vendido, reembolsado y neto) |
| `/panel/asistente` | Dueño / equipo | Consultas en lenguaje natural sobre el negocio |
| `/panel/login` | Todos | Inicio de sesión (cuenta del negocio o administrador) |

## Stack

| Pieza | Tecnología |
|---|---|
| Aplicación web | Next.js 16 (App Router, React 19, TypeScript) |
| Estilos | Tailwind CSS 4 |
| Base de datos | PostgreSQL + Drizzle ORM |
| Validación | Zod |
| Lectura de archivos | `exceljs`, `papaparse`, `unpdf` |
| IA local (opcional, panel) | Vercel AI SDK (`ai`) + Ollama (`qwen3:8b`) |

## Base de datos (`arm/src/models/db/schema.ts`)

Todas las tablas de negocio llevan `tenant_id` y las migraciones están en `arm/drizzle/`:

- **Negocio y acceso**: `negocios`, `cuentas`, `auditoria`, `documentos`, `fuentes_conocimiento`, `fragmentos`, `tareas_humanas`, `citas`.
- **Catálogo e inventario**: `categorias`, `productos`, `variantes`, `imagenes_producto`, `catalogo_borrador`, `movimientos_stock`.
- **Clientes y pedidos**: `clientes`, `direcciones`, `zonas_envio`, `contadores_pedido`, `pedidos`, `pedido_items`, `historial_pedido`, `cotizaciones_envio`, `envios`, `envio_lineas`, `comprobantes`, `devoluciones`, `devolucion_lineas`, `reembolsos`.
- **Ventas**: `contadores_venta`, `ventas`, `venta_items`.

## Puesta en marcha

Requisitos: **Node.js 22+** y **PostgreSQL** local (y opcionalmente [Ollama](https://ollama.com) con `qwen3:8b` para los asistentes de IA del panel).

```bash
npm install
cp .env.example .env.local     # completar las variables de entorno
npm run db:migrate             # aplica las migraciones en arm/drizzle/
npm run db:seed                # opcional: carga datos de ejemplo
npm run db:ferreteria-prueba   # opcional: carga el negocio de prueba completo
npm run dev                    # levanta el ARM en http://localhost:3000
```

### Variables de entorno (`.env.example`)

| Variable | Uso |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL (p. ej. `postgresql://localhost:5432/nova`) |
| `PANEL_USUARIO` | Usuario administrador del panel |
| `PANEL_CLAVE` | Clave del administrador del panel |
| `PANEL_SECRET` | Secreto para firmar las cookies de sesión (32+ caracteres) |
| `OLLAMA_BASE_URL` | Opcional. URL de Ollama para los asistentes del panel (por defecto `http://localhost:11434/api`) |

Los secretos van únicamente en `.env.local` (ignorado por git).

## Pruebas y verificación

| Comando | Qué ejecuta |
|---|---|
| `npm run verificar` | Verificación completa (tipos TypeScript + suites de prueba) |
| `npm run verificar:rapido` | Tipos y suites sin modelo |
| `npm run pruebas` | Las 23 suites del ARM (arquitectura de módulos, catálogo, inventario, pedidos, ventas, pagos, entregas, delivery, fotos, cuentas, roles, importador, PDF, agenda, etc.) |
| `npm run prueba:modulos` | Reglas de arquitectura (dependencias, puerta única, escritores únicos y separación de vistas) |
| `npm run build` | Compilación de producción de Next.js |
