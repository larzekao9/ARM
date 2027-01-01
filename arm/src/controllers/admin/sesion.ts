import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { buscarAdminPorId } from "@/models/plataforma";

export const COOKIE_ADMIN = "arm_admin";
const HORAS_ADMIN = 8;

export type EtapaAdmin = "clave" | "totp" | "ok";

export type SesionAdmin = {
  id: number;
  email: string;
  nombre: string;
  sesionVersion: number;
  etapa: EtapaAdmin;
  debeCambiarClave: boolean;
  totpConfirmado: boolean;
  totpCifrado: string | null;
};

export function adminConfigurado(): boolean {
  const s = process.env.ADMIN_SECRET?.trim() ?? "";
  return s.length >= 32;
}

export function secretoAdmin(): string {
  const s = process.env.ADMIN_SECRET?.trim() ?? "";
  if (s.length < 32) throw new Error("Falta ADMIN_SECRET (mínimo 32 caracteres)");
  return s;
}

const claveCookie = () => Buffer.from(hkdfSync("sha256", secretoAdmin(), "", "arm:admin:cookie", 32));

const firmar = (cuerpo: string) => createHmac("sha256", claveCookie()).update(cuerpo).digest("base64url");

const iguales = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function crearTokenAdmin(p: { id: number; sv: number; etapa: EtapaAdmin }): string {
  const exp = Date.now() + HORAS_ADMIN * 3_600_000;
  const cuerpo = Buffer.from(JSON.stringify({ id: p.id, sv: p.sv, e: p.etapa, exp })).toString("base64url");
  return `${cuerpo}.${firmar(cuerpo)}`;
}

export async function verificarTokenAdmin(token: string | undefined): Promise<SesionAdmin | null> {
  if (!token || !adminConfigurado()) return null;
  const [cuerpo, firma] = token.split(".");
  if (!cuerpo || !firma || !iguales(firma, firmar(cuerpo))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cuerpo, "base64url").toString()) as {
      id?: unknown;
      sv?: unknown;
      e?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.id !== "number" ||
      typeof parsed.sv !== "number" ||
      (parsed.e !== "clave" && parsed.e !== "totp" && parsed.e !== "ok") ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    const admin = await buscarAdminPorId(parsed.id);
    if (!admin || !admin.activa || admin.sesionVersion !== parsed.sv) return null;
    return {
      id: admin.id,
      email: admin.email,
      nombre: admin.nombre,
      sesionVersion: admin.sesionVersion,
      etapa: parsed.e,
      debeCambiarClave: admin.debeCambiarClave,
      totpConfirmado: Boolean(admin.totpConfirmadoEn),
      totpCifrado: admin.totpCifrado,
    };
  } catch {
    return null;
  }
}

const adminDeSolicitud = cache(async (): Promise<SesionAdmin | null> => {
  const token = (await cookies()).get(COOKIE_ADMIN)?.value;
  return verificarTokenAdmin(token);
});

export async function adminActual(): Promise<SesionAdmin | null> {
  await connection();
  return adminDeSolicitud();
}

/**
 * En la computadora del dueño (desarrollo y abierto como localhost) basta correo y clave.
 * En producción, por la red o por un túnel, el segundo paso es siempre obligatorio.
 */
export async function ingresoSencillo(): Promise<boolean> {
  if (process.env.NODE_ENV !== "development") return false;
  const h = await headers();
  return [h.get("host"), h.get("x-forwarded-host")]
    .filter((v): v is string => v !== null)
    .every((v) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(v));
}

/** Exige sesión de administrador completamente autenticada (`etapa === "ok"`). */
export async function exigirAdmin(): Promise<SesionAdmin> {
  // La imagen se compila sin secretos: sin esto, Next deja fija la redirección a /admin/login.
  await connection();
  if (!adminConfigurado()) redirect("/admin/login");
  const s = await adminActual();
  if (!s) redirect("/admin/login");
  if (s.debeCambiarClave || s.etapa === "clave") redirect("/admin/primer-acceso");
  if ((!s.totpConfirmado || s.etapa === "totp") && !(await ingresoSencillo())) redirect("/admin/segundo-paso");
  return s;
}

export const opcionesCookieAdmin = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/admin",
  maxAge: HORAS_ADMIN * 3600,
};
