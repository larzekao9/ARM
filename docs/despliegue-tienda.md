# Guía de despliegue: Tienda web del ARM + Agente

Esta guía reúne los pasos exactos para publicar las Etapas 0–3 de `docs/plan-tienda-web.md`. No incluye secretos ni valores reales: solo nombres de variables y comandos en orden.

---

## 1. Variables de entorno por aplicación (solo nombres)

### ARM (Next.js)
- `DATABASE_URL` — conexión PostgreSQL en la nube del ARM.
- `PANEL_USUARIO` — usuario administrador de plataforma.
- `PANEL_CLAVE` — clave del administrador.
- `PANEL_SECRET` — secreto de firma de sesión (mínimo 32 caracteres).
- `ARM_URL_PUBLICA` — dominio público del ARM con `https://` y **sin** `/` final (ej. `https://arm.ejemplo.com`). Si falta o es inválida en producción, el ARM arranca con un aviso en el log y no envía enlaces.
- `ALMACEN_DRIVER` — poner `blob` en producción (por defecto `local`).
- `BLOB_READ_WRITE_TOKEN` — token del store **privado** de Vercel Blob (Vercel lo inyecta al vincular el store al proyecto).
- `REGISTRO_ABIERTO` — opcional (`1` solo si quieres abrir el registro público; sin definir queda cerrado en producción).
- No definir `ARM_DEV_TOKEN` en producción.

### Agente (Python, repo `larzekao9/Agente`)
- `NOVA_ENV` — `production`.
- `DATABASE_URL` — conexión PostgreSQL (con `pgvector`) de la base del agente (`nova_whatsapp`).
- `ARM_API_BASE_URL` — misma URL pública del ARM (`https://arm.ejemplo.com`).
- `ARM_API_KEY` — credencial de servicio generada por negocio en el ARM.
- `ARM_EVENTS_SECRET` — secreto compartido (≥16 caracteres) con el ARM para firmar eventos HMAC-SHA256.
- `KAPSO_API_KEY` y `KAPSO_WEBHOOK_SECRET` — credenciales del canal WhatsApp.
- `MODEL_PROVIDER` (`hosted`), `HOSTED_BASE_URL`, `HOSTED_API_KEY`, `HOSTED_MODEL` — proveedor de modelo en la nube.

---

## 2. Base de datos en la nube y migraciones (en orden)

1. Crear las dos bases PostgreSQL en la nube (una para el ARM y otra con `pgvector` para el agente).
2. Migrar la base del **ARM** (aplica hasta `0029_tienda_web.sql`):
   ```bash
   DATABASE_URL="postgresql://..." npm run db:migrate
   ```
3. Migrar la base del **Agente** (aplica hasta `024_stage_fence_hardening`):
   ```bash
   DATABASE_URL="postgresql://..." uv run alembic upgrade head
   ```

---

## 3. Almacenamiento en la nube (Vercel Blob privado) y migración de archivos

1. En Vercel, crear un Blob Store con acceso **privado** (`--access private`) y conectarlo al proyecto del ARM (inyecta `BLOB_READ_WRITE_TOKEN`).
   - Tanto las fotos de producto como el QR y los comprobantes se guardan con `access: "private"`.
   - QR y comprobantes solo se leen desde rutas autenticadas del panel.
   - Las fotos de producto se sirven siempre desde `/tienda/<slug>/foto/<archivo>` (nunca redirigidas a una URL del proveedor), garantizando `404` cuando la tienda está apagada y sin exponer `tenant_id`.
2. Configurar `ALMACEN_DRIVER=blob` en las variables del ARM.
3. Si hay archivos locales en `local/storage/` que migrar, hacer primero simulacro y luego aplicar (idempotente, no sobrescribe lo ya copiado y no borra el origen):
   ```bash
   npm run almacen:migrar
   BLOB_READ_WRITE_TOKEN="..." npm run almacen:migrar -- --aplicar
   ```
4. Opcional: auditar filas rotas en `imagenes_producto` (sin modificar nada por defecto; `--borrar` elimina y audita):
   ```bash
   ALMACEN_DRIVER=blob npm run fotos:revisar
   ```

---

## 4. Dominio, HTTPS y `ARM_URL_PUBLICA`

1. Asignar el dominio final al proyecto del ARM con certificado HTTPS activo (WhatsApp exige HTTPS para descargar y mostrar la miniatura `og:image`).
2. Configurar `ARM_URL_PUBLICA` con ese dominio exacto, empezando por `https://` y sin `/` final.
3. Ejecutar la comprobación pre-piloto antes de abrir a clientes:
   ```bash
   npm run verificar:piloto -- --con-build
   ```

---

## 5. Límite de peticiones por IP en `/tienda/*` (Firewall de plataforma)

No hay contador en memoria en Next.js (no sirve entre varias instancias). Configurar la regla en el firewall de la plataforma (Vercel Firewall o Cloudflare):

- **Ruta / condición:** `Request Path` empieza por `/tienda/` (o `/tienda/*`).
- **Clave de agrupación:** IP de origen.
- **Límite recomendado:** `60` peticiones por minuto por IP (ventana fija o deslizante de 60 s).
- **Acción:** `Rate Limit` (responder HTTP `429 Too Many Requests`).
- **Caché CDN:** las fotos en `/tienda/*/foto/*` ya envían `Cache-Control: public, max-age=86400, immutable`; las páginas HTML de `/tienda/*` **no** deben cachearse en CDN porque precios y disponibilidad se leen en vivo de la base.

---

## 6. Orden obligatorio de despliegue (Agente primero, ARM después)

El agente valida respuestas del ARM con Pydantic `extra="forbid"` y valida tipos de evento en `EventType`:

1. **Desplegar el Agente primero** (acepta `Producto.enlace`, `SalidaInformacionNegocio.enlaceTienda` y el evento `tienda_actualizada`).
2. **Desplegar el ARM después** (emite `enlace`, `enlaceTienda` y el evento firmado `tienda_actualizada` al encender/apagar/cambiar slug).
3. Mantener encendido el despachador de eventos del ARM (`npm run eventos:enviar`) y registrar el destino del agente (`npm run eventos:destino`) con el mismo `ARM_EVENTS_SECRET`, para que cualquier cambio en la tienda invalide al instante la caché (`negocio` y `catalogo`) del agente.
   - **Dónde corre:** `eventos:enviar` es un bucle que no termina (una pasada cada 3 s). No corre en funciones sin servidor. Hay que elegir una de estas opciones antes de publicar: (a) un proceso siempre encendido (servidor propio, contenedor o worker de larga duración); (b) una tarea programada que llame `npm run eventos:enviar -- --una-vez` (en Vercel el mínimo es 1 minuto).
   - **Si no corre:** los avisos al cliente (pago aprobado, pedido en camino…) no salen, y la caché del agente solo se renueva sola a los 2 min (catálogo) y 15 min (datos del negocio): hasta entonces puede seguir mandando enlaces de una tienda ya apagada.

---

## 7. Comprobación final antes de abrir a clientes

- [ ] En `/panel/configuracion` → bloque **Tienda web**, encender la tienda con slug y WhatsApp del negocio.
- [ ] `curl -s https://<dominio>/tienda/<slug>/p/<codigo> | grep og:image` devuelve la URL absoluta con `https://`.
- [ ] Abrir la portada, una categoría y una ficha desde un celular (ancho ~375 px) y desde escritorio.
- [ ] Apagar la tienda en configuración → portada, ficha y `/foto/...` devuelven `404`, y en el chat del agente la siguiente consulta ya no incluye enlace.
- [ ] Volver a encender y enviar el enlace en WhatsApp real: **desde un celular, el mensaje de WhatsApp muestra la miniatura y la ficha abre con el precio actual**.
- [ ] Pulsar «Pedir por WhatsApp» en una ficha → abre el chat con `Quiero el producto <CÓDIGO>` y el agente inicia el pedido.

---

## 8. Pendiente fuera de este alcance (depende de decisiones del dueño)

Ver también `docs/salida-a-produccion.md`:
- Número de WhatsApp en Kapso, plantillas aprobadas por Meta y webhook en producción.
- Proveedor y clave del modelo en la nube (`MODEL_PROVIDER=hosted`).
- Datos reales del negocio (QR vigente, cuenta bancaria, dirección, horario, catálogo, stock y políticas).
- Copias de seguridad automáticas de ambas bases de datos y del almacenamiento Blob, con restauración probada.
- **Fotos reales de productos:** el dueño debe subir fotos en `/panel/catalogo` (subida individual o en lote por código; hoy solo 2 de 464 productos en la base local tienen foto).
