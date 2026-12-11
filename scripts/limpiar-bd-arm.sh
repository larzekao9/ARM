#!/usr/bin/env bash
# Limpieza de la base LOCAL del ARM (negocios de prueba + tablas mastra_* viejas).
#
#   scripts/limpiar-bd-arm.sh                 -> SIMULACRO: borra dentro de una transacción y hace ROLLBACK (no cambia nada)
#   scripts/limpiar-bd-arm.sh --aplicar       -> respalda con pg_dump y luego borra de verdad (COMMIT)
#   scripts/limpiar-bd-arm.sh --todo          -> borra TODOS los negocios (también ElectroHogar)
#   scripts/limpiar-bd-arm.sh --con-mastra    -> además borra las tablas mastra_* de la base del ARM
#
# Borra SOLO negocios cuyo tenant_id empiece por: demo, tienda-politicas-, lmlkmklm- (y ferreteria-prueba)
# NUNCA borra electrohogar-santa-cruz-* (el negocio de ejemplo) ni ningún otro tenant.
# Solo funciona contra una base en localhost.
set -euo pipefail
cd "$(dirname "$0")/.."

APLICAR=0; MASTRA=0; TODO=0
for a in "$@"; do
  case "$a" in
    --aplicar) APLICAR=1 ;;
    --con-mastra) MASTRA=1 ;;
    --todo) TODO=1 ;;
    *) echo "Opción desconocida: $a"; exit 2 ;;
  esac
done

set -a; . ./.env.local; set +a
: "${DATABASE_URL:?Falta DATABASE_URL en .env.local}"
case "$DATABASE_URL" in
  *@localhost*|*//localhost*|*127.0.0.1*) ;;
  *) echo "DATABASE_URL no es local: me niego a borrar."; exit 1 ;;
esac

if [ "$APLICAR" = 1 ]; then
  mkdir -p local/backups
  RESPALDO="local/backups/arm-$(date +%Y%m%d-%H%M%S).sql"
  pg_dump "$DATABASE_URL" > "$RESPALDO"
  echo "Respaldo: $RESPALDO ($(wc -c < "$RESPALDO") bytes)"
  FIN="COMMIT;"
else
  echo "SIMULACRO (no cambia nada). Para aplicar: $0 --aplicar"
  FIN="ROLLBACK;"
fi

if [ "$TODO" = 1 ]; then
  FILTRO="true"
else
  FILTRO="(tenant_id LIKE 'demo%' OR tenant_id LIKE 'tienda-politicas-%' OR tenant_id LIKE 'lmlkmklm-%' OR tenant_id = 'ferreteria-prueba') AND tenant_id NOT LIKE 'electrohogar-%'"
fi
MASTRA_SQL=""
if [ "$MASTRA" = 1 ]; then
  MASTRA_SQL="
DO \$\$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'mastra\_%' LOOP
    EXECUTE format('DROP TABLE IF EXISTS %I CASCADE', t);
  END LOOP;
END \$\$;
SELECT 'tablas mastra_* que quedan' AS dato, count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'mastra\_%';"
fi

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<SQL
BEGIN;
SELECT 'negocios ANTES' AS dato, count(*) FROM negocios;

CREATE TEMP TABLE _borrar AS
  SELECT tenant_id FROM negocios
  WHERE ${FILTRO};
SELECT 'negocios a borrar' AS dato, count(*) FROM _borrar;

-- Borra por tenant_id en todas las tablas; reintenta hasta respetar el orden de las claves foráneas.
DO \$\$
DECLARE t text; pasada int;
BEGIN
  FOR pasada IN 1..12 LOOP
    FOR t IN SELECT table_name FROM information_schema.columns
             WHERE column_name='tenant_id' AND table_schema='public' AND table_name <> 'negocios' LOOP
      BEGIN
        EXECUTE format('DELETE FROM %I WHERE tenant_id IN (SELECT tenant_id FROM _borrar)', t);
      EXCEPTION WHEN foreign_key_violation THEN NULL;
      END;
    END LOOP;
  END LOOP;
  DELETE FROM negocios WHERE tenant_id IN (SELECT tenant_id FROM _borrar);  -- falla (y aborta todo) si quedó algo atado
END \$\$;

SELECT 'negocios DESPUÉS' AS dato, count(*) FROM negocios;
SELECT tenant_id, nombre FROM negocios ORDER BY 1;
${MASTRA_SQL}
${FIN}
SQL
