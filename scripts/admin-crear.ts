/**
 * Crea una cuenta de superadministrador (/admin) por consola y muestra la clave temporal una vez.
 * Uso: npm run admin:crear -- correo@ejemplo.com "Nombre Completo"
 */
import { pool } from "../arm/src/models/db";
import { crearCuentaAdmin } from "../arm/src/models/plataforma";

async function main() {
  const [email, ...nombrePartes] = process.argv.slice(2);
  const nombre = nombrePartes.join(" ").trim();
  if (!email || !nombre) {
    console.error('Uso: npm run admin:crear -- correo@ejemplo.com "Nombre Completo"');
    process.exit(1);
  }
  const r = await crearCuentaAdmin(email, nombre, "consola");
  if (!r.ok) {
    console.error(`Error: ${r.error}`);
    process.exit(1);
  }
  console.log(`Administrador creado: ${r.email}`);
  console.log(`Clave temporal (se muestra una sola vez): ${r.claveTemporal}`);
  console.log("Al ingresar en /admin deberá cambiarla y activar el segundo paso.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => pool.end());
