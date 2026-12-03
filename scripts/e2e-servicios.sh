#!/bin/bash
# Levanta arm (puerto 3100) y agente (puerto 3200) como DOS aplicaciones Next y corre la prueba de punta a punta.
# Nova arranca con una DATABASE_URL del ARM inválida: si funciona, de verdad no necesita la base del negocio.
cd "$(dirname "$0")/.."
export ARM_SERVICE_KEY=$(openssl rand -hex 24)
export NOVA_SERVICE_KEY=$(openssl rand -hex 24)
LOG=${E2E_LOG_DIR:-/tmp}
DATABASE_URL_ARM="${DATABASE_URL:-}"

# ARM (arm): su base de datos real; sabe dónde está Nova.
(cd arm && NOVA_URL=http://localhost:3200 npx next dev -p 3100 > "$LOG/e2e-arm.log" 2>&1) &
# NOVA (agente): habla con el ARM por HTTP y NO tiene la base del ARM (URL inválida a propósito).
(cd agente && DATABASE_URL="postgresql://nadie:nada@127.0.0.1:1/no_existe" ARM_URL=http://localhost:3100 npx next dev -p 3200 > "$LOG/e2e-nova.log" 2>&1) &

esperar() { until curl -s -o /dev/null -m 3 "$1"; do sleep 2; done; }
esperar http://localhost:3100/panel/login
esperar http://localhost:3200/chat
# calentar rutas (primera compilación)
curl -s -o /dev/null -m 120 -X POST -H "authorization: Bearer $ARM_SERVICE_KEY" -H "x-tenant-id: demo" -H "content-type: application/json" -d '{}' http://localhost:3100/api/arm/v1/obtenerNegocio
curl -s -o /dev/null -m 120 -X POST -H "authorization: Bearer $NOVA_SERVICE_KEY" -H "x-tenant-id: demo" -H "content-type: application/json" -d '{}' http://localhost:3200/api/nova/v1/chat

FASE=con-nova npx tsx --env-file=.env.local scripts/prueba-e2e-servicios.ts; R1=$?
pkill -f "next dev -p 3200" 2>/dev/null; sleep 2
FASE=sin-nova npx tsx --env-file=.env.local scripts/prueba-e2e-servicios.ts; R2=$?
pkill -f "next dev -p 3100" 2>/dev/null
[ $R1 -eq 0 ] && [ $R2 -eq 0 ]
