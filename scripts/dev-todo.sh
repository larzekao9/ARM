#!/usr/bin/env bash
# Levanta el ARM (3000) y el agente de WhatsApp (8000) juntos. Ctrl+C detiene los dos.
# Las claves viven en `.env.local` (ARM) y `.env` (agente), nunca en este script.
set -u
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
AGENTE_DIR="${AGENTE_DIR:-$RAIZ/../agente-fusion}"

if [ ! -d "$AGENTE_DIR" ]; then
  echo "No encuentro el agente en $AGENTE_DIR (defina AGENTE_DIR)"; exit 1
fi

pids=()
detener() { trap - INT TERM EXIT; kill "${pids[@]}" 2>/dev/null; wait 2>/dev/null; exit 0; }
trap detener INT TERM EXIT

echo "▶ ARM → http://localhost:3000"
(cd "$RAIZ" && npm run dev:arm) 2>&1 | sed -u 's/^/[arm]    /' &
pids+=($!)

echo -n "… esperando al ARM"
for _ in $(seq 1 60); do
  curl -s -o /dev/null http://localhost:3000/ && break
  echo -n "."; sleep 1
done
echo

echo "▶ Agente → http://localhost:8000"
(cd "$AGENTE_DIR" && env -u ANTHROPIC_BASE_URL -u ANTHROPIC_API_KEY uv run uvicorn nova.main:app --app-dir src --port 8000) 2>&1 | sed -u 's/^/[agente] /' &
pids+=($!)

echo "▶ Envío de avisos ARM → agente (cada 3 s)"
(cd "$RAIZ" && npm run -s eventos:enviar) 2>&1 | sed -u 's/^/[avisos]  /' &
pids+=($!)

wait
