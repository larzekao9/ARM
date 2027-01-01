/**
 * Pruebas de Fase 2 (ARM): tablas de plataforma, siExisteTabla, marcarCambio, secretoDe y base sin migrar.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { db, schema, siExisteTabla } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { guardarDatosNegocio, guardarHorarioNegocio } from "../arm/src/models/negocio";
import { secretoDe } from "../arm/src/models/eventos-salida";
import {
  actualizarPlan,
  cambiarPlanNegocio,
  cambiarServicioNegocio,
  guardarAgenteConfig,
  leerAgenteConfig,
  leerSuscripcion,
  renovarCredencialNegocio,
} from "../arm/src/models/plataforma";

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
  const uniq = `plt_${Date.now()}`;

  await caso("siExisteTabla devuelve fallback ante 42P01 y propaga otros errores", async () => {
    const res = await siExisteTabla(async () => {
      await db.execute(sql`SELECT 1 FROM tabla_inexistente_xyz_999`);
      return 123;
    }, 456);
    assert.equal(res, 456);

    await assert.rejects(
      () =>
        siExisteTabla(async () => {
          throw new Error("fallo real");
        }, 456),
      /fallo real/,
    );
  });

  await caso("secretoDe usa AGENTE_SECRETO cuando el destino guarda 'env'", async () => {
    const prev = process.env.AGENTE_SECRETO;
    try {
      process.env.AGENTE_SECRETO = "secreto-env-de-prueba-32-caracteres";
      assert.equal(secretoDe({ secreto: "env" }), "secreto-env-de-prueba-32-caracteres");
      assert.equal(secretoDe({ secreto: "literal-1234567890" }), "literal-1234567890");
    } finally {
      if (prev === undefined) delete process.env.AGENTE_SECRETO;
      else process.env.AGENTE_SECRETO = prev;
    }
  });

  let tenantId = "";
  await caso("crearNegocioYCuenta crea suscripciones y agente_config", async () => {
    const r = await crearNegocioYCuenta({
      nombreNegocio: `Tienda ${uniq}`,
      rubro: "Ferretería",
      nombre: "Ana",
      email: `${uniq}@ejemplo.bo`,
      clave: "clave-segura-12345",
      plan: "prueba",
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    tenantId = r.tenantId;
    const sus = await leerSuscripcion(tenantId);
    assert.equal(sus.planId, "prueba");
    assert.equal(sus.servicio, "activo");
    assert.equal(sus.version, 1);
    const ag = await leerAgenteConfig(tenantId);
    assert.equal(ag.nombre, "Asistente");
    assert.equal(ag.trato, "usted");
  });

  await caso("marcarCambio sube versión desde cada origen", async () => {
    const v0 = (await leerSuscripcion(tenantId)).version;

    // 1. guardarDatosNegocio
    const r1 = await guardarDatosNegocio(tenantId, { nombre: `Tienda ${uniq} Edit`, rubro: "Ferretería" }, "ana");
    assert.equal(r1.ok, true);
    const v1 = (await leerSuscripcion(tenantId)).version;
    assert.equal(v1, v0 + 1);

    // 2. guardarHorarioNegocio
    const r2 = await guardarHorarioNegocio(
      tenantId,
      {
        lunes: [{ desde: "08:00", hasta: "18:00" }],
        martes: [],
        miercoles: [],
        jueves: [],
        viernes: [],
        sabado: [],
        domingo: [],
      },
      "ana",
    );
    assert.equal(r2.ok, true);
    const v2 = (await leerSuscripcion(tenantId)).version;
    assert.equal(v2, v1 + 1);

    // 3. guardarAgenteConfig
    await guardarAgenteConfig(tenantId, { nombre: "Sofía", trato: "tu", atiende: "siempre", indicaciones: "Sin delivery lunes" });
    const v3 = (await leerSuscripcion(tenantId)).version;
    assert.equal(v3, v2 + 1);

    // 4. cambiarPlanNegocio
    await cambiarPlanNegocio(tenantId, "basico", "admin@test");
    const v4 = (await leerSuscripcion(tenantId)).version;
    assert.equal(v4, v3 + 1);

    // 5. cambiarServicioNegocio
    await cambiarServicioNegocio(tenantId, "suspendido", "prueba", "admin@test");
    const v5 = (await leerSuscripcion(tenantId)).version;
    assert.equal(v5, v4 + 1);

    // 6. renovarCredencialNegocio
    await renovarCredencialNegocio(tenantId, "admin@test");
    const sus6 = await leerSuscripcion(tenantId);
    assert.equal(sus6.version, v5 + 1);
    assert.equal(sus6.credencialVersion, 2);

    // 7. actualizarPlan marca a todos los negocios de ese plan
    await actualizarPlan("basico", { nombre: "Básico", precioBs: 199, maxProductos: 500, maxConversaciones: 300, activo: true }, "admin@test");
    const v7 = (await leerSuscripcion(tenantId)).version;
    assert.equal(v7, sus6.version + 1);
  });

  await caso("negocio sin fila en suscripciones ni agente_config devuelve defaults activos", async () => {
    const tSin = `sin_fila_${uniq}`;
    await db.insert(schema.negocios).values({
      tenantId: tSin,
      nombre: "Sin Fila",
      config: {},
      plan: "prueba",
      estado: "borrador",
      onboarding: {},
    });
    const sus = await leerSuscripcion(tSin);
    assert.equal(sus.servicio, "activo");
    assert.equal(sus.venceEn, null);
    assert.equal(sus.sinTope, true);
    const ag = await leerAgenteConfig(tSin);
    assert.equal(ag.nombre, "Asistente");
  });

  await caso("base sin migrar (hasta 0033) sigue funcionando", async () => {
    const tempDb = `np_sin0034_${process.pid}`;
    const urlSin = `postgresql://localhost:5432/${tempDb}`;
    execFileSync("createdb", [tempDb], { stdio: "ignore" });
    try {
      const p = new Pool({ connectionString: urlSin });
      const dir = resolve(process.cwd(), "arm/drizzle");
      const { readdirSync } = await import("node:fs");
      const sqls = readdirSync(dir)
        .filter((f) => f.endsWith(".sql") && f < "0034_")
        .sort();
      for (const f of sqls) {
        const txt = readFileSync(resolve(dir, f), "utf8");
        for (const stmt of txt.split("--> statement-breakpoint")) {
          if (stmt.trim()) await p.query(stmt);
        }
      }
      await p.end();

      // Ejecutar una verificación en subproceso con DATABASE_URL apuntando a la base sin 0034
      execFileSync(
        "npx",
        [
          "tsx",
          "-e",
          `
          import assert from "node:assert/strict";
          import { crearNegocioYCuenta } from "./arm/src/models/cuentas";
          import { guardarDatosNegocio, leerConfiguracion } from "./arm/src/models/negocio";
          import { leerSuscripcion, leerAgenteConfig } from "./arm/src/models/plataforma";
          (async () => {
            const r = await crearNegocioYCuenta({
              nombreNegocio: "Vieja", rubro: "Tienda", nombre: "Luis",
              email: "luis@vieja.bo", clave: "clave-segura-12345", plan: "prueba"
            });
            assert.equal(r.ok, true);
            if (!r.ok) process.exit(1);
            const g = await guardarDatosNegocio(r.tenantId, { nombre: "Vieja 2", rubro: "Tienda" }, "luis");
            assert.equal(g.ok, true);
            const c = await leerConfiguracion(r.tenantId);
            assert.equal(c?.nombre, "Vieja 2");
            const s = await leerSuscripcion(r.tenantId);
            assert.equal(s.servicio, "activo");
            const a = await leerAgenteConfig(r.tenantId);
            assert.equal(a.nombre, "Asistente");
            process.exit(0);
          })().catch((e) => { console.error(e); process.exit(1); });
          `,
        ],
        { env: { ...process.env, DATABASE_URL: urlSin }, stdio: "pipe" },
      );
    } finally {
      execFileSync("dropdb", ["--if-exists", "--force", tempDb], { stdio: "ignore" });
    }
  });

  await caso("SQL generado 0034_plataforma.sql contiene las 9 tablas y los 3 INSERT de referencia", async () => {
    const gen = readFileSync(resolve(process.cwd(), "arm/drizzle/0034_plataforma.sql"), "utf8");
    for (const t of [
      "planes",
      "suscripciones",
      "agente_config",
      "cuentas_admin",
      "cobros_plataforma",
      "accesos_soporte",
      "enlaces_un_uso",
      "auditoria_plataforma",
      "intentos_acceso",
    ]) {
      assert.ok(gen.includes(`CREATE TABLE "${t}"`), `Falta tabla ${t}`);
    }
    assert.ok(gen.includes('INSERT INTO "planes"'));
    assert.ok(gen.includes('INSERT INTO "suscripciones"'));
    assert.ok(gen.includes('INSERT INTO "agente_config"'));
  });

  // Limpiar filas de prueba si hiciera falta
  if (tenantId) {
    await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).catch(() => {});
  }

  process.exit(mal ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
