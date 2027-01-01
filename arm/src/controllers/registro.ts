"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { crearNegocioYCuenta } from "@/models/cuentas";
import { cambiarPlanNegocio, existenTablasPlataforma } from "@/models/plataforma";
import { COOKIE, crearToken, huellaDeClave, opcionesCookie } from "@/controllers/sesion";

/** Freno simple a altas masivas: 5 por minuto en este proceso (en producción, por IP en el borde). */
const altas: number[] = [];

export type ResultadoRegistro = {
  error: string;
  campo?: "negocio" | "rubro" | "nombre" | "email" | "clave";
  cuentaExiste?: boolean;
};

function campoDeError(mensaje: string): ResultadoRegistro["campo"] {
  const m = mensaje.toLowerCase();
  if (m.includes("negocio")) return "negocio";
  if (m.includes("dedica") || m.includes("rubro")) return "rubro";
  if (m.includes("correo")) return "email";
  if (m.includes("clave")) return "clave";
  if (m.includes("nombre")) return "nombre";
  return undefined;
}

export async function registrar(_: unknown, datos: FormData): Promise<ResultadoRegistro> {
  // En producción el registro público está cerrado salvo REGISTRO_ABIERTO=1.
  if (process.env.NODE_ENV === "production" && process.env.REGISTRO_ABIERTO !== "1") {
    return { error: "El registro está cerrado. Escríbanos para crear su cuenta." };
  }
  const ahora = Date.now();
  while (altas.length && ahora - altas[0] > 60_000) altas.shift();
  if (altas.length >= 5) return { error: "Demasiados registros seguidos. Espere un minuto." };
  // Campo trampa para bots: un humano no lo ve ni lo llena.
  if (String(datos.get("sitio_web") ?? "") !== "") return { error: "No se pudo completar el registro." };

  // El registro público crea siempre el plan Prueba por 14 días (8.1).
  const r = await crearNegocioYCuenta({
    nombreNegocio: String(datos.get("negocio") ?? ""),
    rubro: String(datos.get("rubro") ?? ""),
    nombre: String(datos.get("nombre") ?? ""),
    email: String(datos.get("email") ?? ""),
    clave: String(datos.get("clave") ?? ""),
    plan: "prueba",
    pais: String(datos.get("pais") ?? "") || undefined,
    moneda: String(datos.get("moneda") ?? "") || undefined,
  });
  altas.push(ahora);
  if (!r.ok) {
    const cuentaExiste = r.error.toLowerCase().includes("ya existe una cuenta");
    return { error: r.error, campo: campoDeError(r.error), cuentaExiste };
  }

  if (await existenTablasPlataforma()) {
    const vence14 = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    await cambiarPlanNegocio(r.tenantId, "prueba", "registro", vence14);
  }

  (await cookies()).set(
    COOKIE,
    crearToken(
      { usuario: String(datos.get("email")).trim().toLowerCase(), tenantId: r.tenantId, rol: "dueno" },
      huellaDeClave(r.claveHash),
    ),
    opcionesCookie,
  );
  redirect("/panel");
}
