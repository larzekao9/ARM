#!/usr/bin/env bash
# Corre tipos, estilo y todas las pruebas del ARM en paralelo sobre bases TEMPORALES.
# Nunca usa la base `nova`. Uso: bash plan-final/probar.sh
set -uo pipefail
cd "$(dirname "$0")/.."
PG="${PG_LOCAL:-postgresql://localhost:5432}"
ID="nova_prueba_$$"
LOGS="$(mktemp -d)"
borrar() { for s in t 1 2 3 4; do dropdb --if-exists "${ID}_$s" >/dev/null 2>&1; done; }
trap borrar EXIT

createdb "${ID}_t" || exit 1
if ! (cd arm && DATABASE_URL="$PG/${ID}_t" npx drizzle-kit migrate) >"$LOGS/migrar.log" 2>&1; then
  tail -20 "$LOGS/migrar.log"; exit 1
fi
for n in 1 2 3 4; do createdb -T "${ID}_t" "${ID}_$n" || exit 1; done

paso() { # nombre, comando…
  local nombre="$1"; shift
  if "$@" >"$LOGS/$nombre.log" 2>&1; then echo "OK    $nombre"; else echo "FALLO $nombre"; touch "$LOGS/fallo.$nombre"; fi
}
grupo() { # base, pruebas…
  local n="$1"; shift
  for t in "$@"; do paso "$t" env DATABASE_URL="$PG/${ID}_$n" ALMACEN_DRIVER=local npm run -s "prueba:$t"; done
}
extra=(); grep -q '"prueba:panel"' package.json && extra=(panel)
grep -q '"prueba:catalogo-carga"' package.json && extra+=(catalogo-carga)

(cd arm && npx next typegen) >"$LOGS/typegen.log" 2>&1 # sin esto, una copia nueva falla en tipos
paso tipos npx tsc --noEmit &
# Las que abren puertos van juntas y en fila.
grupo 1 api-arm eventos bandeja modificar-pedido &
grupo 2 fotos tienda provider frontera modulos ofertas catalogo-modulo inventario-modulo ${extra[@]+"${extra[@]}"} &
extra3=(); grep -q '"prueba:correcciones"' package.json && extra3=(correcciones)
grupo 3 ${extra3[@]+"${extra3[@]}"} pedidos-modulo ventas f2 f3 delivery registro-chat inventario &
grupo 4 entregas gestion consultas pagos cuentas configuracion excel roles &
wait

npx eslint arm/src >"$LOGS/estilo.log" 2>&1
echo "Estilo: $(grep -c ' error ' "$LOGS/estilo.log") errores (punto de partida: 13)"
if compgen -G "$LOGS/fallo.*" >/dev/null; then
  for f in "$LOGS"/fallo.*; do n="${f##*/fallo.}"; echo "── $n"; grep '❌' "$LOGS/$n.log" || tail -20 "$LOGS/$n.log"; done
  exit 1
fi
echo "TODO OK"
