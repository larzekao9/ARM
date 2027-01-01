#!/usr/bin/env bash
# Recorrido completo y revisión en navegador, con bases, copia y puertos temporales (3104, 8104, 18191, 18192).
#   bash plan-produccion/correr-e2e-y-nav.sh [carpeta de capturas]
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
NOVA="$(cd "${AGENTE_DIR:-$RAIZ/../agente-fusion}" && pwd)"
CAPTURAS="${1:-$(mktemp -d)}"
mkdir -p "$CAPTURAS"

for p in 3104 8104 18191 18192; do
  if lsof -nP -iTCP:$p -sTCP:LISTEN >/dev/null 2>&1; then echo "El puerto $p está ocupado."; exit 1; fi
done
ID="np_verif_$$"
COPIA="$(mktemp -d)"
PIDS=()

limpiar() {
  for p in "${PIDS[@]:-}"; do
    kill "$p" 2>/dev/null || true
  done
  sleep 1
  dropdb --if-exists --force "${ID}_arm" >/dev/null 2>&1 || true
  dropdb --if-exists --force "${ID}_nova" >/dev/null 2>&1 || true
  rm -rf "$COPIA" 2>/dev/null || true
}
trap limpiar EXIT

echo "=== 1. Bases temporales ==="
createdb "${ID}_arm"
createdb "${ID}_nova"
export DATABASE_URL="postgresql://localhost:5432/${ID}_arm"
export NOVA_DATABASE_URL="postgresql://$USER@localhost:5432/${ID}_nova"
export PANEL_SECRET="secreto-panel-e2e-de-32-caracteres-ok!"
export ADMIN_SECRET="secreto-admin-e2e-de-32-caracteres-ok!"
export AGENTE_SECRETO="secreto-agente-e2e-de-32-caracteres-ok"
export KAPSO_WEBHOOK_SECRET="secreto-kapso-wh-e2e-32-caracteres-ok"
export AGENTE_URL="http://127.0.0.1:8104"
export FAKE_KAPSO_URL="http://127.0.0.1:18192"
export ALMACEN_DRIVER="local"
export ARM_URL_PUBLICA="http://localhost:3104"

(cd "$RAIZ/arm" && npx drizzle-kit migrate >/dev/null)
(cd "$NOVA" && DATABASE_URL="$NOVA_DATABASE_URL" uv run alembic upgrade head >/dev/null)
echo "OK migraciones temporales"

echo "=== 2. Compilación limpia de ARM en copia temporal ==="
rsync -a --exclude node_modules --exclude .next --exclude .git --exclude local --exclude plan-final --exclude '.env*' "$RAIZ/" "$COPIA/"
cp -cR "$RAIZ/node_modules" "$COPIA/node_modules"
# Sin variables, como al construir la imagen: lo que se lea al compilar quedaría fijo.
(cd "$COPIA" && env -i PATH="$PATH" HOME="$HOME" NEXT_TELEMETRY_DISABLED=1 npm run build)
echo "OK compilación limpia"

echo "=== 3. Levantar dobles (18191/18192), Nova (8104) y ARM (3104) ==="
node "$RAIZ/plan-produccion/dobles-e2e.mjs" 18191 18192 >"$CAPTURAS/dobles.log" 2>&1 &
PIDS+=($!)

(
  cd "$NOVA"
  NOVA_ENV=production \
  DATABASE_URL="$NOVA_DATABASE_URL" \
  ARM_API_BASE_URL="http://127.0.0.1:3104" \
  ARM_EVENTS_SECRET="$AGENTE_SECRETO" \
  KAPSO_API_KEY="kapso-fake-key-e2e" \
  KAPSO_API_BASE_URL="http://127.0.0.1:18192" \
  KAPSO_WEBHOOK_SECRET="$KAPSO_WEBHOOK_SECRET" \
  ANTHROPIC_API_KEY="anthropic-fake-key-e2e" \
  ANTHROPIC_BASE_URL="http://127.0.0.1:18191" \
  NOVA_URL_PUBLICA="https://nova.test" \
  MEMORIA_VECTORIAL="false" \
  MESSAGE_WAIT_SECONDS="0" \
  OUTBOX_WORKER_SECONDS="0" \
  PYTHONPATH="$NOVA/src" \
  exec "$NOVA/.venv/bin/uvicorn" nova.main:app --host 127.0.0.1 --port 8104 --workers 1
) >"$CAPTURAS/nova.log" 2>&1 &
PIDS+=($!)

(
  cd "$COPIA/arm"
  NODE_ENV=production \
  DATABASE_URL="$DATABASE_URL" \
  PANEL_SECRET="$PANEL_SECRET" \
  ADMIN_SECRET="$ADMIN_SECRET" \
  AGENTE_URL="$AGENTE_URL" \
  AGENTE_SECRETO="$AGENTE_SECRETO" \
  ARM_URL_PUBLICA="$ARM_URL_PUBLICA" \
  ALMACEN_DRIVER=local \
  exec ../node_modules/.bin/next start -p 3104 -H 127.0.0.1
) >"$CAPTURAS/arm.log" 2>&1 &
PIDS+=($!)

for i in $(seq 1 40); do
  if curl -sf http://127.0.0.1:18191/health >/dev/null && \
     curl -sf http://127.0.0.1:8104/health >/dev/null && \
     curl -sf http://127.0.0.1:3104/api/salud >/dev/null; then
    break
  fi
  sleep 0.5
done
curl -sf http://127.0.0.1:8104/health >/dev/null || { echo "Nova no levantó"; tail -30 "$CAPTURAS/nova.log"; exit 1; }
curl -sf http://127.0.0.1:3104/api/salud >/dev/null || { echo "ARM no levantó"; tail -30 "$CAPTURAS/arm.log"; exit 1; }
echo "OK servicios en puertos temporales"

echo "=== 4. Recorrido E2E completo ==="
(cd "$RAIZ" && npx tsx plan-produccion/e2e.ts)

echo "=== 5. Sembrar admin, soporte, 1000 negocios y nombre largo para navegador ==="
COOKIES_JSON="$(cd "$RAIZ" && npx tsx -e '
import { db, schema } from "./arm/src/models/db";
import { crearCuentaAdmin, cambiarClaveAdmin, crearAccesoSoporte } from "./arm/src/models/plataforma";
import { crearTokenAdmin } from "./arm/src/controllers/admin/sesion";
import { crearToken, huellaDeClave } from "./arm/src/controllers/sesion";
import { eq } from "drizzle-orm";

async function run() {
  const adm = await crearCuentaAdmin("admin@verif.bo", "Admin Verif");
  if (!adm.ok) throw new Error(adm.error);
  const sv = await cambiarClaveAdmin(adm.id, "clave-super-segura-15+");
  await db.update(schema.cuentasAdmin).set({ totpConfirmadoEn: new Date() }).where(eq(schema.cuentasAdmin.id, adm.id));

  const [neg] = await db.select().from(schema.negocios).limit(1);
  const [cta] = await db.select().from(schema.cuentas).where(eq(schema.cuentas.tenantId, neg.tenantId));

  // Nombre largo de 80 caracteres + 1000 negocios
  const nombreLargo = "Distribuidora Internacional de Materiales de Construccion y Ferreteria Bolivia!!";
  const loteNeg = [{ tenantId: "neg-largo-80", nombre: nombreLargo, rubro: "Ferretería", plan: "basico", config: {} }];
  const loteSus = [{ tenantId: "neg-largo-80", planId: "basico", servicio: "activo", agenteEncendido: true }];
  for (let i = 1; i <= 1000; i++) {
    const tid = `neg-mil-${String(i).padStart(4, "0")}`;
    loteNeg.push({ tenantId: tid, nombre: `Negocio Prueba ${i}`, rubro: "Comercio", plan: "prueba", config: {} });
    loteSus.push({ tenantId: tid, planId: "prueba", servicio: "activo", agenteEncendido: false });
  }
  await db.insert(schema.negocios).values(loteNeg).onConflictDoNothing();
  await db.insert(schema.suscripciones).values(loteSus).onConflictDoNothing();

  const accSop = await crearAccesoSoporte(adm.id, "admin@verif.bo", neg.tenantId, "Revisando estado del agente en prueba visual");
  const adminCookie = crearTokenAdmin({ id: adm.id, sv, etapa: "ok" });
  const panelCookie = crearToken({ usuario: cta.email, tenantId: neg.tenantId, rol: "dueno" }, huellaDeClave(cta.claveHash));
  const soporteCookie = crearToken({ usuario: "admin@verif.bo", tenantId: neg.tenantId, rol: "soporte", accesoSoporteId: accSop.id }, accSop.id, 30 * 60 * 1000);
  console.log(JSON.stringify({ adminCookie, panelCookie, soporteCookie, tenantId: neg.tenantId }));
  process.exit(0);
}
run();
')"

export ADMIN_COOKIE="$(node -e 'console.log(JSON.parse(process.argv[1]).adminCookie)' "$COOKIES_JSON")"
export PANEL_COOKIE="$(node -e 'console.log(JSON.parse(process.argv[1]).panelCookie)' "$COOKIES_JSON")"
export SOPORTE_COOKIE="$(node -e 'console.log(JSON.parse(process.argv[1]).soporteCookie)' "$COOKIES_JSON")"
export ADMIN_TENANT="$(node -e 'console.log(JSON.parse(process.argv[1]).tenantId)' "$COOKIES_JSON")"
export ESPERAR_NOVA_OK="1"
export ESPERAR_MIL="1"

# Copia y latido recién hechos: la pantalla Sistema debe verlos.
mkdir -p "$COPIA/local/backups/auto-20270101-100000"; touch "$COPIA/local/backups/.trabajos-ok"
echo "=== 6. Revisión headless en navegador (contraste >= 4.5, 1000 negocios, soporte, importar, Nova ON) ==="
node "$RAIZ/plan-produccion/navegador.mjs" http://localhost:3104 "$CAPTURAS"

echo "=== 6a. Uso real de las pantallas, botón por botón ==="
mkdir -p "$COPIA/listas"
(cd "$RAIZ" && npx tsx -e '
import ExcelJS from "exceljs"; import { writeFileSync } from "node:fs"; import { LISTAS } from "./scripts/fixtures/listas";
(async () => { const d = process.argv[1];
  for (const [i, n] of [[0, "ferreteria"], [3, "dolares"]] as const) { const w = new ExcelJS.Workbook(); const h = w.addWorksheet("Lista"); LISTAS[i].filas.forEach((f) => h.addRow(f)); await w.xlsx.writeFile(d + "/" + n + ".xlsx"); }
  const w = new ExcelJS.Workbook(); const h = w.addWorksheet("Hoja1"); h.addRow(["PR_LLAVE", "CODIGO BARRAS", "DESCRIPCION", "TALLA", "PRECIO_LISTA_1", "PRECIO_PAGINA_W", "CLASIFICACION", "ACTIVO EN WEB SI/NO"]);
  [["S-1", "Sartén doble", 99000], ["S-2", "Zapatero", 50000], ["S-3", "Organizador", 74000], ["S-3", "Canguro antirrobo", 38000], ["S-4", "Tendedero", 30000], ["S-5", "Dispensador", 12000]].forEach(([c, n, p]) => h.addRow([c, c, n, null, p, p, "Hogar", "SI"])); await w.xlsx.writeFile(d + "/sistema.xlsx");
  writeFileSync(d + "/lista.csv", "Nombre;Precio;Stock\nCañería de cobre;15,50;4\n"); })();
' "$COPIA/listas")
node "$RAIZ/plan-produccion/usuario.mjs" http://localhost:3104 "$COPIA/listas" "$CAPTURAS" || FALLO_USUARIO=1

echo "=== 6b. Primer ingreso real a /admin ==="
CLAVE_TEMPORAL="$(cd "$RAIZ" && npx tsx scripts/admin-crear.ts ingreso@verif.bo "Ingreso Verif" | awk 'tolower($0) ~ /temporal/ {print $NF}')" \
  node "$RAIZ/plan-produccion/ingreso.mjs" http://localhost:3104 ingreso@verif.bo "$CAPTURAS"

echo "=== 7. Comprobar puertos del dueño 3000 y 8000 intactos ==="
echo "Puerto 3000: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/salud || echo DOWN)"
echo "Puerto 8000: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8000/health || echo DOWN)"
[ -z "${FALLO_USUARIO:-}" ] || { echo "HAY FALLOS DE USO"; exit 1; }
