import { createHmac, timingSafeEqual } from "node:crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { cuentaPorEmail } from "@/models/cuentas";
import { verificarAccesoSoporte } from "@/models/plataforma";
import { esRol, type Rol } from "./permisos";

/**
 * Sesión del panel: cookie firmada (HMAC) con usuario y vencimiento. httpOnly, sameSite estricta.
 * Soporta dueños, administrador local (desarrollo o PANEL_ADMIN_LOCAL=1) y soporte en solo lectura.
 */
export const COOKIE = "nova_panel";
const HORAS = 8;

/** Negocio del administrador de la plataforma (PANEL_USUARIO). Los dueños traen el suyo en su sesión. */
export const TENANT_DEL_PANEL = process.env.PANEL_TENANT?.trim() || "demo";

/** Quién es y de QUÉ negocio. Viene de la cookie firmada: el navegador no puede cambiarlo. */
export type Sesion = {
  usuario: string;
  tenantId: string;
  rol: Rol;
  accesoSoporteId?: string;
  soporteExpiraEn?: string;
  soporteMinutosRestantes?: number;
};

const secreto = () => {
  const s = process.env.PANEL_SECRET?.trim();
  if (!s || s.length < 32) throw new Error("Falta PANEL_SECRET (mínimo 32 caracteres) en .env.local");
  return s;
};

const firmar = (datos: string) => createHmac("sha256", secreto()).update(datos).digest("base64url");

const iguales = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function credencialesValidas(usuario: string, clave: string): boolean {
  if (process.env.NODE_ENV === "production" && process.env.PANEL_ADMIN_LOCAL !== "1") {
    return false;
  }
  const u = process.env.PANEL_USUARIO?.trim();
  const c = process.env.PANEL_CLAVE;
  if (!u || !c) return false;
  const okU = iguales(usuario, u);
  const okC = iguales(clave, c);
  return okU && okC;
}

/** Huella corta de la clave (o hash de clave) para cortar sesiones al cambiarla, sin columnas nuevas. */
export function huellaDeClave(claveOHash: string): string {
  return createHmac("sha256", secreto()).update(`sesion:${claveOHash}`).digest("base64url").slice(0, 16);
}

export function crearToken(s: Sesion, huella?: string, duracionMs = HORAS * 3_600_000): string {
  const exp = Date.now() + duracionMs;
  const payload: Record<string, unknown> = { u: s.usuario, t: s.tenantId, r: s.rol, exp };
  if (huella) payload.h = huella;
  if (s.accesoSoporteId) payload.a = s.accesoSoporteId;
  const cuerpo = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${cuerpo}.${firmar(cuerpo)}`;
}

function leerTokenInterno(token: string | undefined): (Sesion & { huella: string | null }) | null {
  if (!token) return null;
  const [cuerpo, firma] = token.split(".");
  if (!cuerpo || !firma || !iguales(firma, firmar(cuerpo))) return null;
  try {
    const { u, t, r, exp, h, a } = JSON.parse(Buffer.from(cuerpo, "base64url").toString());
    const valido =
      typeof u === "string" &&
      typeof t === "string" &&
      /^[a-z0-9_-]+$/i.test(t) &&
      esRol(r) &&
      typeof exp === "number" &&
      exp > Date.now();
    if (!valido) return null;
    return {
      usuario: u,
      tenantId: t,
      rol: r,
      huella: typeof h === "string" && h.length > 0 ? h : null,
      accesoSoporteId: typeof a === "string" && a.length > 0 ? a : undefined,
    };
  } catch {
    return null;
  }
}

export function leerToken(token: string | undefined): Sesion | null {
  const r = leerTokenInterno(token);
  if (!r) return null;
  return {
    usuario: r.usuario,
    tenantId: r.tenantId,
    rol: r.rol,
    ...(r.accesoSoporteId ? { accesoSoporteId: r.accesoSoporteId } : {}),
  };
}

/**
 * Comprueba que el token sea válido y siga vigente en la base de datos en cada solicitud.
 */
export async function verificarTokenActivo(token: string | undefined): Promise<Sesion | null> {
  const parsed = leerTokenInterno(token);
  if (!parsed || !parsed.huella) return null;

  if (parsed.rol === "soporte") {
    const accesoId = parsed.accesoSoporteId;
    if (!accesoId) return null;
    const v = await verificarAccesoSoporte(accesoId, parsed.tenantId);
    if (!v.valido) return null;
    return {
      usuario: parsed.usuario,
      tenantId: parsed.tenantId,
      rol: "soporte",
      accesoSoporteId: accesoId,
      soporteExpiraEn: v.expiraEn.toISOString(),
      soporteMinutosRestantes: Math.max(1, Math.ceil((v.expiraEn.getTime() - Date.now()) / 60_000)),
    };
  }

  const adminUser = process.env.PANEL_USUARIO?.trim();
  const adminClave = process.env.PANEL_CLAVE;
  if (parsed.rol === "admin" && adminUser && adminClave && iguales(parsed.usuario, adminUser)) {
    if (process.env.NODE_ENV === "production" && process.env.PANEL_ADMIN_LOCAL !== "1") {
      return null;
    }
    const esperada = huellaDeClave(adminClave);
    return iguales(parsed.huella, esperada) ? { usuario: parsed.usuario, tenantId: parsed.tenantId, rol: "admin" } : null;
  }

  const cuenta = await cuentaPorEmail(parsed.usuario);
  if (!cuenta || !esRol(cuenta.rol)) return null;
  const esperada = huellaDeClave(cuenta.claveHash);
  if (!iguales(parsed.huella, esperada)) return null;
  return { usuario: cuenta.email, tenantId: cuenta.tenantId, rol: cuenta.rol };
}

const sesionDeSolicitud = cache(async (): Promise<Sesion | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  return verificarTokenActivo(token);
});

/** Sesión válida y vigente (usuario + negocio), o null. Una sola consulta por solicitud. */
export async function sesionActual(): Promise<Sesion | null> {
  await connection();
  return sesionDeSolicitud();
}

export const opcionesCookie = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: HORAS * 3600,
};
