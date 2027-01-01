/**
 * Pruebas de Fase 3 (ARM): vector credencial.md, sincronizarNegocios (repetida, desordenada,
 * Nova caído y recuperado, dos procesos a la vez, credencial renovada).
 */
import assert from "node:assert/strict";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { guardarDatosNegocio } from "../arm/src/models/negocio";
import { leerSuscripcion, renovarCredencialNegocio } from "../arm/src/models/plataforma";
import {
  calcularClaveArm,
  sincronizarNegocios,
} from "../arm/src/casos-de-uso/sincronizar-agente";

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
  const uniq = `sync_${Date.now()}`;
  const secreto = "secreto-de-prueba-de-32-caracteres!!";

  await caso("vector oficial de credencial.md coincide", async () => {
    const clave = calcularClaveArm(secreto, "demo-1", 1);
    assert.equal(clave, "arm_plt_1e32f3fc7d20631b55cf0a1b5e402805285fbc912b0727bdc326042871596834");
  });

  const alta = await crearNegocioYCuenta({
    nombreNegocio: `Sync ${uniq}`,
    rubro: "Electro",
    nombre: "Carlos",
    email: `${uniq}@ejemplo.bo`,
    clave: "clave-segura-12345",
    plan: "basico",
  });
  assert.equal(alta.ok, true);
  if (!alta.ok) process.exit(1);
  const tenantId = alta.tenantId;

  await caso("sincronizarNegocios envía foto, crea credencial y destino 'env'", async () => {
    const recibidos: Array<{ tenant: string; body: Record<string, unknown> }> = [];
    const fetchFalso: typeof fetch = async (_url, init) => {
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      recibidos.push({ tenant: headers.get("X-Tenant-Id") ?? "", body });
      return new Response(JSON.stringify({ version: body.version }), { status: 200 });
    };

    const r = await sincronizarNegocios({
      agenteUrl: "http://nova.local",
      agenteSecreto: secreto,
      fetchFn: fetchFalso,
      soloTenantId: tenantId,
    });
    assert.equal(r.enviados, 1);
    assert.equal(r.errores, 0);
    assert.equal(recibidos.length, 1);
    assert.equal(recibidos[0].tenant, tenantId);
    assert.equal(recibidos[0].body.version, 1);

    const sus = await leerSuscripcion(tenantId);
    assert.equal(sus.versionEnviada, 1);

    const creds = await db
      .select()
      .from(schema.credencialesApiArm)
      .where(and(eq(schema.credencialesApiArm.tenantId, tenantId), isNull(schema.credencialesApiArm.revocadaEn)));
    assert.equal(creds.length, 1);
    assert.equal(creds[0].nombre, "plataforma-v1");

    const [dest] = await db
      .select()
      .from(schema.destinosEventosArm)
      .where(eq(schema.destinosEventosArm.tenantId, tenantId));
    assert.equal(dest?.secreto, "env");
    assert.equal(dest?.url, "http://nova.local/arm/events");
  });

  await caso("Nova caído guarda error y reintenta al recuperarse", async () => {
    await guardarDatosNegocio(tenantId, { nombre: `Sync ${uniq} v2`, rubro: "Electro" }, "carlos");
    const fetchCaido: typeof fetch = async () => new Response("error interno", { status: 503 });
    const r1 = await sincronizarNegocios({
      agenteUrl: "http://nova.local",
      agenteSecreto: secreto,
      fetchFn: fetchCaido,
      soloTenantId: tenantId,
    });
    assert.equal(r1.errores, 1);
    const sus1 = await leerSuscripcion(tenantId);
    assert.equal(sus1.version, 2);
    assert.equal(sus1.versionEnviada, 1);
    assert.equal(sus1.intentos, 1);
    assert.ok(sus1.ultimoError);

    // Simular que ya tocó reintento y Nova volvió
    await db
      .update(schema.suscripciones)
      .set({ proximoEnvioEn: new Date(Date.now() - 1000) })
      .where(eq(schema.suscripciones.tenantId, tenantId));

    const fetchOk: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ version: body.version }), { status: 200 });
    };
    const r2 = await sincronizarNegocios({
      agenteUrl: "http://nova.local",
      agenteSecreto: secreto,
      fetchFn: fetchOk,
      soloTenantId: tenantId,
    });
    assert.equal(r2.enviados, 1);
    const sus2 = await leerSuscripcion(tenantId);
    assert.equal(sus2.versionEnviada, 2);
    assert.equal(sus2.ultimoError, null);
  });

  await caso("dos procesos a la vez solo envían una vez (FOR UPDATE SKIP LOCKED)", async () => {
    await guardarDatosNegocio(tenantId, { nombre: `Sync ${uniq} v3`, rubro: "Electro" }, "carlos");
    let llamadas = 0;
    const fetchLento: typeof fetch = async (_url, init) => {
      llamadas++;
      await new Promise((r) => setTimeout(r, 80));
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ version: body.version }), { status: 200 });
    };
    const [a, b] = await Promise.all([
      sincronizarNegocios({ agenteUrl: "http://nova.local", agenteSecreto: secreto, fetchFn: fetchLento, soloTenantId: tenantId }),
      sincronizarNegocios({ agenteUrl: "http://nova.local", agenteSecreto: secreto, fetchFn: fetchLento, soloTenantId: tenantId }),
    ]);
    assert.equal(a.enviados + b.enviados, 1);
    assert.equal(llamadas, 1);
  });

  await caso("renovar credencial crea v2 y revoca v1 al sincronizar", async () => {
    await renovarCredencialNegocio(tenantId, "admin@test");
    const fetchOk: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ version: body.version }), { status: 200 });
    };
    const r = await sincronizarNegocios({
      agenteUrl: "http://nova.local",
      agenteSecreto: secreto,
      fetchFn: fetchOk,
      soloTenantId: tenantId,
    });
    assert.equal(r.enviados, 1);
    const activas = await db
      .select()
      .from(schema.credencialesApiArm)
      .where(and(eq(schema.credencialesApiArm.tenantId, tenantId), isNull(schema.credencialesApiArm.revocadaEn)));
    assert.equal(activas.length, 1);
    assert.equal(activas[0].nombre, "plataforma-v2");
  });

  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).catch(() => {});
  process.exit(mal ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
