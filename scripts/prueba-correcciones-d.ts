/**
 * Pruebas de regresión para el bloque D de CORRECCIONES.md (D2, D6, D7 ARM, D8).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { registrarCobro } from "../arm/src/models/plataforma";
import { sincronizarNegocios } from "../arm/src/casos-de-uso/sincronizar-agente";
import { estadoPantallaAgente } from "../arm/src/casos-de-uso/mi-agente";
import { cargarCobrosAdmin, cargarInicioAdmin, cargarSistemaAdmin } from "../arm/src/controllers/admin/datos";

let mal = 0;
async function caso(nombre: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`✅ ${nombre}`);
  } catch (err) {
    mal++;
    console.log(`❌ ${nombre}:`, err instanceof Error ? err.message : err);
  }
}

async function main() {
  const uniq = `corrd_${Date.now()}`;

  // D2: sincronizarNegocios NO debe tocar `actualizado` al fallar ni al reservar
  await caso("D2: fallo de sincronización conserva `actualizado` para disparar alerta >10 min", async () => {
    const alta = await crearNegocioYCuenta({
      nombreNegocio: `Sync D2 ${uniq}`,
      rubro: "Tienda",
      nombre: "Eva",
      email: `d2_${uniq}@ejemplo.bo`,
      clave: "clave-prueba-d2-12345",
      plan: "prueba",
    });
    assert.equal(alta.ok, true);
    if (!alta.ok) return;
    const tid = alta.tenantId;

    const hace15Min = new Date(Date.now() - 15 * 60_000);
    await db
      .update(schema.suscripciones)
      .set({ version: 2, versionEnviada: 1, proximoEnvioEn: new Date(0), actualizado: hace15Min })
      .where(eq(schema.suscripciones.tenantId, tid));

    const fetchFallo: typeof fetch = async () => new Response("err", { status: 500 });
    await sincronizarNegocios({
      soloTenantId: tid,
      agenteUrl: "http://nova.inexistente.test",
      agenteSecreto: "secreto-d2-32-caracteres-ok-1234",
      fetchFn: fetchFallo,
    });

    const [sus] = await db
      .select({ actualizado: schema.suscripciones.actualizado, intentos: schema.suscripciones.intentos })
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.tenantId, tid));
    assert.ok(sus && sus.intentos >= 1);
    const diffMs = Math.abs(sus.actualizado.getTime() - hace15Min.getTime());
    assert.ok(
      diffMs < 2_000,
      `actualizado no debe reiniciarse al fallar (diferencia ${diffMs} ms)`,
    );
  });

  // D6: --arm-danger, --arm-danger-soft, --arm-danger-ink, --arm-control definidos en :root
  await caso("D6: variables de color (--arm-danger, --arm-control, etc.) definidas en :root", async () => {
    const css = readFileSync("arm/src/app/globals.css", "utf8");
    const m = css.match(/:root\s*\{([\s\S]*?)\}/);
    assert.ok(m, "Falta bloque :root en globals.css");
    const rootBlock = m![1];
    for (const v of [
      "--arm-danger:",
      "--arm-danger-soft:",
      "--arm-danger-ink:",
      "--arm-control:",
      "--arm-brand-soft-ink:",
    ]) {
      assert.ok(rootBlock.includes(v), `Falta ${v} en :root de globals.css`);
    }
  });

  // D7: no afirmar estado desconocido cuando Nova no responde
  await caso("D7: /admin alerta alta sin Nova, /admin/sistema devuelve null, Mi agente muestra sin_datos", async () => {
    const prevUrl = process.env.AGENTE_URL;
    const prevSec = process.env.AGENTE_SECRETO;
    process.env.AGENTE_URL = "";
    process.env.AGENTE_SECRETO = "";
    try {
      const inicio = await cargarInicioAdmin();
      assert.equal(inicio.novaDisponible, false);
      assert.ok(
        inicio.alertas.some((a) => a.severidad === "alta" && /No se pudo revisar el agente/i.test(a.motivo)),
        "cargarInicioAdmin debe emitir alerta alta 'No se pudo revisar el agente' cuando Nova no responde",
      );

      const sistema = await cargarSistemaAdmin();
      assert.equal(sistema.plataformaPausada, null, "plataformaPausada debe ser null sin datos de Nova");
    } finally {
      if (prevUrl !== undefined) process.env.AGENTE_URL = prevUrl;
      if (prevSec !== undefined) process.env.AGENTE_SECRETO = prevSec;
    }

    const est = estadoPantallaAgente({
      servicio: "activo",
      productosVisibles: 5,
      canalEstado: "desconocido",
      agenteEncendido: true,
      agenteNombre: "Sofía",
      numeroVisible: null,
    });
    assert.equal(est.tipo, "sin_datos");
    assert.ok(est.frase.includes("No pudimos consultar el estado"));
    assert.equal(est.boton, "Reintentar");
  });

  // D8: total del mes en Cobros coincide con Inicio (SQL en America/La_Paz, no solo últimos 100)
  await caso("D8: totalMes en cargarCobrosAdmin coincide con SQL en America/La_Paz", async () => {
    const alta = await crearNegocioYCuenta({
      nombreNegocio: `Cobros D8 ${uniq}`,
      rubro: "Tienda",
      nombre: "Hugo",
      email: `d8_${uniq}@ejemplo.bo`,
      clave: "clave-prueba-d8-12345",
      plan: "basico",
    });
    assert.equal(alta.ok, true);
    if (!alta.ok) return;

    await registrarCobro({
      tenantId: alta.tenantId,
      planId: "basico",
      montoBs: 199,
      metodo: "qr",
      referencia: "D8-1",
      desde: "2026-01-01",
      hasta: "2026-02-01",
      idempotencia: randomUUID(),
      registradoPor: "admin@test.bo",
    });

    const [inicio, cobros] = await Promise.all([cargarInicioAdmin(), cargarCobrosAdmin()]);
    assert.equal(cobros.totalMes, inicio.kpis.cobradoMesBs);

    // Verificar también que cargarCobrosAdmin usa SQL con America/La_Paz y no filtra solo los 100
    const datosSrc = readFileSync("arm/src/controllers/admin/datos.ts", "utf8");
    const iCob = datosSrc.indexOf("export async function cargarCobrosAdmin");
    const iSis = datosSrc.indexOf("export async function cargarSistemaAdmin");
    const bloqueCob = datosSrc.slice(iCob, iSis);
    assert.ok(
      !bloqueCob.includes("toISOString().slice(0, 7)"),
      "cargarCobrosAdmin no debe filtrar por UTC sobre los últimos 100 cobros",
    );
    assert.ok(
      bloqueCob.includes("America/La_Paz") || bloqueCob.includes("totalCobradoMesLaPaz"),
      "cargarCobrosAdmin debe usar la misma consulta SQL en America/La_Paz que Inicio",
    );
  });

  if (mal > 0) {
    console.error(`\n${mal} prueba(s) del bloque D fallaron.`);
    process.exit(1);
  }
  console.log("\nTodas las pruebas del bloque D pasaron.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
