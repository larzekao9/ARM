"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cerrarEscalamiento } from "@/mastra/datos";
import { aprobarComprobante, rechazarComprobante } from "@/mastra/pagos";
import { verificarCuenta } from "@/panel/cuentas";
import { COOKIE, TENANT_DEL_PANEL, credencialesValidas, crearToken, opcionesCookie, sesionActual, type Sesion } from "@/panel/sesion";

/** Freno simple a la fuerza bruta: 5 intentos fallidos por minuto (en memoria; en producción, por IP en el borde). */
const intentos: number[] = [];

export async function entrar(_: unknown, datos: FormData) {
  const ahora = Date.now();
  while (intentos.length && ahora - intentos[0] > 60_000) intentos.shift();
  if (intentos.length >= 5) return { error: "Demasiados intentos. Espere un minuto." };

  const usuario = String(datos.get("usuario") ?? "").trim();
  const clave = String(datos.get("clave") ?? "");

  let sesion: Sesion | null = null;
  if (credencialesValidas(usuario, clave)) {
    // Administrador de la plataforma (PANEL_USUARIO / PANEL_CLAVE de .env.local).
    sesion = { usuario, tenantId: TENANT_DEL_PANEL, rol: "admin" };
  } else if (usuario.includes("@")) {
    // Dueño de un negocio: su sesión queda atada a SU negocio.
    const c = await verificarCuenta(usuario, clave);
    if (c) sesion = { usuario: c.email, tenantId: c.tenantId, rol: c.rol === "admin" ? "admin" : "dueno" };
  }
  if (!sesion) {
    intentos.push(ahora);
    return { error: "Usuario o clave incorrectos." };
  }
  (await cookies()).set(COOKIE, crearToken(sesion), opcionesCookie);
  redirect(sesion.rol === "admin" ? "/panel" : "/mi-negocio");
}

export async function salir() {
  (await cookies()).delete(COOKIE);
  redirect("/panel/login");
}

/** Toda acción que mueve dinero o cierra un caso exige sesión: sin ella no hace nada. */
async function personaConSesion(): Promise<Sesion> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  return s;
}

export async function aprobar(id: number) {
  const s = await personaConSesion();
  await aprobarComprobante(s.tenantId, id, s.usuario);
  revalidatePath("/panel");
}

export async function rechazar(id: number, datos: FormData) {
  const s = await personaConSesion();
  const motivo = String(datos.get("motivo") ?? "").trim();
  if (!motivo) return; // el motivo es obligatorio: el cliente debe saber qué corregir
  await rechazarComprobante(s.tenantId, id, s.usuario, motivo);
  revalidatePath("/panel");
}

export async function atender(id: number) {
  const s = await personaConSesion();
  await cerrarEscalamiento(s.tenantId, id);
  revalidatePath("/panel");
}
