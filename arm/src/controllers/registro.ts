"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PLANES, crearNegocioYCuenta, type Plan } from "@/models/cuentas";
import { COOKIE, crearToken, opcionesCookie } from "@/controllers/sesion";

/** Freno simple a altas masivas: 5 por minuto en este proceso (en producción, por IP en el borde + verificación de correo). */
const altas: number[] = [];

export async function registrar(_: unknown, datos: FormData) {
  // En producción nadie crea negocios solo, salvo que se abra a propósito (el pago de los planes es simulado).
  if (process.env.NODE_ENV === "production" && process.env.REGISTRO_ABIERTO !== "1") return { error: "El registro está cerrado. Escríbanos para crear su cuenta." };
  const ahora = Date.now();
  while (altas.length && ahora - altas[0] > 60_000) altas.shift();
  if (altas.length >= 5) return { error: "Demasiados registros seguidos. Espere un minuto." };
  // Campo trampa para bots: un humano no lo ve ni lo llena.
  if (String(datos.get("sitio_web") ?? "") !== "") return { error: "No se pudo completar el registro." };

  const plan = String(datos.get("plan") ?? "prueba") as Plan;
  if (plan !== "prueba" && datos.get("simulacion") !== "on") return { error: "Confirme que entiende que el pago es una simulación." };

  const r = await crearNegocioYCuenta({
    nombreNegocio: String(datos.get("negocio") ?? ""),
    rubro: String(datos.get("rubro") ?? ""),
    nombre: String(datos.get("nombre") ?? ""),
    email: String(datos.get("email") ?? ""),
    clave: String(datos.get("clave") ?? ""),
    plan: plan in PLANES ? plan : "prueba",
  });
  altas.push(ahora);
  if (!r.ok) return { error: r.error };

  (await cookies()).set(COOKIE, crearToken({ usuario: String(datos.get("email")).trim().toLowerCase(), tenantId: r.tenantId, rol: "dueno" }), opcionesCookie);
  redirect("/panel");
}
