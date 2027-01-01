# Copias de seguridad del ARM

> **Advertencia importante:** una copia guardada en el mismo disco **no protege si el disco se rompe, se pierde o se roba el equipo**. Copie periódicamente la carpeta de respaldos a un disco externo o almacenamiento en la nube.

## Dónde quedan las copias

Por defecto se guardan en `local/backups/` (o en la carpeta indicada en `RESPALDO_DIR` en `.env.local`), cada una en una subcarpeta con fecha y hora:

```text
auto-AAAAMMDD-HHMMSS/
  base.dump      # copia completa de Postgres (formato personalizado pg_dump -Fc)
  storage.tar    # fotos de productos y comprobantes (local/storage)
  conteos.txt    # número de filas de pedidos, ventas, productos y comprobantes
```

El proceso de envío de avisos (`npm run eventos:enviar`) crea una copia automática cuando la última tiene más de 24 horas. Para apagarla, ponga `RESPALDO_AUTOMATICO=0` en `.env.local`.

El guion conserva automáticamente **7 copias diarias** y **4 copias semanales**, y comprueba que haya espacio libre suficiente (3 veces el tamaño de la base y archivos) antes de empezar. Si falta espacio, avisa y **no borra** copias anteriores.

## Cómo crear y comprobar una copia a mano

```bash
# Crear una copia ahora
npm run respaldar

# Comprobar que la última copia se puede restaurar (usa una base temporal y la borra)
npm run respaldar -- --comprobar
```

## Cómo restaurar una copia

1. Detenga el ARM y el proceso de avisos.
2. Restaure la base en una base limpia o sobre la base destino:

```bash
pg_restore --clean --if-exists --no-owner --no-privileges -d "$DATABASE_URL" local/backups/auto-AAAAMMDD-HHMMSS/base.dump
```

3. Si necesita restaurar también las fotos y comprobantes:

```bash
tar -xf local/backups/auto-AAAAMMDD-HHMMSS/storage.tar -C local
```

4. Vuelva a encender el sistema.
