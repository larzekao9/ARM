// Pruebas de cuentas y sesión por negocio. Uso: npm run prueba:cuentas
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { claveCorrecta, crearNegocioYCuenta, crearTenantId, hashClave, verificarCuenta } from "../arm/src/models/cuentas";
import { crearToken, leerToken } from "../arm/src/controllers/sesion";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

async function main() {
  // --- claves ---
  const h = hashClave("una-clave-larga-123");
  ok(h.startsWith("scrypt$") && !h.includes("una-clave"), "la clave se guarda con scrypt, nunca en texto");
  ok(claveCorrecta("una-clave-larga-123", h) && !claveCorrecta("otra-clave-larga", h), "clave correcta sí, incorrecta no");
  ok(hashClave("una-clave-larga-123") !== h, "dos hashes de la misma clave son distintos (sal propia)");

  // --- identificador de negocio ---
  const t = crearTenantId("Barbería Don Pepe ¡Ñandú!");
  ok(/^[a-z0-9-]+$/.test(t) && t.startsWith("barberia-don-pepe-"), `tenantId seguro y legible: ${t}`);
  ok(crearTenantId("???").startsWith("negocio-"), "un nombre sin letras usa 'negocio-' de base");

  // --- alta ---
  const email = `prueba-${Date.now()}@ejemplo.test`;
  const malos = [
    { nombreNegocio: "A", rubro: "x", nombre: "Ana", email, clave: "clave-larga-123", plan: "prueba" as const },
    { nombreNegocio: "Mi negocio", rubro: "", nombre: "Ana", email, clave: "clave-larga-123", plan: "prueba" as const },
    { nombreNegocio: "Mi negocio", rubro: "barbería", nombre: "Ana", email: "no-es-correo", clave: "clave-larga-123", plan: "prueba" as const },
    { nombreNegocio: "Mi negocio", rubro: "barbería", nombre: "Ana", email, clave: "corta", plan: "prueba" as const },
    { nombreNegocio: "Mi negocio", rubro: "barbería", nombre: "Ana", email, clave: "clave-larga-123", plan: "gratis-total" as never },
  ];
  const rechazados = await Promise.all(malos.map((m) => crearNegocioYCuenta(m)));
  ok(rechazados.every((r) => !r.ok), "datos inválidos (nombre corto, sin rubro, correo malo, clave corta, plan raro) → rechazados");

  const a = await crearNegocioYCuenta({ nombreNegocio: "Barbería Prueba", rubro: "barbería", nombre: "Ana", email, clave: "clave-larga-123", plan: "basico" });
  ok(a.ok, "alta válida → crea negocio y cuenta");
  const tenantA = (a as { tenantId: string }).tenantId;
  const [neg] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantA));
  ok(neg?.estado === "borrador" && neg.plan === "basico", "el negocio nace en 'borrador' con el plan elegido");
  ok((neg?.config as { negocio: { rubro: string } }).negocio.rubro === "barbería", "la configuración inicial guarda el rubro");

  const dup = await crearNegocioYCuenta({ nombreNegocio: "Otra", rubro: "spa", nombre: "Luis", email: email.toUpperCase(), clave: "clave-larga-123", plan: "prueba" });
  ok(!dup.ok, "el mismo correo (aunque venga en mayúsculas) no puede registrarse dos veces");

  // --- login ---
  ok((await verificarCuenta(email, "clave-larga-123"))?.tenantId === tenantA, "login correcto devuelve la cuenta de SU negocio");
  ok((await verificarCuenta(email, "clave-incorrecta-1")) === null, "clave incorrecta → null");
  ok((await verificarCuenta("no-existe@ejemplo.test", "clave-larga-123")) === null, "correo inexistente → null");

  // --- sesión firmada ---
  process.env.PANEL_SECRET ??= "x".repeat(40);
  const token = crearToken({ usuario: email, tenantId: tenantA, rol: "dueno" });
  const s = leerToken(token);
  ok(s?.tenantId === tenantA && s.rol === "dueno" && s.usuario === email, "la cookie firmada lleva usuario, negocio y rol");
  const [cuerpo, firma] = token.split(".");
  const falso = Buffer.from(JSON.stringify({ u: email, t: "demo", r: "admin", exp: Date.now() + 1e7 })).toString("base64url");
  ok(leerToken(`${falso}.${firma}`) === null, "cambiar negocio y rol dentro de la cookie sin la firma → inválida");
  ok(leerToken(`${cuerpo}.${firma.slice(0, -2)}xx`) === null, "firma alterada → inválida");
  ok(leerToken(undefined) === null && leerToken("basura") === null, "sin cookie o con basura → sin sesión");

  // limpieza de lo creado por esta prueba
  await db.delete(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantA));
  await db.delete(schema.contadoresPedido).where(eq(schema.contadoresPedido.tenantId, tenantA));
  await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantA));
}

main()
  .catch((e) => { console.error("FALLÓ", e); fallos++; })
  .finally(async () => {
    await pool.end();
    console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
    process.exit(fallos === 0 ? 0 : 1);
  });
