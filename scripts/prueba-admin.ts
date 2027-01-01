/**
 * Pruebas de Fase 4 (ARM): ingreso /admin, TOTP sin repetición, bloqueo por intentos,
 * cookies cruzadas, enlaces de un solo uso concurrentes, vencimiento y soporte solo lectura.
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta, cuentaPorEmail } from "../arm/src/models/cuentas";
import {
  cambiarClaveAdmin,
  confirmarTotpAdmin,
  consumirEnlaceUnUso,
  consumirPasoTotp,
  contarIntentosAcceso,
  crearAccesoSoporte,
  crearCuentaAdmin,
  crearEnlaceUnUso,
  guardarTotpPendienteAdmin,
  hashRespaldo,
  registrarIntentoAcceso,
  verificarAccesoSoporte,
  verificarClaveAdmin,
} from "../arm/src/models/plataforma";
import { cifrar, codigoTotp, descifrar, nuevoSecretoTotp, verificarTotp } from "../arm/src/services/totp";
import { crearTokenAdmin, verificarTokenAdmin } from "../arm/src/controllers/admin/sesion";
import { crearToken, verificarTokenActivo } from "../arm/src/controllers/sesion";
import { puede, puedeEscribir } from "../arm/src/controllers/permisos";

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
  const uniq = `adm_${Date.now()}`;
  process.env.ADMIN_SECRET = "secreto-admin-de-prueba-32-caracteres-ok!";
  process.env.PANEL_SECRET = "secreto-panel-de-prueba-32-caracteres-ok!";

  let adminId = 0;
  const adminEmail = `${uniq}@admin.bo`;

  await caso("TOTP RFC 6238 y cifrado AES-256-GCM", async () => {
    const secreto = nuevoSecretoTotp();
    const paso = Math.floor(Date.now() / 30_000);
    const cod = codigoTotp(secreto, paso);
    assert.equal(cod.length, 6);
    assert.equal(verificarTotp(secreto, cod, 0, paso * 30_000), paso);
    assert.equal(verificarTotp(secreto, cod, paso, paso * 30_000), null);
    const enc = cifrar(secreto, process.env.ADMIN_SECRET!);
    assert.equal(descifrar(enc, process.env.ADMIN_SECRET!), secreto);
  });

  await caso("ingreso completo de /admin + códigos TOTP repetidos concurrentes", async () => {
    const creado = await crearCuentaAdmin(adminEmail, "Admin Prueba");
    assert.equal(creado.ok, true);
    if (!creado.ok) return;
    adminId = creado.id;

    const verif = await verificarClaveAdmin(adminEmail, creado.claveTemporal);
    assert.ok(verif);
    assert.equal(verif.debeCambiarClave, true);

    const sv2 = await cambiarClaveAdmin(adminId, "una-clave-muy-larga-15+");
    assert.equal(sv2, 2);

    const secreto = nuevoSecretoTotp();
    await guardarTotpPendienteAdmin(adminId, cifrar(secreto, process.env.ADMIN_SECRET!));
    const paso1 = Math.floor(Date.now() / 30_000) - 1;
    const okConf = await confirmarTotpAdmin(adminId, paso1, [hashRespaldo("AAAA-BBBB")]);
    assert.equal(okConf, true);

    // Dos usos simultáneos del mismo paso TOTP: solo entra uno
    const paso2 = paso1 + 1;
    const [u1, u2] = await Promise.all([
      consumirPasoTotp(adminId, paso2),
      consumirPasoTotp(adminId, paso2),
    ]);
    assert.equal(Number(u1) + Number(u2), 1);

    // Cookie válida vs sesión vieja (sv=1 revocada al cambiar clave)
    const tokViejo = crearTokenAdmin({ id: adminId, sv: 1, etapa: "ok" });
    assert.equal(await verificarTokenAdmin(tokViejo), null);
    const tokOk = crearTokenAdmin({ id: adminId, sv: sv2, etapa: "ok" });
    const ses = await verificarTokenAdmin(tokOk);
    assert.ok(ses);
    assert.equal(ses.email, adminEmail);
  });

  await caso("bloqueo por intentos en intentos_acceso", async () => {
    const clave = `admin_login:${uniq}`;
    for (let i = 0; i < 5; i++) await registrarIntentoAcceso(clave);
    const n = await contarIntentosAcceso(clave, 60_000);
    assert.equal(n, 5);
  });

  await caso("cookies cruzadas (/panel no abre /admin ni al revés)", async () => {
    const tokPanel = crearToken({ usuario: adminEmail, tenantId: "demo", rol: "dueno" }, "huella");
    assert.equal(await verificarTokenAdmin(tokPanel), null);
    const tokAdmin = crearTokenAdmin({ id: adminId, sv: 2, etapa: "ok" });
    assert.equal(await verificarTokenActivo(tokAdmin), null);
  });

  let tenantId = "";
  await caso("enlaces de un solo uso: dos usos a la vez solo consumen uno", async () => {
    const alta = await crearNegocioYCuenta({
      nombreNegocio: `Inv ${uniq}`,
      rubro: "Tienda",
      nombre: "Rosa",
      email: `rosa_${uniq}@ejemplo.bo`,
      clave: "clave-temporal-inicial",
      plan: "prueba",
    });
    assert.equal(alta.ok, true);
    if (!alta.ok) return;
    tenantId = alta.tenantId;
    const cuenta = await cuentaPorEmail(`rosa_${uniq}@ejemplo.bo`);
    assert.ok(cuenta);

    const { token } = await crearEnlaceUnUso(cuenta.id, "invitacion", adminEmail, tenantId);
    const [r1, r2] = await Promise.all([
      consumirEnlaceUnUso(token, "nueva-clave-segura-1"),
      consumirEnlaceUnUso(token, "nueva-clave-segura-2"),
    ]);
    assert.equal(Number(r1.ok) + Number(r2.ok), 1);
  });

  await caso("soporte: permisos de solo lectura, verificación en BD y vencimiento", async () => {
    assert.equal(puede("soporte", "ver_panel"), true);
    assert.equal(puede("soporte", "pagos"), false);
    assert.equal(puedeEscribir("soporte"), false);
    assert.equal(puedeEscribir("dueno"), true);

    const acc = await crearAccesoSoporte(adminId, adminEmail, tenantId, "Ayudar a revisar el catálogo");
    const v1 = await verificarAccesoSoporte(acc.id, tenantId);
    assert.equal(v1.valido, true);

    const tokSoporte = crearToken(
      { usuario: adminEmail, tenantId, rol: "soporte", accesoSoporteId: acc.id },
      acc.id,
    );
    const ses = await verificarTokenActivo(tokSoporte);
    assert.ok(ses);
    assert.equal(ses.rol, "soporte");

    // Simular vencimiento del acceso -> token deja de servir al instante
    await db
      .update(schema.accesosSoporte)
      .set({ expiraEn: new Date(Date.now() - 1000) })
      .where(eq(schema.accesosSoporte.id, acc.id));
    assert.equal(await verificarTokenActivo(tokSoporte), null);
  });

  if (tenantId) await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).catch(() => {});
  if (adminId) await db.delete(schema.cuentasAdmin).where(eq(schema.cuentasAdmin.id, adminId)).catch(() => {});
  process.exit(mal ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
