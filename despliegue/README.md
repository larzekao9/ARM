# Guía de instalación en servidor (ARM + Nova)

Esta guía está pensada para instalar el sistema en un servidor Linux con Docker sin servicios externos obligatorios.

## 1. Requisitos

- Un servidor con Docker y Docker Compose (`docker compose version`).
- Dos dominios o subdominios apuntando a la IP del servidor:
  - `ARM_DOMINIO` (ej. `panel.miempresa.com`)
  - `NOVA_DOMINIO` (ej. `agente.miempresa.com`)
- Puertos 80 y 443 abiertos en el firewall (Caddy genera los certificados HTTPS automáticamente).

## 2. Primer arranque (en orden)

1. Copie el archivo de variables y complete todos los secretos (`ARM_API_KEY` es opcional en una instalación nueva):
   ```bash
   cp despliegue/.env.ejemplo despliegue/.env
   openssl rand -hex 32   # repita para PANEL_SECRET, ADMIN_SECRET, AGENTE_SECRETO y POSTGRES_PASSWORD
   ```
2. Levante todo el conjunto (el servicio `crear_bases` crea automáticamente la base de Nova y habilita `pgvector` antes de ejecutar migraciones):
   ```bash
   docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml up -d --build
   ```
3. Verifique la salud:
   - `https://<ARM_DOMINIO>/api/salud` debe responder `{"estado":"ok"}`.
   - `https://<NOVA_DOMINIO>/health` debe responder `"status":"ok"` y `"base":"ok"`.
   - `docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml ps` debe mostrar `postgres`, `arm`, `nova`, `trabajos` y `caddy` saludables (`healthy` / `running`).

## 3. Crear su cuenta de superadministrador

```bash
docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml exec arm \
  npm run admin:crear -- su-correo@empresa.com "Su Nombre"
```

Guarde la clave temporal que se muestra una sola vez, entre a `https://<ARM_DOMINIO>/admin/login`, cámbiela y active su aplicación de códigos (segundo paso).

## 4. Conectar Kapso

En el panel de Kapso (configuración del proyecto):
- Agregue un webhook de proyecto hacia: `https://<NOVA_DOMINIO>/webhooks/kapso/proyecto`
- Versión: `v2`
- Secreto: el mismo valor que `KAPSO_WEBHOOK_SECRET`
- Eventos:
  - `whatsapp.phone_number.created`
  - `whatsapp.phone_number.disconnected`
  - `whatsapp.phone_number.deleted`
  - `whatsapp.phone_number.offboarded`
  - `whatsapp.phone_number.reconnected`

## 5. Actualizar o volver a una versión anterior

- Antes de actualizar, genere una copia de seguridad (ver sección 6).
- Actualizar: descargue la nueva versión y ejecute:
  ```bash
  docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml up -d --build
  ```
- Volver atrás: vuelva al código anterior y repita el comando (o restaure la copia de la sección 6 si hubo cambios de base de datos).

## 6. Copias de seguridad

- Crear copia manual (incluye base del ARM, base de Nova, archivos del ARM y archivos de Nova):
  ```bash
  docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml exec trabajos npm run respaldar
  ```
- Comprobar la última copia en bases temporales:
  ```bash
  docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml exec trabajos npm run respaldar -- --comprobar
  ```
- Copia externa: defina `RESPALDO_EXTERNO_COMANDO` en `despliegue/.env` (recibe la carpeta de la copia como único argumento, por ejemplo un script con `rclone copy`).

## 7. Restaurar una copia de seguridad

1. Vea las copias que tiene:
   ```bash
   docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml exec trabajos ls local/backups
   ```
2. Detenga lo que escribe en las bases. Postgres queda encendido:
   ```bash
   docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml stop arm nova trabajos
   ```
3. Revise la copia (cambie el nombre por el suyo). Este paso no cambia nada:
   ```bash
   docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml run --rm --build restaurar auto-AAAAMMDD-HHMMSS
   ```
4. Restaure las dos bases y los archivos del ARM y de Nova:
   ```bash
   docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml run --rm restaurar auto-AAAAMMDD-HHMMSS --confirmar
   ```
   Por dentro usa `pg_restore` en bases nuevas, compara sus filas y recién entonces las cambia. Las bases anteriores quedan guardadas como `nova_antes_<fecha>` y `nova_agente_antes_<fecha>`. Los archivos actuales no se borran.
5. Vuelva a levantar todo:
   ```bash
   docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml up -d
   ```
6. Cuando compruebe que todo está bien, borre las bases guardadas, una por comando:
   ```bash
   docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml exec postgres dropdb -U postgres nova_antes_FECHA
   ```

## 8. Qué mirar si algo falla

```bash
docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml ps
docker compose --env-file despliegue/.env -f despliegue/docker-compose.yml logs --tail=100 arm nova trabajos
```
