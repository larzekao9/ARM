"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  guardarDatosNegocio, guardarEntregaNegocio, guardarHorarioNegocio, guardarPagosNegocio, guardarPaisNegocio, guardarTiendaNegocio, guardarUbicacionNegocio, type ResultadoGuardado,
} from "@/models/negocio";
import { actualizarFuente, crearFuente, eliminarFuente, publicarFuente } from "@/models/conocimiento";
import { DIAS, horarioVacio } from "@/models/configuracion";
import { puede, puedeEscribir } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";
import { intentarSincronizarAhora } from "@/casos-de-uso/sincronizar-agente";

/**
 * Acciones de «Configuración». TODAS toman el negocio de la SESIÓN (cookie firmada), nunca de un campo del formulario.
 */
export type Resultado = { ok?: string; error?: string } | null;

async function sesionConfig() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, "config")) redirect("/panel");
  if (!puedeEscribir(s.rol)) {
    redirect(`/panel/configuracion?aviso=${encodeURIComponent("Está en modo de solo lectura.")}`);
  }
  return s;
}

function responder(r: ResultadoGuardado): Resultado {
  if (!r.ok) return { error: r.error };
  revalidatePath("/panel/configuracion");
  return { ok: r.mensaje };
}

export async function guardarNegocio(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  const r = await guardarDatosNegocio(s.tenantId, { nombre: f.get("nombre"), rubro: f.get("rubro") }, s.usuario);
  if (r.ok) await intentarSincronizarAhora(s.tenantId);
  return responder(r);
}

export async function guardarPais(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  const r = await guardarPaisNegocio(s.tenantId, { pais: f.get("pais"), moneda: f.get("moneda") }, s.usuario);
  if (r.ok) await intentarSincronizarAhora(s.tenantId);
  return responder(r);
}

export async function guardarHorario(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  const horario = horarioVacio();
  for (const d of DIAS) {
    if (f.get(`${d}_cerrado`) === "on") continue;
    for (const n of ["1", "2"]) {
      const desde = String(f.get(`${d}_d${n}`) ?? "");
      const hasta = String(f.get(`${d}_h${n}`) ?? "");
      if (desde || hasta) horario[d].push({ desde, hasta });
    }
  }
  const r = await guardarHorarioNegocio(s.tenantId, horario, s.usuario);
  if (r.ok) await intentarSincronizarAhora(s.tenantId);
  return responder(r);
}

export async function guardarUbicacion(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  return responder(await guardarUbicacionNegocio(s.tenantId, { direccion: f.get("direccion"), ciudad: f.get("ciudad"), pais: f.get("pais"), link: f.get("link") }, s.usuario));
}

export async function guardarPagos(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  const archivo = f.get("qr_imagen");
  const imagenQr = archivo instanceof File && archivo.size > 0 ? Buffer.from(await archivo.arrayBuffer()) : null;
  return responder(
    await guardarPagosNegocio(
      s.tenantId,
      { qr: f.get("qr") === "on", titular: f.get("qr_titular"), cuenta: f.get("qr_cuenta"), efectivo: f.get("efectivo") === "on", imagenQr, confirmaVigencia: f.get("qr_vigente") === "on" },
      s.usuario,
    ),
  );
}

export async function guardarEntrega(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  return responder(await guardarEntregaNegocio(s.tenantId, f.get("delivery") === "on", s.usuario));
}

export async function guardarTienda(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  return responder(
    await guardarTiendaNegocio(
      s.tenantId,
      { activa: f.get("activa") === "on", slug: f.get("slug"), whatsapp: f.get("whatsapp") },
      s.usuario,
    ),
  );
}

/** La política queda en BORRADOR: el agente no la usa hasta que el dueño la publica. */
export async function agregarPolitica(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  const r = await crearFuente(s.tenantId, { titulo: String(f.get("titulo") ?? ""), texto: String(f.get("texto") ?? "") });
  if (!r.ok) return { error: r.error };
  revalidatePath("/panel/configuracion");
  return { ok: "Guardada como borrador. Revísela y pulse Publicar." };
}

export async function editarPolitica(_: unknown, f: FormData): Promise<Resultado> {
  const s = await sesionConfig();
  const id = Number(f.get("id"));
  if (!Number.isInteger(id)) return { error: "Política no válida." };
  const r = await actualizarFuente(s.tenantId, id, { titulo: String(f.get("titulo") ?? ""), texto: String(f.get("texto") ?? "") });
  if (!r.ok) return { error: r.error };
  revalidatePath("/panel/configuracion");
  return { ok: "Cambios guardados." };
}

export async function publicarPolitica(f: FormData): Promise<void> {
  const s = await sesionConfig();
  const id = Number(f.get("id"));
  if (Number.isInteger(id)) await publicarFuente(s.tenantId, id);
  revalidatePath("/panel/configuracion");
}

export async function eliminarPolitica(f: FormData): Promise<void> {
  const s = await sesionConfig();
  const id = Number(f.get("id"));
  if (Number.isInteger(id)) await eliminarFuente(s.tenantId, id);
  revalidatePath("/panel/configuracion");
}
