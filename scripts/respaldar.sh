#!/usr/bin/env bash
# Copias de seguridad del ARM (base de datos + archivos en local/storage).
# Uso:
#   npm run respaldar                crea una copia nueva y aplica retención (7 diarias + 4 semanales)
#   npm run respaldar -- --comprobar restaura la última copia en una base temporal y verifica filas
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
DIR="${RESPALDO_DIR:-$RAIZ/local/backups}"
DB_URL="${DATABASE_URL:-postgresql://localhost:5432/nova}"
STORAGE_DIR="${STORAGE_DIR:-$RAIZ/local/storage}"
NOVA_STORAGE_DIR="${NOVA_STORAGE_DIR:-}"
# shellcheck source=scripts/pg-url.sh
. "$RAIZ/scripts/pg-url.sh"

mkdir -p "$DIR"
chmod 700 "$DIR" 2>/dev/null || true

# --- Modo comprobación ---
if [ "${1:-}" = "--comprobar" ]; then
  ULTIMA="$(find "$DIR" -maxdepth 1 -mindepth 1 -type d -exec basename {} \; | grep -E '^auto-[0-9]{8}-[0-9]{6}$' | sort -r | head -n 1 || true)"
  if [ -z "$ULTIMA" ]; then
    echo "No se encontró ninguna copia en $DIR." >&2
    exit 1
  fi
  RUTA="$DIR/$ULTIMA"
  if [ ! -f "$RUTA/base.dump" ] || [ ! -f "$RUTA/conteos.txt" ]; then
    echo "La copia $ULTIMA está incompleta." >&2
    exit 1
  fi
  URL_NOVA="${NOVA_DATABASE_URL:-$DB_URL}" # sin URL propia, la de Nova se revisa en el mismo servidor
  BD_TMP="nova_respaldo_check_$$"
  BD_NOVA_TMP="nova_ag_respaldo_check_$$"
  limpiar_check() {
    con_base "$DB_URL" postgres dropdb --if-exists --force "$BD_TMP" >/dev/null 2>&1 || true
    con_base "$URL_NOVA" postgres dropdb --if-exists --force "$BD_NOVA_TMP" >/dev/null 2>&1 || true
  }
  trap limpiar_check EXIT
  # Restaura un .dump en una base temporal y compara sus conteos.
  comprobar() { # url, base temporal, dump, conteos, etiqueta
    local fallos=0 tabla esperado actual
    con_base "$1" postgres createdb "$2"
    con_base "$1" "$2" pg_restore --no-owner --no-privileges --exit-on-error -d "$2" "$3" >/dev/null
    while IFS='=' read -r tabla esperado; do
      [ -z "$tabla" ] && continue
      actual="$(con_base "$1" "$2" psql -XAt -c "select count(*) from \"$tabla\";" </dev/null 2>/dev/null || echo "-1")"
      if [ "$actual" != "$esperado" ]; then
        echo "FALLO $5$tabla: esperado=$esperado actual=$actual" >&2
        fallos=$((fallos + 1))
      fi
    done < "$4"
    if [ "$fallos" -gt 0 ]; then
      echo "Comprobación fallida para $ULTIMA ($fallos diferencias)." >&2
      exit 1
    fi
  }
  comprobar "$DB_URL" "$BD_TMP" "$RUTA/base.dump" "$RUTA/conteos.txt" ""
  if [ -f "$RUTA/nova.dump" ] && [ -f "$RUTA/conteos_nova.txt" ]; then
    comprobar "$URL_NOVA" "$BD_NOVA_TMP" "$RUTA/nova.dump" "$RUTA/conteos_nova.txt" "nova."
  fi
  echo "OK copia $ULTIMA verificada."
  exit 0
fi

# --- Bloqueo exclusivo con mkdir (si tiene > 6 horas, se considera obsoleto) ---
BLOQUEO="$DIR/.bloqueo"
if ! mkdir "$BLOQUEO" 2>/dev/null; then
  ahora_s="$(date +%s)"
  mtime_s="$(stat -f %m "$BLOQUEO" 2>/dev/null || stat -c %Y "$BLOQUEO" 2>/dev/null || echo "$ahora_s")"
  if [ $((ahora_s - mtime_s)) -gt 21600 ]; then
    rmdir "$BLOQUEO" 2>/dev/null || rm -rf "$BLOQUEO"
    mkdir "$BLOQUEO"
  else
    echo "Ya hay una copia de seguridad en curso." >&2
    exit 0
  fi
fi

PARCIAL="$DIR/.parcial-$$"
limpiar() {
  rm -rf "$PARCIAL" 2>/dev/null || true
  rmdir "$BLOQUEO" 2>/dev/null || true
}
trap limpiar EXIT

# --- Comprobar espacio libre: mínimo 3 veces (base + storage) ---
DB_BYTES="$(con_url "$DB_URL" psql -XAt -c "select pg_database_size(current_database());" 2>/dev/null || echo "0")"
STORAGE_KB=0
if [ -d "$STORAGE_DIR" ]; then
  STORAGE_KB="$(du -sk "$STORAGE_DIR" | awk '{print $1}')"
fi
if [ -n "$NOVA_STORAGE_DIR" ] && [ -d "$NOVA_STORAGE_DIR" ]; then
  NOVA_STORAGE_KB="$(du -sk "$NOVA_STORAGE_DIR" | awk '{print $1}')"
  STORAGE_KB=$((STORAGE_KB + NOVA_STORAGE_KB))
fi
STORAGE_BYTES=$((STORAGE_KB * 1024))
REQUERIDO_BYTES=$(( (DB_BYTES + STORAGE_BYTES) * 3 ))
if [ -n "${RESPALDO_MIN_BYTES_PRUEBA:-}" ]; then
  REQUERIDO_BYTES="$RESPALDO_MIN_BYTES_PRUEBA"
fi
LIBRE_KB="$(df -Pk "$DIR" | awk 'NR==2 {print $4}')"
LIBRE_BYTES=$((LIBRE_KB * 1024))

if [ "$LIBRE_BYTES" -lt "$REQUERIDO_BYTES" ]; then
  echo "Espacio libre insuficiente para crear la copia (libre: ${LIBRE_BYTES} B, requerido: ${REQUERIDO_BYTES} B). No se borraron copias anteriores." >&2
  exit 1
fi

# --- Escribir en carpeta temporal y renombrar al final ---
mkdir -p "$PARCIAL"
chmod 700 "$PARCIAL"

con_url "$DB_URL" pg_dump -Fc > "$PARCIAL/base.dump"
chmod 600 "$PARCIAL/base.dump"

if [ -n "${NOVA_DATABASE_URL:-}" ]; then
  con_url "$NOVA_DATABASE_URL" pg_dump -Fc > "$PARCIAL/nova.dump"
  chmod 600 "$PARCIAL/nova.dump"
  {
    for tabla in tenants customers conversations inbox_messages outbox_messages; do
      n="$(con_url "$NOVA_DATABASE_URL" psql -XAt -c "select count(*) from \"$tabla\";")"
      echo "${tabla}=${n}"
    done
  } > "$PARCIAL/conteos_nova.txt"
  chmod 600 "$PARCIAL/conteos_nova.txt"
fi

if [ -d "$STORAGE_DIR" ]; then
  tar -cf "$PARCIAL/storage.tar" -C "$(dirname "$STORAGE_DIR")" "$(basename "$STORAGE_DIR")"
  chmod 600 "$PARCIAL/storage.tar"
fi

if [ -n "$NOVA_STORAGE_DIR" ] && [ -d "$NOVA_STORAGE_DIR" ]; then
  tar -cf "$PARCIAL/nova_storage.tar" -C "$(dirname "$NOVA_STORAGE_DIR")" "$(basename "$NOVA_STORAGE_DIR")"
  chmod 600 "$PARCIAL/nova_storage.tar"
fi

{
  for tabla in pedidos ventas productos comprobantes; do
    n="$(con_url "$DB_URL" psql -XAt -c "select count(*) from \"$tabla\";")"
    echo "${tabla}=${n}"
  done
} > "$PARCIAL/conteos.txt"
chmod 600 "$PARCIAL/conteos.txt"

NOMBRE="auto-$(date +%Y%m%d-%H%M%S)"
FINAL="$DIR/$NOMBRE"
# Evitar colisión si se corre dos veces en el mismo segundo
if [ -e "$FINAL" ]; then
  sleep 1
  NOMBRE="auto-$(date +%Y%m%d-%H%M%S)"
  FINAL="$DIR/$NOMBRE"
fi
mv "$PARCIAL" "$FINAL"
chmod 700 "$FINAL"

# --- Retención: 7 diarias + 4 semanales. Solo toca carpetas ^auto-[0-9]{8}-[0-9]{6}$ ---
node -e '
const fs = require("node:fs");
const path = require("node:path");
const dir = process.argv[1];
const re = /^auto-(\d{4})(\d{2})(\d{2})-(\d{6})$/;
const items = fs.readdirSync(dir)
  .filter((n) => re.test(n) && fs.statSync(path.join(dir, n)).isDirectory())
  .sort()
  .reverse();

const conservar = new Set();
const dias = new Set();
const semanas = new Set();

function claveSemana(y, m, d) {
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((dt - yearStart) / 86400000) + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

for (const n of items) {
  const [, y, m, d] = re.exec(n);
  const dia = `${y}${m}${d}`;
  if (dias.size < 7 && !dias.has(dia)) {
    dias.add(dia);
    conservar.add(n);
  }
}

for (const n of items) {
  if (conservar.has(n)) continue;
  const [, y, m, d] = re.exec(n);
  const sem = claveSemana(y, m, d);
  if (semanas.size < 4 && !semanas.has(sem)) {
    semanas.add(sem);
    conservar.add(n);
  }
}

for (const n of items) {
  if (!conservar.has(n)) {
    fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  }
}
' "$DIR"

if [ -n "${RESPALDO_EXTERNO_COMANDO:-}" ]; then
  $RESPALDO_EXTERNO_COMANDO "$FINAL"
fi

echo "Copia creada: $NOMBRE"
