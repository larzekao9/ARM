# Salida a producción: qué está listo y qué falta

Estado al 13-12-2026. **Todavía no está listo para clientes reales.** El código está más cerrado; faltan cosas que dependen de cuentas, dinero y datos del negocio.

## Falta antes del primer cliente (lo decide o lo consigue el dueño)

| # | Qué | Por qué bloquea |
|---|---|---|
| 1 | **Servidor** con disco permanente y Postgres | El ARM guarda comprobantes y fotos en `local/storage/`: no sirve un alojamiento sin disco (Vercel tal cual). |
| 2 | **Modelo en la nube** (clave de un proveedor compatible con OpenAI) o un servidor con GPU | Hoy corre en la Mac. Con un proveedor, los mensajes de los clientes salen hacia ese tercero. |
| 3 | **Número de WhatsApp en Kapso** y plantillas aprobadas por Meta | Sin plantillas, los avisos fuera de las 24 h no salen. Nunca se ha probado con WhatsApp real. |
| 4 | **Datos reales** del negocio: QR, cuenta, dirección, productos, stock y políticas | Hoy son de ejemplo y el agente los dice al cliente. |
| 5 | **Dominio con HTTPS** | Lo exigen el webhook de Kapso y la sesión del panel. |
| 6 | **Copias de seguridad** diarias de las dos bases y de `local/storage/`, con una restauración probada | No hay nada configurado. |
| 7 | Quién atiende los pases a persona y en qué horario | El agente deriva, pero alguien tiene que contestar. |

## Cómo arrancar en el servidor

ARM:

```bash
npm ci
npm run db:migrate
npm run build
npm run start
npm run eventos:enviar   # proceso aparte, siempre encendido
```

Variables del ARM: `DATABASE_URL`, `PANEL_USUARIO`, `PANEL_CLAVE`, `PANEL_SECRET` (32 caracteres o más). No definir `ARM_DEV_TOKEN`. `REGISTRO_ABIERTO=1` solo si se quiere que cualquiera cree un negocio.

Agente:

```bash
uv sync
uv run alembic upgrade head
uv run uvicorn nova.main:app --host 127.0.0.1 --port 8000
```

Variables del agente: `NOVA_ENV=production`, `DATABASE_URL`, `KAPSO_API_KEY`, `KAPSO_WEBHOOK_SECRET`, `ARM_API_BASE_URL`, `ARM_API_KEY`, `ARM_EVENTS_SECRET`. Para el modelo en la nube: `MODEL_PROVIDER=hosted`, `HOSTED_BASE_URL`, `HOSTED_API_KEY`, `HOSTED_MODEL`.

Aun con modelo en la nube, la **lectura de comprobantes** (imágenes) sigue usando Ollama.

## Qué protege ya el código

- El agente no arranca en producción sin sus claves.
- El simulador de chat y la documentación de la API no existen en producción; en desarrollo el simulador solo responde desde la propia máquina.
- El registro de negocios está cerrado en producción.
- El freno de intentos de clave es por usuario.
- El ARM envía cabeceras de seguridad.

## Capa de entrada del agente (2026-12-13)

- Espera a que el cliente termine de escribir (`MESSAGE_WAIT_SECONDS`, 6 s; máximo 30 s) y contesta una sola vez.
- Notas de voz: usa la transcripción del canal; si no llega y hay `WHISPER_MODEL`, la transcribe; si no, pide que escriba.
- Video, documento, archivo ilegible: aviso escrito por código. Un archivo rechazado ya no traba la conversación.
- Emojis, stickers y reacciones nunca confirman un pedido.
- Instrucciones ocultas: filtro de patrones antes del modelo. No es infalible; la defensa de fondo es que el modelo solo elige acciones de una lista cerrada y no puede confirmar pagos ni cambiar precios.

## Fallos conocidos que quedan

- Ante un relato con dos necesidades (pintar y una chapa rota) propone una y puede no cubrir la otra.
- «Quiero 1 candado» metido entre muchas preguntas se contesta como consulta y no se agrega al pedido.
- Las fotos solo se probaron con dibujos; hay que probarlas con fotos reales de piezas y de comprobantes.
- En esta Mac, pasar del modelo de fotos al de texto puede tardar y hacer que una respuesta use las reglas de respaldo.
- Un mensaje en otro idioma recibe un saludo en español.
- Sin probar: varias personas escribiendo a la vez (carga) y otros rubros además de ferretería.

## Orden recomendado

1. Servidor, dominio y modelo en la nube; repetir la batería de casos con ese modelo.
2. Número de Kapso en pruebas, con el equipo como clientes.
3. Datos reales del negocio y copias de seguridad.
4. Piloto con un solo negocio y revisión diaria de las conversaciones.
