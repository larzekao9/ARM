#!/usr/bin/env bash
# Restaura una copia hecha con `npm run respaldar`.
#   npm run restaurar -- auto-AAAAMMDD-HHMMSS               solo revisa; no cambia nada
#   npm run restaurar -- auto-AAAAMMDD-HHMMSS --confirmar   restaura
# No borra las bases actuales: las deja al lado como <base>_antes_<fecha>.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
DIR="${RESPALDO_DIR:-$RAIZ/local/backups}"
DB_URL="${DATABASE_URL:?Defina DATABASE_URL}"
NOVA_URL="${NOVA_DATABASE_URL:-}"
STORAGE_DIR="${STORAGE_DIR:-$RAIZ/local/storage}"
NOVA_STORAGE_DIR="${NOVA_STORAGE_DIR:-}"
# shellcheck source=scripts/pg-url.sh
. "$RAIZ/scripts/pg-url.sh"

fallar() { echo "$*" >&2; exit 1; }

COPIA=""; CONFIRMAR=0
for a in "$@"; do
  case "$a" in
    --confirmar) CONFIRMAR=1 ;;
    -*) fallar "Opción desconocida: $a" ;;
    *) COPIA="$a" ;;
  esac
done
[ -n "$COPIA" ] || fallar "Indique la copia. Ejemplo: npm run restaurar -- auto-20270101-030000"
if [ -d "$DIR/$COPIA" ]; then RUTA="$DIR/$COPIA"; elif [ -d "$COPIA" ]; then RUTA="$(cd "$COPIA" && pwd)"; else fallar "No existe la copia $COPIA en $DIR."; fi

# --- 1. Revisar todo antes de tocar nada ---
[ -f "$RUTA/base.dump" ] && [ -f "$RUTA/conteos.txt" ] || fallar "La copia está incompleta: falta la base del ARM."
pg_restore --list "$RUTA/base.dump" >/dev/null || fallar "La base del ARM de esta copia está dañada."
CON_NOVA=0
if [ -f "$RUTA/nova.dump" ]; then
  [ -n "$NOVA_URL" ] || fallar "La copia incluye Nova: defina NOVA_DATABASE_URL."
  [ -f "$RUTA/conteos_nova.txt" ] || fallar "La copia está incompleta: faltan los conteos de Nova."
  pg_restore --list "$RUTA/nova.dump" >/dev/null || fallar "La base de Nova de esta copia está dañada."
  CON_NOVA=1
elif [ -n "$NOVA_URL" ]; then
  fallar "La copia no incluye la base de Nova: restaurar solo el ARM las dejaría desparejas."
fi
revisar_archivos() { # tar, carpeta destino
  [ -f "$1" ] || return 0
  tar -tf "$1" >/dev/null || fallar "El archivo $(basename "$1") está dañado."
  mkdir -p "$2" 2>/dev/null || true
  [ -w "$2" ] || fallar "No se puede escribir en $2."
}
revisar_archivos "$RUTA/storage.tar" "$STORAGE_DIR"
if [ -f "$RUTA/nova_storage.tar" ]; then
  [ -n "$NOVA_STORAGE_DIR" ] || fallar "La copia incluye archivos de Nova: defina NOVA_STORAGE_DIR."
  revisar_archivos "$RUTA/nova_storage.tar" "$NOVA_STORAGE_DIR"
fi

BASE_ARM="$(nombre_base "$DB_URL")"
BASE_NOVA=""
[ "$CON_NOVA" = 0 ] || BASE_NOVA="$(nombre_base "$NOVA_URL")"

sin_conexiones() { # url, base
  local n
  n="$(con_base "$1" postgres psql -XAt -v ON_ERROR_STOP=1 -v b="$2" <<< "select count(*) from pg_stat_activity where datname = :'b';")"
  [ "$n" = 0 ] || fallar "La base $2 está en uso ($n conexiones). Detenga antes arm, nova y trabajos."
}

if [ "$CONFIRMAR" = 0 ]; then
  echo "Copia completa: $(basename "$RUTA"). Reemplazaría: $BASE_ARM${BASE_NOVA:+ y $BASE_NOVA}."
  echo "No se cambió nada. Para restaurar, repita el comando con --confirmar."
  exit 0
fi
sin_conexiones "$DB_URL" "$BASE_ARM"
[ "$CON_NOVA" = 0 ] || sin_conexiones "$NOVA_URL" "$BASE_NOVA"

# --- 2. Restaurar en bases nuevas y comprobar sus filas ---
SELLO="$(date +%Y%m%d%H%M%S)"
NUEVA_ARM="${BASE_ARM}_nueva_$SELLO"; NUEVA_NOVA="${BASE_NOVA}_nueva_$SELLO"
limpiar() {
  con_base "$DB_URL" postgres dropdb --if-exists --force "$NUEVA_ARM" >/dev/null 2>&1 || true
  [ "$CON_NOVA" = 0 ] || con_base "$NOVA_URL" postgres dropdb --if-exists --force "$NUEVA_NOVA" >/dev/null 2>&1 || true
}
trap limpiar EXIT
restaurar_base() { # url, base nueva, dump, conteos
  local tabla esperado actual
  con_base "$1" postgres createdb "$2"
  con_base "$1" "$2" pg_restore --no-owner --no-privileges --exit-on-error -d "$2" "$3"
  while IFS='=' read -r tabla esperado; do
    [ -z "$tabla" ] && continue
    actual="$(con_base "$1" "$2" psql -XAt -c "select count(*) from \"$tabla\";" </dev/null)"
    [ "$actual" = "$esperado" ] || fallar "La tabla $tabla no coincide (esperado $esperado, restaurado $actual). No se cambió nada."
  done < "$4"
}
restaurar_base "$DB_URL" "$NUEVA_ARM" "$RUTA/base.dump" "$RUTA/conteos.txt"
[ "$CON_NOVA" = 0 ] || restaurar_base "$NOVA_URL" "$NUEVA_NOVA" "$RUTA/nova.dump" "$RUTA/conteos_nova.txt"

# --- 3. Archivos: se agregan o reemplazan; nunca se borran los que ya están ---
extraer() { # tar, carpeta destino
  [ -f "$1" ] || return 0
  tar -xf "$1" -C "$2" --strip-components=1 --numeric-owner
}
extraer "$RUTA/storage.tar" "$STORAGE_DIR"
[ ! -f "$RUTA/nova_storage.tar" ] || extraer "$RUTA/nova_storage.tar" "$NOVA_STORAGE_DIR"

# --- 4. Cambiar las bases. Cada cambio es una sola transacción ---
existe_base() { [ "$(con_base "$1" postgres psql -XAt -v ON_ERROR_STOP=1 -v b="$2" <<< "select count(*) from pg_database where datname = :'b';")" = 1 ]; }
cambiar() { # url, base actual, base que entra, nombre para la que sale
  local sale=""
  if existe_base "$1" "$2"; then sale="ALTER DATABASE :\"a\" RENAME TO :\"v\";"; fi
  con_base "$1" postgres psql -Xq -v ON_ERROR_STOP=1 --single-transaction -v a="$2" -v n="$3" -v v="$4" \
    <<< "$sale ALTER DATABASE :\"n\" RENAME TO :\"a\";"
}
cambiar "$DB_URL" "$BASE_ARM" "$NUEVA_ARM" "${BASE_ARM}_antes_$SELLO"
if [ "$CON_NOVA" = 1 ] && ! cambiar "$NOVA_URL" "$BASE_NOVA" "$NUEVA_NOVA" "${BASE_NOVA}_antes_$SELLO"; then
  # Las dos o ninguna: se devuelve la del ARM.
  con_base "$DB_URL" postgres psql -Xq -v ON_ERROR_STOP=1 --single-transaction -v a="$BASE_ARM" -v n="$NUEVA_ARM" -v v="${BASE_ARM}_antes_$SELLO" \
    <<< "ALTER DATABASE :\"a\" RENAME TO :\"n\"; ALTER DATABASE :\"v\" RENAME TO :\"a\";"
  fallar "No se pudo cambiar la base de Nova. Las bases quedaron como estaban."
fi

echo "OK copia $(basename "$RUTA") restaurada."
echo "Las bases anteriores quedaron como ${BASE_ARM}_antes_$SELLO${BASE_NOVA:+ y ${BASE_NOVA}_antes_$SELLO}. Bórrelas cuando compruebe que todo está bien."
