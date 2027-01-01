/**
 * Pruebas de Fase 7 (ARM): topes de productos concurrentes, importación que excede tope,
 * doble clic en cobro, anulación, fin de mes, gracia de 5 días, reactivación y suspensión.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import { aplicarImportacion } from "../arm/src/casos-de-uso/excel-inventario";
import { crearOfertaConPermiso } from "../arm/src/controllers/ofertas";
import {
  anularCobro,
  cambiarPlanNegocio,
  leerSuscripcion,
  registrarCobro,
  revisarVencimientos,
  sumarUnMesCalendario,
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
  const uniq = `pln_${Date.now()}`;
  const planChico = `chico_${uniq}`;

  // Plan de prueba con tope de 2 productos
  await db.insert(schema.planes).values({
    id: planChico,
    nombre: "Plan Chico",
    precioBs: 50,
    maxProductos: 2,
    maxConversaciones: 100,
    orden: 99,
    activo: false,
  });

  const alta = await crearNegocioYCuenta({
    nombreNegocio: `Planes ${uniq}`,
    rubro: "Tienda",
    nombre: "Sofía",
    email: `${uniq}@ejemplo.bo`,
    clave: "clave-segura-12345",
    plan: "prueba",
  });
  assert.equal(alta.ok, true);
  if (!alta.ok) process.exit(1);
  const tenantId = alta.tenantId;
  await cambiarPlanNegocio(tenantId, planChico, "admin");

  await caso("dos altas simultáneas en el tope del plan: solo entra una", async () => {
    const p1 = await crearProducto(
      tenantId,
      { nombre: "Prod 1", categoria: "Gen", precioBs: 10, stock: 5 },
      "sofia",
    );
    assert.equal(p1.ok, true);

    const [a, b] = await Promise.all([
      crearProducto(tenantId, { nombre: "Prod 2A", categoria: "Gen", precioBs: 10, stock: 5 }, "sofia"),
      crearProducto(tenantId, { nombre: "Prod 2B", categoria: "Gen", precioBs: 10, stock: 5 }, "sofia"),
    ]);
    assert.equal(Number(a.ok) + Number(b.ok), 1);
    const fallado = a.ok ? b : a;
    assert.equal(fallado.ok, false);
    if (!fallado.ok) assert.ok(fallado.error.includes("Plan Chico"));
  });

  await caso("importación que pasa el tope se rechaza antes de escribir", async () => {
    const res = await aplicarImportacion(
      tenantId,
      [
        { fila: 2, nombre: "Extra 1", precio: "10", stock: "1" },
        { fila: 3, nombre: "Extra 2", precio: "10", stock: "1" },
      ],
      "sofia",
      { preciosRevisados: true },
    );
    assert.equal(res.creados, 0);
    assert.ok(res.errores.some((e) => e.includes("Plan Chico")));
  });

  await caso("sumarUnMesCalendario maneja fin de mes (31 ene → 28 feb)", async () => {
    assert.equal(sumarUnMesCalendario("2026-01-31"), "2026-02-28");
    assert.equal(sumarUnMesCalendario("2024-01-31"), "2024-02-29");
    assert.equal(sumarUnMesCalendario("2026-12-15"), "2027-01-15");
  });

  await caso("cobro con doble clic crea un solo registro y anulación recalcula", async () => {
    const idem = randomUUID();
    const [c1, c2] = await Promise.all([
      registrarCobro({
        tenantId,
        planId: "basico",
        montoBs: 199,
        metodo: "qr",
        referencia: "REF-1",
        desde: "2026-06-01",
        hasta: "2026-07-01",
        idempotencia: idem,
        registradoPor: "admin",
      }),
      registrarCobro({
        tenantId,
        planId: "basico",
        montoBs: 199,
        metodo: "qr",
        referencia: "REF-1",
        desde: "2026-06-01",
        hasta: "2026-07-01",
        idempotencia: idem,
        registradoPor: "admin",
      }),
    ]);
    assert.equal(c1.cobroId, c2.cobroId);
    assert.equal(Number(c1.duplicado) + Number(c2.duplicado), 1);

    const [cnt] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.cobrosPlataforma)
      .where(eq(schema.cobrosPlataforma.tenantId, tenantId));
    assert.equal(Number(cnt?.n), 1);
    assert.equal((await leerSuscripcion(tenantId)).venceEn, "2026-07-01");

    const an = await anularCobro(c1.cobroId, "Error de monto", "admin");
    assert.equal(an.venceEn, null);
  });

  await caso("gracia de 5 días, suspensión automática, bloqueo parcial y reactivación al cobrar", async () => {
    // Venció hace 6 días -> revisarVencimientos suspende
    await db
      .update(schema.suscripciones)
      .set({ venceEn: "2026-01-01", servicio: "activo", motivo: null })
      .where(eq(schema.suscripciones.tenantId, tenantId));

    const susp = await revisarVencimientos(new Date("2026-01-07T16:00:00Z"));
    assert.ok(susp.includes(tenantId));
    const s = await leerSuscripcion(tenantId);
    assert.equal(s.servicio, "suspendido");
    assert.equal(s.motivo, "pago_vencido");

    // Suspendido no puede agregar productos ni ofertas
    const rProd = await crearProducto(
      tenantId,
      { nombre: "Bloqueado", categoria: "Gen", precioBs: 10, stock: 1 },
      "sofia",
    );
    assert.equal(rProd.ok, false);

    const rOf = await crearOfertaConPermiso(
      "dueno",
      tenantId,
      {
        nombre: "Promo",
        descripcion: "",
        tipo: "porcentaje",
        valor: 10,
        alcance: "tienda",
        inicia: new Date(),
        termina: null,
        productoIds: [],
        categoriaIds: [],
      },
      "sofia",
    );
    assert.equal(rOf.ok, false);

    // Cobro nuevo reactiva automáticamente porque motivo era pago_vencido
    await registrarCobro({
      tenantId,
      planId: "basico",
      montoBs: 199,
      metodo: "transferencia",
      referencia: "REF-2",
      desde: "2026-01-07",
      hasta: "2026-02-07",
      idempotencia: randomUUID(),
      registradoPor: "admin",
    });
    const s2 = await leerSuscripcion(tenantId);
    assert.equal(s2.servicio, "activo");
    assert.equal(s2.motivo, null);
  });

  await db.delete(schema.cobrosPlataforma).where(eq(schema.cobrosPlataforma.tenantId, tenantId)).catch(() => {});
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).catch(() => {});
  await db.delete(schema.planes).where(eq(schema.planes.id, planChico)).catch(() => {});
  process.exit(mal ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
