// Pruebas de roles dentro de un negocio (RF-05). Uso: npm run prueba:roles (usa la base, sin modelo)
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db";
import { crearCuentaDeEquipo, crearNegocioYCuenta, listarEquipo, quitarCuentaDeEquipo, verificarCuenta } from "../src/panel/cuentas";
import { esRol, puede } from "../src/panel/permisos";
import { crearToken, leerToken } from "../src/panel/sesion";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

async function main() {
  // ---------- matriz de permisos ----------
  ok(puede("dueno", "pagos") && puede("admin", "pagos") && !puede("vendedor", "pagos"), "aprobar pagos: dueño y administrador, NO el vendedor");
  ok(puede("dueno", "config") && puede("admin", "config") && !puede("vendedor", "config"), "configurar el negocio: dueño y administrador, NO el vendedor");
  ok(puede("dueno", "equipo") && !puede("vendedor", "equipo"), "manejar el equipo: solo dueño y administrador");
  ok(puede("vendedor", "casos") && puede("vendedor", "citas") && puede("vendedor", "ver_panel"), "el vendedor atiende casos, confirma citas y ve el panel");
  ok(!puede("hacker", "pagos") && !puede(undefined, "ver_panel") && !puede("", "casos") && !puede(null, "pagos"), "un rol desconocido o vacío no puede nada");
  ok(esRol("vendedor") && !esRol("superusuario"), "solo existen los tres roles");

  // ---------- sesión ----------
  process.env.PANEL_SECRET ||= "x".repeat(40);
  const t = leerToken(crearToken({ usuario: "v@x.test", tenantId: "demo", rol: "vendedor" }));
  ok(t?.rol === "vendedor", "la cookie firmada conserva el rol vendedor");
  const falso = crearToken({ usuario: "v@x.test", tenantId: "demo", rol: "vendedor" }).split(".");
  const cuerpo = JSON.parse(Buffer.from(falso[0], "base64url").toString());
  cuerpo.r = "dueno";
  ok(leerToken(`${Buffer.from(JSON.stringify(cuerpo)).toString("base64url")}.${falso[1]}`) === null, "cambiar el rol dentro de la cookie la invalida (la firma no coincide)");
  const raro = crearToken({ usuario: "v@x.test", tenantId: "demo", rol: "superusuario" as never });
  ok(leerToken(raro) === null, "una cookie con un rol que no existe se rechaza");

  // ---------- equipo ----------
  const mk = async (n: string) => {
    const r = await crearNegocioYCuenta({ nombreNegocio: n, rubro: "ferretería", nombre: "Dueño", email: `${n.replace(/\W/g, "")}-${Date.now()}@ejemplo.test`, clave: "clave-larga-123", plan: "prueba" });
    if (!r.ok) throw new Error(r.error);
    return r.tenantId;
  };
  const A = await mk("Roles Uno");
  const B = await mk("Roles Dos");
  const limpiar = async (x: string) => {
    for (const tabla of [schema.auditoria, schema.cuentas, schema.contadoresPedido] as const) await db.delete(tabla).where(eq((tabla as typeof schema.cuentas).tenantId, x));
    await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, x));
  };
  const correo = `vendedor-${Date.now()}@ejemplo.test`;
  try {
    ok(!(await crearCuentaDeEquipo(A, { nombre: "X", email: correo, clave: "clave-larga-123" })).ok, "nombre demasiado corto → se rechaza");
    ok(!(await crearCuentaDeEquipo(A, { nombre: "Luis", email: "no-es-correo", clave: "clave-larga-123" })).ok, "correo inválido → se rechaza");
    ok(!(await crearCuentaDeEquipo(A, { nombre: "Luis", email: correo, clave: "corta" })).ok, "clave corta → se rechaza");
    ok((await crearCuentaDeEquipo(A, { nombre: "Luis", email: correo, clave: "clave-larga-123" })).ok, "el dueño agrega a un vendedor");
    ok(!(await crearCuentaDeEquipo(B, { nombre: "Luis", email: correo, clave: "clave-larga-123" })).ok, "el mismo correo no puede estar en dos negocios");
    const c = await verificarCuenta(correo, "clave-larga-123");
    ok(c?.rol === "vendedor" && c.tenantId === A, "el vendedor entra con su clave y queda atado a SU negocio con rol vendedor");
    ok((await verificarCuenta(correo, "clave-incorrecta-1")) === null, "con clave incorrecta no entra");
    ok((await listarEquipo(A)).length === 2 && (await listarEquipo(B)).length === 1, "cada negocio ve solo a su equipo");

    const dueno = (await listarEquipo(A)).find((p) => p.rol === "dueno")!;
    const vend = (await listarEquipo(A)).find((p) => p.rol === "vendedor")!;
    ok(!(await quitarCuentaDeEquipo(A, dueno.id)), "no se puede quitar al dueño");
    ok(!(await quitarCuentaDeEquipo(B, vend.id)), "otro negocio no puede quitar a este vendedor");
    ok(await quitarCuentaDeEquipo(A, vend.id) && (await listarEquipo(A)).length === 1, "el dueño quita al vendedor");

    // Tope del equipo
    for (let i = 0; i < 9; i++) await crearCuentaDeEquipo(A, { nombre: `Persona ${i}`, email: `p${i}-${Date.now()}@ejemplo.test`, clave: "clave-larga-123" });
    ok(!(await crearCuentaDeEquipo(A, { nombre: "Una más", email: `mas-${Date.now()}@ejemplo.test`, clave: "clave-larga-123" })).ok, "el equipo tiene un tope de 10 personas");
  } finally {
    await limpiar(A);
    await limpiar(B);
  }
}

main()
  .then(async () => {
    console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
    await pool.end();
    process.exit(fallos === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
