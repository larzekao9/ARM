# Plan técnico: tienda web y enlaces del agente

Estado: **Etapas 0 a 2 hechas; Etapa 3 con código listo, despliegue pendiente** (revisado 2026-12-20). Versión anterior: propuesta del 2026-12-13.
Destinatario: quien implemente (persona o agente de código). Este documento es la especificación: si algo no está aquí, preguntar antes de inventarlo.

## 0. Resumen

Una página web pública por negocio, **solo para mirar**, con sus productos. El agente de WhatsApp responde y añade el enlace exacto
(tienda, categoría o producto), y WhatsApp muestra la miniatura con la foto. El botón «Pedir por WhatsApp» devuelve al cliente al chat
con un texto fijo y el código del producto.

```
WhatsApp ──► agente responde + enlace ──► /tienda/<slug>/p/<codigo> ──► «Pedir por WhatsApp» ──► wa.me/<numero>?text=Quiero el producto HE-002
```

**Fuera de alcance** (no construir): cuenta de cliente, carrito, pago web, pedido creado desde la web, logo/colores del negocio, analítica.
El pedido y el pago siguen en el chat; el pago lo valida una persona (regla 1 de `contexto del proyecto`).

### Orden de trabajo

| Etapa | Repo | Depende de | Se puede hacer ya |
|---|---|---|---|
| 0. Fotos en el panel | ARM | — | Sí |
| 1. Tienda web | ARM | 0 (no bloquea, pero sin fotos la tienda se ve vacía) | Sí |
| 2. Enlaces en el agente | Agente + ARM | 1 | Sí, en local |
| 3. Publicar | infraestructura | 1, 2 y la salida a producción | No (ver `docs/salida-a-produccion.md`) |

Cada etapa termina con `npx tsc --noEmit`, `npm run prueba:modulos -- --estricto`, `npm run pruebas` y `npm --prefix arm run build` en verde.

## 1. Lo que ya existe y se reutiliza

Verificado en el código el 2026-12-20:

| Pieza | Dónde | Uso en este plan |
|---|---|---|
| `productos.activo`, `productos.visible_clientes` | `arm/src/models/db/schema.ts` | Filtro de qué se publica |
| `categorias.slug` (único por negocio) | mismo archivo; `slugCategoria()` en `models/catalogo/categorias.ts` | Base de `/c/<categoria>`. **Ojo:** puede tener espacios («herramientas electricas»); ver §4.3 |
| Códigos de producto legibles (`HE-002`, `TO-004`) | `productos.id`, PK `(tenant_id, id)` | `/p/<codigo>` y el texto de «Pedir» |
| `imagenes_producto` + `fotosDeProductos()`, `subirFotoProducto()`, `quitarFotoProducto()`, `MAX_FOTOS_POR_PRODUCTO` | `models/catalogo/extra.ts` (exportado por `models/catalogo/index.ts`) | Fotos de la tienda |
| Archivos de foto en `local/storage/productos/<tenant>/<uuid>.<ext>`; `leerFotoProducto`, `NOMBRE_FOTO`, `MIME_FOTO` | `models/almacen.ts` | Servir la foto en la ruta nueva |
| Ruta pública `/api/publico/fotos/[tenant]/[archivo]` | `arm/src/app/api/publico/fotos/...` | **No usarla en la tienda**: expone el `tenant_id` (ver §4.5) |
| Subida de fotos una por una | `subirFotoProductoPanel` en `controllers/panel.ts`; formulario en `app/panel/catalogo/page.tsx` | Se amplía en la Etapa 0 |
| Configuración del negocio (escritor único) | `models/negocio.ts`, acciones en `controllers/configuracion.ts`, vista `views/panel/configuracion.tsx` | Bloque «Tienda web» |
| `cargarInformacionNegocio()` → operación `informacionNegocio` | `models/negocio.ts`, `packages/contrato/src/api-v1.ts` | Se añade `enlaceTienda` |
| `ProductoSchema` → operación `buscarProductos` | `packages/contrato/src/tipos.ts`, `api-v1.ts` | Se añade `enlace` |
| Cabeceras de seguridad, `cacheComponents: true` | `arm/next.config.ts` | Las páginas nuevas leen la base dentro de `<Suspense>` |
| Verificador de salida del agente: bloquea URLs que no estén en los hechos autorizados del turno (`ungrounded_url`) | repo `larzekao9/Agente`, `src/nova/execution/output_verifier.py` | El enlace debe entrar en los hechos del turno |
| Modelos Pydantic con `extra="forbid"` | repo del agente, `src/nova/arm/schemas.py` | Obliga a desplegar el agente antes que el ARM (§6) |

Datos de la base local hoy: 464 productos visibles en 23 negocios y **solo 2 con foto**. Por eso existe la Etapa 0.

## 2. Reglas (no negociables)

1. Solo se publica un producto con `activo = true` **y** `visible_clientes = true`. Uno oculto responde 404 también por enlace directo.
2. Nunca se muestra: cantidad de stock, costo, `stock_minimo`, `precio_mayoreo_desde_unidades`, datos de clientes, pedidos, cuentas, QR de pago ni `tenant_id`.
   Disponibilidad: solo «Disponible» o «Agotado».
3. Los enlaces los arma código (ARM), nunca el modelo. El agente solo copia lo que recibe del ARM.
4. Solo se sirven archivos registrados en `imagenes_producto` del mismo negocio y con nombre `NOMBRE_FOTO`.
5. Tienda apagada (`tienda_activa = false`) → todas sus URLs, fotos incluidas, responden 404 (no 403: no confirmar que el negocio existe).
6. En las URLs va el slug elegido por el negocio, nunca el `tenant_id`.
7. Las páginas no importan `drizzle-orm` ni `models/db` (regla de presentación de `prueba:modulos`). Las lecturas del catálogo pasan por `models/catalogo/index.ts` (puerta única); las escrituras de configuración solo por `models/negocio.ts` (escritor único).
8. El precio que muestra la página es el de la base en ese momento: sin `"use cache"` en las lecturas de precio ni de disponibilidad.

## 3. Etapa 0: fotos en el panel (ARM)

Objetivo: que el dueño pueda cargar fotos rápido y vea cuántos productos no tienen.

### 3.1 Subida en lote por nombre de archivo

- Nueva acción `subirFotosEnLotePanel(_: unknown, datos: FormData)` en `arm/src/controllers/panel.ts`.
  - Lee `datos.getAll("fotos")` (input `type="file" multiple accept="image/jpeg,image/png,image/webp"`).
  - Por cada archivo: código = nombre sin extensión, en mayúsculas y recortado (`HE-002.jpg` → `HE-002`; `he-002 (1).png` → descartar, no adivinar).
  - Si el producto existe en el negocio de la sesión, llama a `subirFotoProducto(s.tenantId, { productoId, bytes, alt: null, usuario: s.usuario })`.
  - Límites: como mucho 50 archivos por envío y respeta `MAX_FOTOS_POR_PRODUCTO`; el tamaño lo valida `guardarFotoProducto` (5 MB, tipo por bytes).
  - Devuelve `{ ok: true, subidas: number, errores: Array<{ archivo: string; motivo: string }> }`. Motivos: `producto_no_existe`, `limite_fotos`, `archivo_invalido`.
- `experimental.serverActions.bodySizeLimit` ya es `9mb`: con 50 fotos no alcanza. El formulario debe enviar **por tandas desde el cliente**
  (un componente cliente en `views/panel/fotos-lote.tsx` que parte la selección en grupos de hasta 8 MB y llama a la acción por tanda, mostrando el progreso).
  No subir el límite global.
- Permiso: el mismo que usa hoy `subirFotoProductoPanel`.

### 3.2 Indicador de productos sin foto

- En `app/panel/catalogo/page.tsx`: contador «N productos visibles sin foto» y un filtro `?sinFoto=1` que lista solo esos.
- El cálculo sale de `fotosDeProductos()`, que ya se llama en esa página; no hace falta consulta nueva.

### 3.3 Hecho cuando

- Subir 3 archivos `HE-002.jpg`, `NOEXISTE.jpg` y `texto.jpg` (que es un .txt renombrado) da 1 subida y 2 errores con su motivo.
- El contador baja tras subir.
- Pruebas añadidas a `scripts/prueba-fotos.ts`: lote correcto, producto de otro negocio (debe dar `producto_no_existe`), límite de fotos y archivo falso.

## 4. Etapa 1: la tienda web (ARM)

### 4.1 Base de datos (migración `arm/drizzle/0029_tienda_web.sql`)

Editar `arm/src/models/db/schema.ts` y generar con `npm run db:generate` (renombrar el archivo a `0029_tienda_web.sql` si drizzle le pone otro nombre y ajustar `meta/_journal.json`).

```ts
// en negocios:
tiendaSlug: text("tienda_slug"),                                   // nulo = nunca se configuró
tiendaActiva: boolean("tienda_activa").notNull().default(false),

// tabla nueva: todos los slugs que tuvo cada negocio (para redirigir enlaces viejos)
export const tiendaSlugs = pgTable("tienda_slugs", {
  slug: text("slug").primaryKey(),                                   // único en toda la plataforma, también los antiguos
  tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
  creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("tienda_slugs_tenant").on(t.tenantId)]);
```

Además en SQL: `CREATE UNIQUE INDEX negocios_tienda_slug ON negocios (tienda_slug) WHERE tienda_slug IS NOT NULL;`
y `CHECK (tienda_slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$')`.

El número público de WhatsApp de la tienda va en `negocios.config.tienda.whatsapp` (texto, solo dígitos, con código de país, 8–15 dígitos; ej. `59171234567`).
No se migra nada más: el resto de la configuración queda igual.

### 4.2 Escritura de la configuración (`models/negocio.ts`)

Nueva función, única que escribe estas columnas:

```ts
export async function guardarTiendaNegocio(
  tenantId: string,
  d: { activa: boolean; slug: unknown; whatsapp: unknown },
  usuario: string,
): Promise<ResultadoGuardado>
```

Validaciones (en este orden, mensajes en español para el dueño):

1. `slug`: minúsculas, sin tildes (`normalize("NFD")`), espacios → `-`, quitar todo lo que no sea `[a-z0-9-]`, colapsar guiones. Debe cumplir el regex del CHECK.
2. Palabras reservadas (rechazar): `panel`, `api`, `registro`, `tienda`, `admin`, `login`, `static`, `_next`, `favicon`, `www`.
3. Si el slug existe en `tienda_slugs` con otro `tenant_id` → «Ese nombre ya está en uso».
4. `whatsapp`: quitar todo lo que no sea dígito; 8–15 dígitos. Obligatorio para encender la tienda.
5. No se puede encender sin slug ni sin WhatsApp.

En una transacción: actualizar `negocios.tienda_slug`, `tienda_activa`, `config.tienda.whatsapp`, e insertar el slug en `tienda_slugs` (`onConflictDoNothing`).
Registrar en `auditoria` como hacen las otras funciones `guardar*Negocio`. El slug viejo **no** se borra de `tienda_slugs`: sigue redirigiendo.

Lectura para la pantalla: ampliar `leerConfiguracion(tenantId)` con `tienda: { activa, slug, whatsapp, url }` (`url` = §4.6).

### 4.3 Lecturas públicas (`models/catalogo/publico.ts`, exportadas en `models/catalogo/index.ts`)

Van dentro del módulo de catálogo porque leen sus tablas (puerta única). Solo devuelven campos públicos; nunca `stock` numérico.

```ts
export type NegocioPublico = {
  tenantId: string;            // uso interno del servidor: NUNCA se pinta ni va en una URL
  slug: string; nombre: string; moneda: string;
  horarioTexto: string; direccion: string; mapaLink: string; whatsapp: string;
};
export type ResultadoSlug =
  | { tipo: "ok"; negocio: NegocioPublico }
  | { tipo: "redirigir"; slugActual: string }       // slug antiguo del mismo negocio
  | { tipo: "no_existe" };                           // inexistente o tienda apagada

export async function negocioPorSlug(slug: string): Promise<ResultadoSlug>;

export type CategoriaPublica = { nombre: string; slugUrl: string; total: number; fotoPortada: string | null };
export async function categoriasPublicas(tenantId: string): Promise<CategoriaPublica[]>;   // solo categorías con ≥1 producto publicable

export type ProductoPublicoResumen = {
  codigo: string; nombre: string; marca: string; precioBs: number;
  disponible: boolean; foto: string | null; categoriaSlugUrl: string;
};
export async function productosPublicos(
  tenantId: string,
  f: { categoriaSlugUrl?: string; q?: string; pagina?: number },     // 24 por página, orden por nombre
): Promise<{ productos: ProductoPublicoResumen[]; total: number }>;

export type ProductoPublico = ProductoPublicoResumen & {
  descripcion: string; atributos: Record<string, string>; categoria: string;
  fotos: Array<{ archivo: string; alt: string | null }>;            // archivo = "<uuid>.<ext>", sin carpeta
  variantes: Array<{ nombre: string; precioBs: number; disponible: boolean }>;   // solo variantes activas
};
export async function productoPublico(tenantId: string, codigo: string): Promise<ProductoPublico | null>;

export async function fotoPublicaRegistrada(tenantId: string, archivo: string): Promise<boolean>;
```

Detalles:

- `slugUrl` de categoría = `slug.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")`. Para resolverlo, cargar las categorías del negocio y comparar en código
  (son pocas por negocio); no añadir columna.
- `disponible` = `!hayControlDeStock(stock) || stock > 0`. `hayControlDeStock` ya existe en `packages/contrato/src/tipos.ts`
  (un producto sin control de stock guarda el valor centinela `SIN_CONTROL_STOCK`). Leer `stock` solo en el servidor para calcular este booleano; no devolverlo.
- `foto` / `fotos[].archivo`: solo el último segmento de `imagen_ref`, y solo si pasa `NOMBRE_FOTO` (igual que el filtro de `fotosDeProductos`).
- `q`: búsqueda simple `ILIKE` sobre nombre y marca, recortada a 60 caracteres. No usar la búsqueda del agente.
- `codigo` en `productoPublico`: comparar en mayúsculas tras `decodeURIComponent`; validar `^[A-Za-z0-9_-]{1,40}$` antes de consultar.
- Todo filtra por `tenant_id` **y** `activo = true` **y** `visible_clientes = true`.

### 4.4 Controlador (`arm/src/controllers/tienda.ts`)

Funciones que usan las páginas; resuelven el slug y deciden 404/redirección:

```ts
export async function cargarTienda(slug: string, f: { q?: string; pagina?: number }): Promise<VistaTienda>;   // llama notFound() o permanentRedirect()
export async function cargarCategoria(slug: string, cat: string, pagina?: number): Promise<VistaCategoria>;
export async function cargarProducto(slug: string, codigo: string): Promise<VistaProducto>;
export function enlaceWhatsApp(whatsapp: string, codigo: string, variante?: string): string;
// → `https://wa.me/${whatsapp}?text=${encodeURIComponent(`Quiero el producto ${codigo}` + (variante ? ` (${variante})` : ""))}`
```

`notFound()` y `permanentRedirect()` vienen de `next/navigation`. En redirección se conserva la ruta: `/tienda/viejo/p/HE-002` → `/tienda/nuevo/p/HE-002`.
El texto «Quiero el producto <CÓDIGO>» es **fijo**: la Etapa 2 depende de él.

### 4.5 Rutas (`arm/src/app/tienda/`)

```
app/tienda/[negocio]/page.tsx                    portada: buscador, categorías, cuadrícula (paginada, ?q= y ?pagina=)
app/tienda/[negocio]/c/[categoria]/page.tsx      productos de una categoría
app/tienda/[negocio]/p/[producto]/page.tsx       ficha
app/tienda/[negocio]/foto/[archivo]/route.ts     foto pública por slug (sustituye a /api/publico/fotos en la tienda)
app/tienda/[negocio]/not-found.tsx               404 sin datos del negocio
app/tienda/layout.tsx                            layout propio, sin el marco del panel
```

- Antes de escribir código de Next, leer en `node_modules/next/dist/docs/` las páginas de `generateMetadata`, `cacheComponents`/`Suspense`, `notFound`
  y route handlers (la versión es 16.4.6; no confiar en APIs recordadas).
- Con `cacheComponents: true`, la lectura de la base debe ir dentro de un componente envuelto en `<Suspense>` (patrón de `app/panel/pedidos/page.tsx`).
- `generateMetadata` en las tres páginas:
  - `title`: «<Producto> · <Negocio>», «<Categoría> · <Negocio>» o «<Negocio>».
  - `description`: precio con moneda («Bs 450») + primeros 140 caracteres de la descripción, sin saltos de línea.
  - `openGraph.images`: URL **absoluta** de la foto (`<base>/tienda/<slug>/foto/<archivo>`, §4.6); en portada/categoría, la primera foto disponible. Sin foto, no se pone imagen.
  - `robots: { index: false, follow: false }` (decisión §9).
- `foto/[archivo]/route.ts`: `negocioPorSlug` → si no es `ok`, 404; validar `NOMBRE_FOTO`; `fotoPublicaRegistrada`; `leerFotoProducto(tenantId, archivo)`.
  Mismas cabeceras que la ruta actual (`Cache-Control: public, max-age=86400, immutable`, `X-Content-Type-Options: nosniff`). Con tienda apagada: 404.
- La ruta vieja `/api/publico/fotos/...` se deja como está (la usa el panel); no se usa en la tienda.

### 4.6 URL base

- Variable nueva `ARM_URL_PUBLICA` (ej. `https://arm.ejemplo.com`, sin barra final). Añadirla **sin valor** a `.env.example`.
- Helper `urlPublicaTienda(slug, ruta?)` en `models/catalogo/publico.ts` (lo usan la tienda, la configuración y la API v1).
  Sin `ARM_URL_PUBLICA`: en desarrollo usa `http://localhost:3000`; con `NODE_ENV=production` devuelve `null` (y entonces no se envían enlaces, §5).

### 4.7 Vistas (`arm/src/views/tienda/`)

Componentes de servidor sin acceso a la base: `encabezado.tsx`, `cuadricula.tsx`, `tarjeta-producto.tsx`, `ficha-producto.tsx`, `pie.tsx`, `buscador.tsx` (formulario GET, sin JS).

Diseño, primero celular (probar a 375 px):

- Encabezado: nombre del negocio, buscador, categorías como botones con desplazamiento horizontal.
- Cuadrícula de 2 columnas (3 desde `md`, 4 desde `lg`): foto cuadrada `object-cover`, nombre (2 líneas máx.), precio con `tabular-nums`, insignia «Disponible»/«Agotado».
- Sin foto: marcador neutro con la inicial del producto, no un ícono roto.
- Ficha: carrusel simple de fotos (scroll-snap, sin librería), nombre, marca, precio, atributos en tabla, descripción, variantes (nombre + precio + disponible).
  Un solo botón principal «Pedir por WhatsApp» (verde, ancho completo en celular). Agotado: botón deshabilitado con texto «Agotado».
- Pie: horario, dirección y enlace al mapa (de `cargarInformacionNegocio`/config), sin teléfono personal salvo el WhatsApp de la tienda.
- `<img>` con `loading="lazy"`, `width`/`height` fijos y `alt` (alt de la foto o nombre del producto). No usar `next/image` remoto: es la misma app.
- Usar los tokens de `globals.css`; no traer los estilos del panel.

### 4.8 Configuración (`views/panel/configuracion.tsx` + `controllers/configuracion.ts`)

- Quinto bloque «Tienda web»: interruptor encender/apagar, campo «Nombre del enlace» con vista previa en vivo (`<base>/tienda/<slug>`),
  campo «WhatsApp de la tienda», botón «Copiar enlace» y aviso «N productos visibles sin foto» con enlace a `/panel/catalogo?sinFoto=1`.
- Acción `guardarTienda(_: unknown, f: FormData): Promise<Resultado>` en `controllers/configuracion.ts`, mismo patrón que `guardarEntrega`, llama a `guardarTiendaNegocio`.
- Al cambiar un slug ya usado, mostrar: «Los enlaces anteriores seguirán funcionando».

### 4.9 Pruebas (`scripts/prueba-tienda.ts` → `npm run prueba:tienda`, añadir al final de `"pruebas"` en `package.json`)

Seguir el patrón de `scripts/prueba-fotos.ts` (`sembrar` dos negocios, `limpiar` al final, `ok(cond, mensaje)`, salir con código 1 si hay fallos). Casos:

1. `guardarTiendaNegocio`: slug normalizado («Ferretería Don José» → `ferreteria-don-jose`), reservado rechazado, duplicado de otro negocio rechazado, no enciende sin WhatsApp.
2. Cambio de slug: el viejo devuelve `redirigir` con el actual; el viejo no se puede tomar por otro negocio.
3. Tienda apagada: `negocioPorSlug` → `no_existe`; la ruta de foto → 404.
4. `productosPublicos` no devuelve productos con `activo=false` ni `visible_clientes=false`; `productoPublico` de esos → `null`.
5. Aislamiento: `productoPublico(tenantA, codigoDeB)` → `null`; foto de B pedida con slug de A → 404.
6. Ningún objeto devuelto tiene las claves `stock`, `stockMinimo`, `precioMayoreoDesdeUnidades`, ni un valor que contenga el `tenant_id` (recorrer el JSON).
7. Ruta de foto: nombre que no cumple `NOMBRE_FOTO` (`../x.jpg`) → 404; foto registrada → 200 con `Content-Type` correcto.
8. `enlaceWhatsApp("59171234567", "HE-002")` → `https://wa.me/59171234567?text=Quiero%20el%20producto%20HE-002`.
9. Categoría con espacio en el slug resuelve por `slugUrl`.

### 4.10 Hecho cuando

- Las 9 comprobaciones de `prueba:tienda` en verde y `npm run pruebas` completo en verde.
- `npm run prueba:modulos -- --estricto` en verde (las páginas no tocan la base; el catálogo solo se lee por su puerta).
- `npm --prefix arm run build` sin errores.
- Revisado en el navegador a 375 px y a escritorio: portada, categoría, ficha, producto sin foto, agotado, 404 y redirección de slug viejo.
- `curl -s <url de ficha> | grep og:image` muestra una URL absoluta.

## 5. Contrato (ARM, parte de la Etapa 2)

En `packages/contrato/src/tipos.ts` y `api-v1.ts`, **campos opcionales** (así el agente viejo no se rompe si los ignora y el nuevo acepta respuestas sin ellos):

```ts
// ProductoSchema
enlace: z.string().url().nullable().optional(),        // ficha del producto
// SalidaInformacionNegocioSchema
enlaceTienda: z.string().url().nullable().optional(),  // portada de la tienda
```

- Se rellenan solo si la tienda está encendida **y** `urlPublicaTienda` no es `null`. Si no, `null`.
- `buscarProductos` (en `arm/src/controllers/api-arm.ts`: `leerCatalogo(..., { soloVisibles: true })` + `filtrarProductos`) añade `enlace` por producto
  (calculado con el slug actual; sin consulta por producto: leer el negocio una vez por llamada).
- `informacionNegocio` añade `enlaceTienda`.
- **No** se añade el enlace de categoría al contrato: el agente lo arma con la portada si lo necesita más adelante (fuera de alcance ahora).
- Regenerar el JSON Schema con `npm run contrato:schema` y copiar `packages/contrato/dist/…schema.json` a `contracts/arm-api-v1.schema.json` del repo del agente.
- Ampliar `scripts/prueba-api-arm.ts`: con tienda apagada `enlace === null`; encendida, `enlace` termina en `/p/<codigo>` y empieza por `ARM_URL_PUBLICA`.

## 6. Etapa 2: enlaces en el agente (repo `larzekao9/Agente`, Python)

El agente usa Pydantic con `extra="forbid"`: si el ARM manda un campo que el agente no conoce, el agente falla. **Orden obligatorio:**

1. **Agente primero.** `src/nova/arm/schemas.py` lo genera `datamodel-codegen` desde `contracts/arm-api-v1.schema.json` y usa los nombres del JSON tal cual
   (camelCase, sin alias). Resultado esperado: `Producto.enlace: str | None = None` y `SalidaInformacionNegocio.enlaceTienda: str | None = None`.
   Lo correcto es regenerarlo con el schema nuevo del §5; si se hace a mano antes, que coincida exactamente con lo que generará. Reiniciar el agente antes del paso 2. `pytest` en verde.
2. **ARM después:** §5.
3. **Elegir y añadir el enlace por código.** Módulo nuevo `src/nova/execution/links.py`:

   ```python
   def elegir_enlace(productos_mostrados: list[Producto], info_negocio: SalidaInformacionNegocio | None,
                     intencion: str, enlaces_ya_enviados: set[str]) -> str | None
   ```

   - Exactamente 1 producto mostrado con `enlace` → ese enlace.
   - 2 o más productos mostrados → `enlace_tienda` (no el de un producto suelto).
   - Pregunta general del negocio («¿qué venden?», catálogo) → `enlace_tienda`.
   - **Nunca** en turnos de pago, comprobante, cancelación, devolución, reclamo, escalamiento ni delivery (`intencion` en esa lista → `None`).
   - Si el enlace ya está en `enlaces_ya_enviados` de la conversación → `None` (no repetir).
   - Se añade al final de la respuesta como línea propia: `\n\nVer fotos: <url>`. El modelo no lo escribe ni lo reformula.
   - Llamarlo una sola vez al cerrar el turno, en el nodo de turno (`src/nova/orchestration/nodes/turn.py`), después de componer la respuesta y **antes** del verificador.
   - Guardar los enlaces enviados en la memoria de la conversación (`src/nova/memory/`), en la misma transacción que la respuesta.
4. **Verificador.** `output_verifier.py` ya rechaza URLs que no estén en `authorized_facts_text`. Ese texto lo arma `facts_text_for_verifier()`
   en `src/nova/execution/nlu_nlg.py` (se pasa al verificador cerca de la línea 1359). Incluir ahí el enlace elegido del turno. No relajar la regla para otras URLs.
5. **«Quiero el producto HE-002».** En el NLU por código (`src/nova/execution/nlu_nlg.py` o `commerce_flow.py`, donde hoy se detecta la intención de compra):
   regex `^\s*quiero el producto\s+([A-Za-z0-9_-]{1,40})(?:\s*\((.{1,60})\))?\s*$` (sin distinguir mayúsculas). Resolver el código con `buscarProductos`;
   si existe, entrar al flujo normal de pedido con ese producto y cantidad 1 por defecto (preguntar la cantidad como ya hace el flujo). Si no existe o no está visible:
   «Ese producto ya no está disponible» + ofrecer buscar. Este texto no se confunde con un código de pedido (`P-0001`) porque exige «quiero el producto».
6. **Pruebas del agente:** unitarias de `elegir_enlace` (las 6 reglas), del regex (con variante, mayúsculas, código inexistente) y del verificador
   (enlace autorizado pasa, enlace inventado se bloquea). Una conversación E2E contra el ARM local (patrón de los E2E existentes) con las tres preguntas:

   | Mensaje del cliente | Enlace esperado |
   |---|---|
   | «¿qué venden?» | `…/tienda/<slug>` |
   | «¿tienen bisagras?» (varios resultados) | `…/tienda/<slug>` |
   | «¿cuánto el taladro X?» (un resultado) | `…/tienda/<slug>/p/<codigo>` |
   | Igual que arriba, con la tienda apagada | ninguno |
   | «Quiero el producto HE-002» | arranca el flujo de pedido con HE-002 |

Hecho cuando: `ruff`, `mypy` y `pytest` en verde en el agente; la tabla anterior se cumple en local; `npm run pruebas` en verde en el ARM.

## 7. Etapa 3: publicar (no empezar hasta la salida a producción)

- ARM desplegado con dominio y `https` (sin eso WhatsApp no muestra miniatura). `ARM_URL_PUBLICA` con ese dominio.
- Fotos fuera del disco local: cambiar solo `guardarFotoProducto`/`leerFotoProducto`/`borrarFotoProducto` de `models/almacen.ts` a un almacenamiento de objetos
  (si se despliega en Vercel, Vercel Blob). `imagen_ref` mantiene el formato `productos/<tenant>/<uuid>.<ext>`; la ruta de la tienda no cambia.
  Script de migración de los archivos existentes.
- Base en la nube y `npm run db:migrate`.
- Límite de peticiones por IP en `/tienda/*` (p. ej. 60/min) y caché de CDN solo para las fotos (ya son `immutable`); las páginas siguen sin caché de precio.
- Hecho cuando: desde un celular, el mensaje de WhatsApp muestra la miniatura con la foto y la ficha abre con el precio actual.

## 8. Riesgos

| Riesgo | Mitigación en este plan |
|---|---|
| Productos sin foto (hoy 2 de 464) | Etapa 0: subida en lote, contador y filtro; marcador neutro en la tienda |
| `tenant_id` filtrado en URLs de foto | Ruta de foto por slug (§4.5); prueba 6 de §4.9 |
| Enlaces viejos rotos al cambiar el nombre | Tabla `tienda_slugs` + redirección permanente |
| Precio distinto entre chat y web | Sin caché en precio/disponibilidad (regla 8); el ARM es la única fuente |
| Spam de enlaces en el chat | `elegir_enlace`: uno por respuesta, sin repetir, nunca en pagos/reclamos |
| Competencia ve precios | Tienda apagable y `noindex` |
| Robots / tráfico | Límite por IP y paginación de 24 (Etapa 3) |
| Miniatura vieja en WhatsApp | WhatsApp la guarda en caché; el precio válido es el de la página |
| Despliegue en orden incorrecto rompe el agente | Campos opcionales y agente primero (§6.1) |

## 9. Decisiones tomadas (cambiar aquí si el dueño decide otra cosa)

1. Se muestran los precios.
2. Los agotados se muestran marcados y sin botón de pedir.
3. `noindex` al principio: la tienda solo se abre con el enlace.
4. Dónde desplegar: se decide con la salida a producción; no afecta las Etapas 0–2.
5. Texto fijo de «Pedir»: `Quiero el producto <CÓDIGO>` (con ` (<variante>)` si aplica).
6. Invalidación de caché del agente al cambiar la tienda: el ARM emite el evento firmado `tienda_actualizada` (en la misma transacción de `guardarTiendaNegocio`, solo si cambian `activa` o `slug`, sin PII ni slug en `datos`) y el agente borra `negocio` y `catalogo` de `arm_cache` para ese negocio.
7. Almacenamiento en la nube (`ALMACEN_DRIVER=blob`): `@vercel/blob` con store **privado** (`access: "private"`) para todos los archivos (fotos, QR y comprobantes); el ARM sirve las fotos desde `/tienda/<slug>/foto/<archivo>` sin redirigir al proveedor. Pasos exactos en `docs/despliegue-tienda.md`.

## 10. Más adelante (no implementar ahora)

Elegir varios productos y mandarlos en un mensaje; enlace de categoría desde el agente; logo y color del negocio; contar visitas por producto;
pedir desde la web.
