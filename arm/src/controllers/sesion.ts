import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { esRol, type Rol } from "./permisos";

/**
 * Sesión del panel: cookie firmada (HMAC) con usuario y vencimiento. httpOnly, sameSite estricta.
 * Una sola persona/clave por ahora (PANEL_USUARIO / PANEL_CLAVE en .env.local). La clave NUNCA va en el código.
 * Todo lo que mueve dinero (aprobar/rechazar) exige esta sesión y queda en la auditoría con el usuario.
 */
export const COOKIE = "nova_panel";
const HORAS = 8;

/** Negocio del administrador de la plataforma (PANEL_USUARIO). Los dueños traen el suyo en su sesión. */
export const TENANT_DEL_PANEL = process.env.PANEL_TENANT?.trim() || "demo";

/** Quién es y de QUÉ negocio. Viene de la cookie firmada: el navegador no puede cambiarlo. */
export type Sesion = { usuario: string; tenantId: string; rol: Rol };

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
  const u = process.env.PANEL_USUARIO?.trim();
  const c = process.env.PANEL_CLAVE;
  if (!u || !c) return false; // sin configurar, nadie entra
  // Se comparan ambas siempre (sin cortar en la primera) para no filtrar cuál falló por tiempo.
  const okU = iguales(usuario, u);
  const okC = iguales(clave, c);
  return okU && okC;
}

export function crearToken(s: Sesion): string {
  const exp = Date.now() + HORAS * 3_600_000;
  const cuerpo = Buffer.from(JSON.stringify({ u: s.usuario, t: s.tenantId, r: s.rol, exp })).toString("base64url");
  return `${cuerpo}.${firmar(cuerpo)}`;
}

export function leerToken(token: string | undefined): Sesion | null {
  if (!token) return null;
  const [cuerpo, firma] = token.split(".");
  if (!cuerpo || !firma || !iguales(firma, firmar(cuerpo))) return null;
  try {
    const { u, t, r, exp } = JSON.parse(Buffer.from(cuerpo, "base64url").toString());
    const valido =
      typeof u === "string" && typeof t === "string" && /^[a-z0-9_-]+$/i.test(t) && esRol(r) && typeof exp === "number" && exp > Date.now();
    return valido ? { usuario: u, tenantId: t, rol: r } : null;
  } catch {
    return null;
  }
}

/** Sesión válida (usuario + negocio), o null. */
export async function sesionActual(): Promise<Sesion | null> {
  await connection(); // la sesión depende de la petición y de la hora: nunca se prerenderiza
  return leerToken((await cookies()).get(COOKIE)?.value);
}

export const opcionesCookie = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: HORAS * 3600,
};
