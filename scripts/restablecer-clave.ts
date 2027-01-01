/**
 * Restablece la clave de acceso de una cuenta de dueño y muestra la nueva clave UNA SOLA VEZ.
 * Al cambiarla se cierran todas las sesiones abiertas de esa cuenta.
 *
 * Uso: npm run cuenta:clave -- correo@negocio.com
 */
import { pool } from "../arm/src/models/db";
import { restablecerClavePorEmail } from "../arm/src/models/cuentas";

async function main() {
  const email = (process.argv[2] ?? "").trim();
  if (!email || !email.includes("@")) {
    console.error("Uso: npm run cuenta:clave -- correo@negocio.com");
    process.exit(2);
  }
  const r = await restablecerClavePorEmail(email);
  if (!r.ok) {
    console.error(r.error);
    process.exit(1);
  }
  console.log(`Cuenta: ${r.email} (negocio: ${r.tenantId})`);
  console.log(`Nueva clave temporal (se muestra una sola vez): ${r.claveTemporal}`);
  console.log("Pida a la persona que entre y la cambie desde Configuración → Mi cuenta.");
}

main()
  .catch((e) => {
    console.error("Error al restablecer la clave:", e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => pool.end());
