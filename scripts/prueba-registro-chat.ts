/**
 * Pruebas del registro de cliente en el chat (nombre + teléfono + negocio). Sin modelo.
 * Uso: npm run prueba:registro-chat
 */
import { and, eq } from "drizzle-orm";
import { limpiarNombre, normalizarTelefono } from "../packages/comun/src/telefono";
import { crearArmClienteLocal } from "../arm/src/controllers/adaptador-local";
import { extraerDatosDelCliente } from "../arm/src/models/clientes";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";

const T1 = "demo-registro-a";
const T2 = "demo-registro-b";
let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

async function main() {
  ok(normalizarTelefono("71234567") === "59171234567", "celular de 8 dígitos → se completa con 591");
  ok(normalizarTelefono("+591 712-34567") === "59171234567" && normalizarTelefono("00591 71234567") === "59171234567", "+591 y 00591 se normalizan");
  ok(normalizarTelefono("59171234567") === "59171234567", "ya con código de país queda igual");
  ok(normalizarTelefono("123") === null && normalizarTelefono("hola") === null && normalizarTelefono("71234567; drop table") === null && normalizarTelefono(undefined) === null, "no-teléfonos → null");
  ok(limpiarNombre("  Ana   Rojas ") === "Ana Rojas" && limpiarNombre("x") === null && limpiarNombre("http://malo.com") === null && limpiarNombre("a@b.com") === null, "nombre: se limpia y se rechazan enlaces/correos");
  ok(extraerDatosDelCliente("Mi dirección es Av. Banzer 4to anillo #345, mi teléfono es 71234567").direccion === "Av. Banzer 4to anillo #345", "la dirección de la ficha no arrastra «mi teléfono»");

  const arm = crearArmClienteLocal();
  await sembrar(T1, "demo");
  await sembrar(T2, "demo");
  await db.update(schema.negocios).set({ estado: "borrador" }).where(eq(schema.negocios.tenantId, T2));
  const lista = await arm.listarNegociosDisponibles();
  ok(lista.some((n) => n.tenantId === T1) && !lista.some((n) => n.tenantId === T2), "solo se listan los negocios publicados");

  const rid = `${T1}:wa-59171234567`;
  const r1 = await arm.registrarCliente({ tenantId: T1 }, { resourceId: rid, nombre: "Ana Rojas", telefono: "59171234567" });
  const r2 = await arm.registrarCliente({ tenantId: T1 }, { resourceId: rid, nombre: "Ana R. Rojas", telefono: "59171234567" });
  const filas = await db.select().from(schema.clientes).where(and(eq(schema.clientes.tenantId, T1), eq(schema.clientes.resourceId, rid)));
  ok(r1.nuevo === true && r2.nuevo === false && filas.length === 1 && filas[0].nombre === "Ana R. Rojas" && filas[0].telefono === "59171234567", "registrar es idempotente: una fila, nombre y teléfono guardados");
  const otro = await db.select().from(schema.clientes).where(eq(schema.clientes.tenantId, T2));
  ok(otro.length === 0, "el cliente queda solo en el negocio elegido");
}

main().catch((e) => { console.error("FALLÓ", e); fallos++; }).finally(async () => {
  await pool.end();
  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
  process.exit(fallos === 0 ? 0 : 1);
});
