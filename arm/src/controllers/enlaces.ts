"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { consumirEnlaceUnUso } from "@/models/plataforma";
import { CLAVE_MIN } from "@/models/cuentas";
import { esRol } from "./permisos";
import { COOKIE, crearToken, huellaDeClave, opcionesCookie } from "./sesion";

export type EstadoEnlace = { error?: string } | null;

export async function usarEnlace(_prev: EstadoEnlace, fd: FormData): Promise<EstadoEnlace> {
  const token = String(fd.get("token") ?? "").trim();
  const clave = String(fd.get("clave") ?? "");
  const repetir = String(fd.get("repetir") ?? "");

  if (clave.length < CLAVE_MIN) {
    return { error: `La clave debe tener al menos ${CLAVE_MIN} caracteres.` };
  }
  if (clave !== repetir) {
    return { error: "Las dos claves no coinciden." };
  }

  const r = await consumirEnlaceUnUso(token, clave);
  if (!r.ok) return { error: r.error };

  const rol = esRol(r.rol) ? r.rol : "dueno";
  (await cookies()).set(
    COOKIE,
    crearToken({ usuario: r.email, tenantId: r.tenantId, rol }, huellaDeClave(r.claveHash)),
    opcionesCookie,
  );
  redirect("/panel");
}
