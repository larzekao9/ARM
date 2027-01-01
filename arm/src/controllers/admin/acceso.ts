"use server";

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  cambiarClaveAdmin,
  CLAVE_ADMIN_MIN,
  CLAVE_ADMIN_MIN_LOCAL,
  confirmarTotpAdmin,
  consumirIntentoAcceso,
  consumirPasoTotp,
  consumirRespaldoAdmin,
  guardarTotpPendienteAdmin,
  hashRespaldo,
  verificarClaveAdmin,
} from "@/models/plataforma";
import { normalizarEmail } from "@/models/cuentas";
import { cifrar, descifrar, nuevoSecretoTotp, verificarTotp } from "@/services/totp";
import {
  adminActual,
  adminConfigurado,
  COOKIE_ADMIN,
  crearTokenAdmin,
  ingresoSencillo,
  opcionesCookieAdmin,
  secretoAdmin,
} from "./sesion";

export type EstadoAccesoAdmin = { error?: string; respaldos?: string[] } | null;

const ERROR_GENERICO = "Correo o clave incorrectos.";

export async function entrarAdmin(_prev: EstadoAccesoAdmin, fd: FormData): Promise<EstadoAccesoAdmin> {
  if (!adminConfigurado()) return { error: "La administración no está configurada en este servidor." };
  const email = normalizarEmail(String(fd.get("email") ?? ""));
  const clave = String(fd.get("clave") ?? "");
  if (!email || !clave) return { error: ERROR_GENERICO };

  const claveIntento = `admin_login:${email}`;
  if (!(await consumirIntentoAcceso(claveIntento, 5, 20))) {
    return { error: "Demasiados intentos. Espere unos minutos antes de volver a intentar." };
  }

  const admin = await verificarClaveAdmin(email, clave);
  if (!admin) return { error: ERROR_GENERICO };

  const etapa = admin.debeCambiarClave ? "clave" : "totp";
  if (etapa === "totp" && !admin.totpCifrado) {
    await guardarTotpPendienteAdmin(admin.id, cifrar(nuevoSecretoTotp(), secretoAdmin()));
  }

  (await cookies()).set(
    COOKIE_ADMIN,
    crearTokenAdmin({ id: admin.id, sv: admin.sesionVersion, etapa }),
    opcionesCookieAdmin,
  );
  if (etapa === "clave") redirect("/admin/primer-acceso");
  redirect((await ingresoSencillo()) ? "/admin" : "/admin/segundo-paso");
}

export async function cambiarClavePrimerAcceso(
  _prev: EstadoAccesoAdmin,
  fd: FormData,
): Promise<EstadoAccesoAdmin> {
  const s = await adminActual();
  if (!s) redirect("/admin/login");
  if (!s.debeCambiarClave) redirect("/admin/segundo-paso");
  const nueva = String(fd.get("nueva") ?? "");
  const repetir = String(fd.get("repetir") ?? "");
  const sencillo = await ingresoSencillo();
  const minimo = sencillo ? CLAVE_ADMIN_MIN_LOCAL : CLAVE_ADMIN_MIN;
  if (nueva.length < minimo) {
    return { error: `La clave debe tener al menos ${minimo} caracteres.` };
  }
  if (nueva !== repetir) return { error: "Las claves no coinciden." };

  const nuevaSv = await cambiarClaveAdmin(s.id, nueva, minimo);
  if (!s.totpCifrado) {
    await guardarTotpPendienteAdmin(s.id, cifrar(nuevoSecretoTotp(), secretoAdmin()));
  }
  (await cookies()).set(
    COOKIE_ADMIN,
    crearTokenAdmin({ id: s.id, sv: nuevaSv, etapa: "totp" }),
    opcionesCookieAdmin,
  );
  redirect(sencillo ? "/admin" : "/admin/segundo-paso");
}

function generarRespaldos(): string[] {
  return Array.from({ length: 8 }, () => {
    const hex = randomBytes(4).toString("hex").toUpperCase();
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
  });
}

export async function verificarSegundoPasoAdmin(
  _prev: EstadoAccesoAdmin,
  fd: FormData,
): Promise<EstadoAccesoAdmin> {
  const s = await adminActual();
  if (!s) redirect("/admin/login");
  if (s.debeCambiarClave) redirect("/admin/primer-acceso");
  if (!s.totpCifrado) return { error: "Falta configurar el segundo paso." };

  if (!(await consumirIntentoAcceso(`admin_totp:${s.id}`, 5, 20))) {
    return { error: "Demasiados intentos. Espere unos minutos antes de volver a intentar." };
  }

  const codigo = String(fd.get("codigo") ?? "").trim();
  const secreto = descifrar(s.totpCifrado, secretoAdmin());

  if (!s.totpConfirmado) {
    const paso = verificarTotp(secreto, codigo, 0);
    if (paso === null) return { error: "El código de 6 dígitos no coincide. Intente con el actual." };
    const respaldos = generarRespaldos();
    const ok = await confirmarTotpAdmin(s.id, paso, respaldos.map(hashRespaldo));
    if (!ok) return { error: "Ese código ya fue utilizado. Espere el siguiente." };
    (await cookies()).set(
      COOKIE_ADMIN,
      crearTokenAdmin({ id: s.id, sv: s.sesionVersion, etapa: "ok" }),
      opcionesCookieAdmin,
    );
    return { respaldos };
  }

  // Ingreso normal: TOTP de 6 dígitos o código de respaldo
  const paso = verificarTotp(secreto, codigo, 0);
  if (paso !== null) {
    const ok = await consumirPasoTotp(s.id, paso);
    if (!ok) return { error: "Ese código ya fue utilizado. Espere el siguiente." };
  } else {
    const okRespaldo = await consumirRespaldoAdmin(s.id, codigo);
    if (!okRespaldo) return { error: "Código incorrecto." };
  }

  (await cookies()).set(
    COOKIE_ADMIN,
    crearTokenAdmin({ id: s.id, sv: s.sesionVersion, etapa: "ok" }),
    opcionesCookieAdmin,
  );
  redirect("/admin");
}

export async function salirAdmin() {
  (await cookies()).set(COOKIE_ADMIN, "", { ...opcionesCookieAdmin, maxAge: 0 });
  redirect("/admin/login");
}
