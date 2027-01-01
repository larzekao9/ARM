/**
 * Pruebas de Fase 5 (ARM): reglas de estado y encendido de «Mi agente», límite 60 pruebas/día
 * y marca de probado_en.
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import {
  estadoPantallaAgente,
  puedeEncenderAgente,
  verificarLimitePruebas,
} from "../arm/src/casos-de-uso/mi-agente";
import { cambiarServicioNegocio, marcarAgenteProbado, leerAgenteConfig } from "../arm/src/models/plataforma";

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
  const uniq = `ag_${Date.now()}`;
  const alta = await crearNegocioYCuenta({
    nombreNegocio: `Agente ${uniq}`,
    rubro: "Ferretería",
    nombre: "Elena",
    email: `${uniq}@ejemplo.bo`,
    clave: "clave-segura-12345",
    plan: "basico",
  });
  assert.equal(alta.ok, true);
  if (!alta.ok) process.exit(1);
  const tenantId = alta.tenantId;

  await caso("estadoPantallaAgente cubre todas las situaciones de 6.2", async () => {
    assert.equal(
      estadoPantallaAgente({
        servicio: "suspendido",
        productosVisibles: 5,
        canalEstado: "conectado",
        agenteEncendido: false,
        agenteNombre: "Sofía",
        numeroVisible: "+591 700",
      }).tipo,
      "suspendido",
    );
    assert.equal(
      estadoPantallaAgente({
        servicio: "activo",
        productosVisibles: 0,
        canalEstado: "sin_conectar",
        agenteEncendido: false,
        agenteNombre: "Sofía",
        numeroVisible: null,
      }).tipo,
      "faltan_productos",
    );
    assert.equal(
      estadoPantallaAgente({
        servicio: "activo",
        productosVisibles: 3,
        canalEstado: "sin_conectar",
        agenteEncendido: false,
        agenteNombre: "Sofía",
        numeroVisible: null,
      }).tipo,
      "sin_whatsapp",
    );
    assert.equal(
      estadoPantallaAgente({
        servicio: "activo",
        productosVisibles: 3,
        canalEstado: "conectando",
        agenteEncendido: false,
        agenteNombre: "Sofía",
        numeroVisible: null,
      }).tipo,
      "conectando",
    );
    assert.equal(
      estadoPantallaAgente({
        servicio: "activo",
        productosVisibles: 3,
        canalEstado: "con_falla",
        agenteEncendido: false,
        agenteNombre: "Sofía",
        numeroVisible: null,
      }).tipo,
      "con_falla",
    );
    assert.equal(
      estadoPantallaAgente({
        servicio: "activo",
        productosVisibles: 3,
        canalEstado: "conectado",
        agenteEncendido: false,
        agenteNombre: "Sofía",
        numeroVisible: "+591 700",
      }).tipo,
      "listo",
    );
    assert.equal(
      estadoPantallaAgente({
        servicio: "activo",
        productosVisibles: 3,
        canalEstado: "conectado",
        agenteEncendido: true,
        agenteNombre: "Sofía",
        numeroVisible: "+591 700",
      }).tipo,
      "encendido",
    );
  });

  await caso("puedeEncenderAgente exige producto visible, WhatsApp conectado y servicio activo", async () => {
    const rSinProd = await puedeEncenderAgente(tenantId, "conectado");
    assert.equal(rSinProd.ok, false);

    const p = await crearProducto(tenantId, {
      nombre: "Martillo",
      categoria: "Herramientas",
      precioBs: 50,
      stock: 5,
      visibleClientes: true,
    }, "elena");
    assert.equal(p.ok, true);

    const rSinWa = await puedeEncenderAgente(tenantId, "sin_conectar");
    assert.equal(rSinWa.ok, false);

    const rOk = await puedeEncenderAgente(tenantId, "conectado");
    assert.equal(rOk.ok, true);

    await cambiarServicioNegocio(tenantId, "suspendido", "prueba", "admin");
    const rSusp = await puedeEncenderAgente(tenantId, "conectado");
    assert.equal(rSusp.ok, false);
  });

  await caso("marcarAgenteProbado guarda probado_en y límite de 60 pruebas/día funciona", async () => {
    assert.equal((await leerAgenteConfig(tenantId)).probadoEn, null);
    await marcarAgenteProbado(tenantId);
    assert.ok((await leerAgenteConfig(tenantId)).probadoEn);

    const r1 = await verificarLimitePruebas(tenantId, 2);
    assert.equal(r1.ok, true);
    const r2 = await verificarLimitePruebas(tenantId, 2);
    assert.equal(r2.ok, true);
    const r3 = await verificarLimitePruebas(tenantId, 2);
    assert.equal(r3.ok, false);
  });

  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).catch(() => {});
  process.exit(mal ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
