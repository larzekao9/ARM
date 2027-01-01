#!/usr/bin/env bash
# Todas las pruebas del ARM y de Nova sobre bases TEMPORALES. Nunca usa `nova` ni `nova_agente`.
#   bash plan-produccion/probar.sh          todo
#   bash plan-produccion/probar.sh arm|nova solo uno
set -uo pipefail
if [ $# -eq 0 ]; then # las dos mitades no dependen una de otra: a la vez
  A="$(mktemp)"; N="$(mktemp)"; bash "$0" arm >"$A" 2>&1 & PA=$!; bash "$0" nova >"$N" 2>&1 & PN=$!
  wait $PA; RA=$?; wait $PN; RN=$?; cat "$A" "$N"; rm -f "$A" "$N"; exit $((RA || RN))
fi
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"; NOVA="${AGENTE_DIR:-$RAIZ/../agente-fusion}"
QUE="${1:-todo}"; ID="np_prueba_$$"; MAL=0
borrar() { for s in arm nova; do dropdb --if-exists --force "${ID}_$s" >/dev/null 2>&1; done; }
trap borrar EXIT
paso() { local n="$1" l; shift; l="$(mktemp)"; if "$@" >"$l" 2>&1; then echo "OK    $n"; else echo "FALLO $n"; grep -E '❌|FAILED|[Ee]rror' "$l" | head -20 || true; tail -15 "$l"; MAL=1; fi; rm -f "$l"; }

if [ "$QUE" != nova ]; then
  cd "$RAIZ"
  bash plan-final/probar.sh || MAL=1
  createdb "${ID}_arm" || exit 1
  export DATABASE_URL="postgresql://localhost:5432/${ID}_arm" ALMACEN_DRIVER=local
  paso "arm: migrar" bash -c 'cd arm && npx drizzle-kit migrate'
  paso "arm: receta" npx tsx plan-produccion/referencia/prueba-receta.ts
  # Suites nuevas de este plan: se suman solas al existir en package.json.
  for t in plataforma admin sincronizar agente importador planes acciones correcciones-b correcciones-c correcciones-d correcciones-2 lista-real; do
    grep -q "\"prueba:$t\"" package.json && paso "arm: $t" npm run -s "prueba:$t"
  done
fi
if [ "$QUE" != arm ]; then
  cd "$NOVA"; createdb "${ID}_nova" || exit 1
  export DATABASE_URL="postgresql://$USER@localhost:5432/${ID}_nova" DATABASE_TEST_URL="postgresql://$USER@localhost:5432/${ID}_nova"
  paso "nova: migrar" uv run alembic upgrade head
  paso "nova: pruebas" uv run pytest -q --no-header
  paso "nova: tipos" uv run mypy
  paso "nova: estilo" uv run ruff check src tests
fi
[ "$MAL" = 0 ] && echo "TODO OK" || { echo "HAY FALLOS"; exit 1; }
