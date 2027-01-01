/**
 * Restablece la clave de un administrador (/admin) y borra su segundo paso.
 * Uso: npm run admin:restablecer -- correo@ejemplo.com
 */
import { pool } from "../arm/src/models/db";
import { restablecerAdminPorEmail } from "../arm/src/models/plataforma";

async function main() {
  const [email] = process.argv.slice(2);
  if (!email) {
    console.error("Uso: npm run admin:restablecer -- correo@ejemplo.com");
    process.exit(1);
  }
  const r = await restablecerAdminPorEmail(email, "consola");
  if (!r.ok) {
    console.error(`Error: ${r.error}`);
    process.exit(1);
  }
  console.log(`Administrador restablecido: ${r.email}`);
  console.log(`Nueva clave temporal (se muestra una sola vez): ${r.claveTemporal}`);
  console.log("Su segundo paso anterior fue borrado y deberá configurarlo de nuevo.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => pool.end());
