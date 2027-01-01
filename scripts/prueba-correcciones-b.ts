/**
 * Pruebas de regresión para el bloque B de CORRECCIONES.md (B1–B5).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import * as plataforma from "../arm/src/models/plataforma";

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
  const uniq = `corrb_${Date.now()}`;

  // B1: límite atómico en intentos_acceso bajo concurrencia y uso en TOTP
  await caso("B1: consumirIntentoAcceso bloquea concurrencia (5/min) y protege TOTP", async () => {
    const fn = (plataforma as Record<string, unknown>).consumirIntentoAcceso as
      | ((clave: string, maxMin: number, maxHora: number) => Promise<boolean>)
      | undefined;
    assert.equal(typeof fn, "function", "Falta consumirIntentoAcceso en models/plataforma");

    const clave = `admin_totp:${uniq}`;
    const resultados = await Promise.all(
      Array.from({ length: 10 }, () => fn!(clave, 5, 20)),
    );
    const permitidos = resultados.filter(Boolean).length;
    assert.equal(permitidos, 5, `Deben pasar exactamente 5 intentos concurrentes, pasaron ${permitidos}`);

    const accesoSrc = readFileSync("arm/src/controllers/admin/acceso.ts", "utf8");
    assert.ok(
      accesoSrc.includes("admin_totp:"),
      "verificarSegundoPasoAdmin debe limitar con clave admin_totp:<id>",
    );
    assert.ok(
      accesoSrc.includes("consumirIntentoAcceso"),
      "entrarAdmin y verificarSegundoPasoAdmin deben usar consumirIntentoAcceso",
    );
  });

  // B2: cambiarClavePrimerAcceso solo permite si debeCambiarClave === true
  await caso("B2: cambiarClavePrimerAcceso exige debeCambiarClave", async () => {
    const accesoSrc = readFileSync("arm/src/controllers/admin/acceso.ts", "utf8");
    const idxFn = accesoSrc.indexOf("export async function cambiarClavePrimerAcceso");
    const idxNext = accesoSrc.indexOf("function generarRespaldos");
    assert.ok(idxFn >= 0 && idxNext > idxFn);
    const cuerpo = accesoSrc.slice(idxFn, idxNext);
    assert.ok(
      cuerpo.includes("debeCambiarClave") && cuerpo.includes("/admin/segundo-paso"),
      "cambiarClavePrimerAcceso debe comprobar s.debeCambiarClave y redirigir a /admin/segundo-paso",
    );
  });

  // B3: anularCobro restaura venceAnterior y planAnterior, nunca null salvo previo null
  await caso("B3: anularCobro restaura vencimiento y plan anteriores (y nunca deja null gratis)", async () => {
    const alta = await crearNegocioYCuenta({
      nombreNegocio: `Cobro B3 ${uniq}`,
      rubro: "Tienda",
      nombre: "Ana",
      email: `b3_${uniq}@ejemplo.bo`,
      clave: "clave-prueba-b3-12345",
      plan: "prueba",
    });
    assert.equal(alta.ok, true);
    if (!alta.ok) return;
    const tid = alta.tenantId;

    await plataforma.cambiarPlanNegocio(tid, "prueba", "admin@test.bo", "2026-01-15");

    // 1) Cobro único → anular debe volver a 2026-01-15 y plan prueba
    const c1 = await plataforma.registrarCobro({
      tenantId: tid,
      planId: "basico",
      montoBs: 199,
      metodo: "qr",
      referencia: "QR-1",
      desde: "2026-01-15",
      hasta: "2026-02-15",
      idempotencia: randomUUID(),
      registradoPor: "admin@test.bo",
    });
    assert.equal(c1.venceEn, "2026-02-15");

    const an1 = await plataforma.anularCobro(c1.cobroId, "Error de carga", "admin@test.bo");
    assert.equal(an1.venceEn, "2026-01-15", `Esperaba 2026-01-15, obtuvo ${an1.venceEn}`);
    const sus1 = await plataforma.leerSuscripcion(tid);
    assert.equal(sus1.venceEn, "2026-01-15");
    assert.equal(sus1.planId, "prueba");

    // 2) Dos cobros vigentes → anular el mayor restaura el del otro cobro vigente
    const c2 = await plataforma.registrarCobro({
      tenantId: tid,
      planId: "basico",
      montoBs: 199,
      metodo: "qr",
      referencia: "QR-2",
      desde: "2026-01-15",
      hasta: "2026-02-15",
      idempotencia: randomUUID(),
      registradoPor: "admin@test.bo",
    });
    const c3 = await plataforma.registrarCobro({
      tenantId: tid,
      planId: "pro",
      montoBs: 499,
      metodo: "qr",
      referencia: "QR-3",
      desde: "2026-02-15",
      hasta: "2026-03-15",
      idempotencia: randomUUID(),
      registradoPor: "admin@test.bo",
    });
    await plataforma.anularCobro(c3.cobroId, "Duplicado", "admin@test.bo");
    const sus2 = await plataforma.leerSuscripcion(tid);
    assert.equal(sus2.venceEn, "2026-02-15");
    assert.equal(sus2.planId, "basico");
    assert.ok(c2.cobroId > 0);

    // 3) Cobro sin auditoría previa (histórico) → anular deja venceEn = hoyLaPaz(), nunca null
    await db
      .delete(schema.auditoriaPlataforma)
      .where(eq(schema.auditoriaPlataforma.tenantId, tid));
    await plataforma.anularCobro(c2.cobroId, "Reembolso", "admin@test.bo");
    const sus3 = await plataforma.leerSuscripcion(tid);
    assert.equal(sus3.venceEn, plataforma.hoyLaPaz());
    assert.equal(sus3.planId, "basico");

    // 4) anularCobroAdmin llama a intentarSincronizarAhora
    const accSrc = readFileSync("arm/src/controllers/admin/acciones.ts", "utf8");
    const iAn = accSrc.indexOf("export async function anularCobroAdmin");
    const iSig = accSrc.indexOf("export async function actualizarPlanAdmin");
    assert.ok(
      accSrc.slice(iAn, iSig).includes("intentarSincronizarAhora"),
      "anularCobroAdmin debe llamar a intentarSincronizarAhora",
    );
  });

  // B4: gracia de 5 días completos (vence 01/03 -> activo el 06/03 -> suspendido el 07/03)
  await caso("B4: gracia de 5 días completos (01/03 activo el 06/03, suspendido el 07/03)", async () => {
    const alta = await crearNegocioYCuenta({
      nombreNegocio: `Gracia B4 ${uniq}`,
      rubro: "Tienda",
      nombre: "Luis",
      email: `b4_${uniq}@ejemplo.bo`,
      clave: "clave-prueba-b4-12345",
      plan: "basico",
    });
    assert.equal(alta.ok, true);
    if (!alta.ok) return;
    const tid = alta.tenantId;

    await plataforma.cambiarPlanNegocio(tid, "basico", "admin@test.bo", "2026-03-01");

    // 06/03 12:00 La Paz (16:00 UTC): día 5 de gracia → NO debe suspenderse
    const susp6 = await plataforma.revisarVencimientos(new Date("2026-03-06T16:00:00Z"));
    assert.ok(!susp6.includes(tid), "No debe suspenderse el 06/03 (día 5 de gracia)");
    assert.equal((await plataforma.leerSuscripcion(tid)).servicio, "activo");

    // 07/03 12:00 La Paz (16:00 UTC): día 6 → SÍ debe suspenderse
    const susp7 = await plataforma.revisarVencimientos(new Date("2026-03-07T16:00:00Z"));
    assert.ok(susp7.includes(tid), "Debe suspenderse el 07/03 tras 5 días completos de gracia");
    assert.equal((await plataforma.leerSuscripcion(tid)).servicio, "suspendido");
  });

  // B5: reactivar negocio vencido exige nueva fecha y evita re-suspensión inmediata
  await caso("B5: reactivar negocio vencido exige nueva fecha válida", async () => {
    const alta = await crearNegocioYCuenta({
      nombreNegocio: `Reactivar B5 ${uniq}`,
      rubro: "Tienda",
      nombre: "Marta",
      email: `b5_${uniq}@ejemplo.bo`,
      clave: "clave-prueba-b5-12345",
      plan: "basico",
    });
    assert.equal(alta.ok, true);
    if (!alta.ok) return;
    const tid = alta.tenantId;

    await plataforma.cambiarPlanNegocio(tid, "basico", "admin@test.bo", "2026-03-01");
    await plataforma.cambiarServicioNegocio(tid, "suspendido", "pago_vencido", "sistema");

    const reactivarFn = (plataforma as Record<string, unknown>).reactivarNegocio as
      | ((tenantId: string, quien: string, nuevoVenceEn?: string | null, ahora?: Date) => Promise<void>)
      | undefined;
    assert.equal(typeof reactivarFn, "function", "Falta reactivarNegocio en models/plataforma");

    const ahora = new Date("2026-03-10T16:00:00Z");
    await assert.rejects(
      () => reactivarFn!(tid, "admin@test.bo", null, ahora),
      /fecha/i,
      "Reactivar negocio vencido sin fecha nueva debe fallar",
    );

    await reactivarFn!(tid, "admin@test.bo", "2026-03-17", ahora);
    const sus = await plataforma.leerSuscripcion(tid);
    assert.equal(sus.servicio, "activo");
    assert.equal(sus.venceEn, "2026-03-17");

    // El siguiente repaso de vencimientos NO lo vuelve a suspender
    const susp = await plataforma.revisarVencimientos(ahora);
    assert.ok(!susp.includes(tid), "No debe volver a suspenderse tras reactivar con nueva fecha");
  });

  if (mal > 0) {
    console.error(`\n${mal} prueba(s) del bloque B fallaron.`);
    process.exit(1);
  }
  console.log("\nTodas las pruebas del bloque B pasaron.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
