// Pruebas de roles (solo DUEÑO y ADMINISTRADOR; no hay vendedores). Uso: npm run prueba:roles (usa la base, sin modelo)
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta, verificarCuenta } from "../arm/src/models/cuentas";
import { esRol, puede, puedeEscribir, ROLES, type Accion } from "../arm/src/controllers/permisos";
import { crearToken, leerToken } from "../arm/src/controllers/sesion";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

async function main() {
  const acciones: Accion[] = ["ver_panel", "pagos", "casos", "config", "inventario", "entregas", "catalogo", "pedidos"];
  ok(acciones.every((a) => puede("dueno", a) && puede("admin", a)), "el dueño y el administrador pueden todo en el panel");
  ok(!puede("vendedor", "pagos") && !puede("vendedor", "ver_panel"), "el rol «vendedor» ya no existe: no puede nada");
  ok(!puede("hacker", "pagos") && !puede(undefined, "ver_panel") && !puede("", "casos") && !puede(null, "pagos"), "un rol desconocido o vacío no puede nada");
  ok(ROLES.length === 3 && esRol("dueno") && esRol("admin") && esRol("soporte") && !esRol("vendedor") && !esRol("superusuario"), "existen tres roles: dueño, administrador y soporte");
  ok(puede("soporte", "ver_panel") && !puede("soporte", "pagos") && !puedeEscribir("soporte"), "soporte ve el panel (sin pagos) y no escribe");

  // ---------- sesión ----------
  process.env.PANEL_SECRET ||= "x".repeat(40);
  const t = leerToken(crearToken({ usuario: "d@x.test", tenantId: "demo", rol: "dueno" }));
  ok(t?.rol === "dueno", "la cookie firmada conserva el rol");
  const falso = crearToken({ usuario: "d@x.test", tenantId: "demo", rol: "dueno" }).split(".");
  const cuerpo = JSON.parse(Buffer.from(falso[0], "base64url").toString());
  cuerpo.r = "admin";
  ok(leerToken(`${Buffer.from(JSON.stringify(cuerpo)).toString("base64url")}.${falso[1]}`) === null, "cambiar el rol dentro de la cookie la invalida (la firma no coincide)");
  ok(leerToken(crearToken({ usuario: "v@x.test", tenantId: "demo", rol: "vendedor" as never })) === null, "una cookie con el rol «vendedor» (o cualquiera que no exista) se rechaza");

  // ---------- cuentas ----------
  const r = await crearNegocioYCuenta({ nombreNegocio: "Roles Uno", rubro: "ferretería", nombre: "Dueño", email: `roles-${Date.now()}@ejemplo.test`, clave: "clave-larga-123", plan: "prueba" });
  if (!r.ok) throw new Error(r.error);
  const [cuenta] = await db.select().from(schema.cuentas).where(eq(schema.cuentas.tenantId, r.tenantId));
  try {
    const c = await verificarCuenta(cuenta.email, "clave-larga-123");
    ok(c?.rol === "dueno" && c.tenantId === r.tenantId, "el dueño entra con su clave y queda atado a SU negocio");
    ok((await verificarCuenta(cuenta.email, "clave-incorrecta-1")) === null, "con clave incorrecta no entra");
    let rechazado = false;
    try { await db.update(schema.cuentas).set({ rol: "vendedor" }).where(eq(schema.cuentas.id, cuenta.id)); } catch { rechazado = true; }
    ok(rechazado, "la base rechaza una cuenta con el rol «vendedor»");
  } finally {
    for (const tabla of [schema.auditoria, schema.cuentas, schema.contadoresPedido] as const) await db.delete(tabla).where(eq((tabla as typeof schema.cuentas).tenantId, r.tenantId));
    await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, r.tenantId));
  }

  console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
  process.exitCode = fallos ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
