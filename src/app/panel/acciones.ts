"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { decidirCita } from "@/mastra/agenda";
import { cerrarEscalamiento } from "@/mastra/datos";
import { avanzarEntrega } from "@/mastra/entregas";
import { preguntarAlAsistente } from "@/mastra/consultas";
import { editarProducto } from "@/mastra/gestion";
import { ajustarStock, fijarActivo } from "@/mastra/inventario";
import { aprobarComprobante, rechazarComprobante } from "@/mastra/pagos";
import { verificarCuenta } from "@/panel/cuentas";
import { esRol, puede, type Accion } from "@/panel/permisos";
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
    // Una cuenta con un rol desconocido NO entra (nunca se le da el rol más alto por omisión).
    if (c && esRol(c.rol)) sesion = { usuario: c.email, tenantId: c.tenantId, rol: c.rol };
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
async function personaConSesion(accion: Accion = "ver_panel"): Promise<Sesion> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  // Ocultar un botón no es seguridad: cada acción vuelve a comprobar que el ROL de la persona puede hacerla.
  if (!puede(s.rol, accion)) redirect("/panel");
  return s;
}

export async function aprobar(id: number) {
  const s = await personaConSesion("pagos");
  await aprobarComprobante(s.tenantId, id, s.usuario);
  revalidatePath("/panel");
}

export async function rechazar(id: number, datos: FormData) {
  const s = await personaConSesion("pagos");
  const motivo = String(datos.get("motivo") ?? "").trim();
  if (!motivo) return; // el motivo es obligatorio: el cliente debe saber qué corregir
  await rechazarComprobante(s.tenantId, id, s.usuario, motivo);
  revalidatePath("/panel");
}

export async function atender(id: number) {
  const s = await personaConSesion("casos");
  await cerrarEscalamiento(s.tenantId, id);
  revalidatePath("/panel");
}

/** Solo una persona con sesión confirma o cancela una cita (siempre dentro de SU negocio). */
export async function confirmarCita(id: number) {
  const s = await personaConSesion("citas");
  await decidirCita(s.tenantId, id, "confirmada", s.usuario);
  revalidatePath("/panel");
}

export async function cancelarCita(id: number) {
  const s = await personaConSesion("citas");
  await decidirCita(s.tenantId, id, "cancelada", s.usuario);
  revalidatePath("/panel");
}

// ---------- Inventario (solo dueño/admin) ----------

/** Entrada, salida o conteo físico de un producto. El historial guarda quién y por qué. */
export async function moverStock(productoId: string, datos: FormData) {
  const s = await personaConSesion("inventario");
  const tipo = String(datos.get("tipo") ?? "");
  if (tipo !== "entrada" && tipo !== "salida" && tipo !== "ajuste") return;
  const cantidad = Number(String(datos.get("cantidad") ?? "").trim());
  const r = await ajustarStock(s.tenantId, productoId, tipo, cantidad, s.usuario, String(datos.get("motivo") ?? ""));
  revalidatePath("/panel/inventario");
  if (!r.ok) redirect(`/panel/inventario?error=${encodeURIComponent(r.mensaje)}`);
}

export async function descontinuar(productoId: string) {
  const s = await personaConSesion("inventario");
  await fijarActivo(s.tenantId, productoId, false, s.usuario);
  revalidatePath("/panel/inventario");
}

export async function reactivar(productoId: string) {
  const s = await personaConSesion("inventario");
  await fijarActivo(s.tenantId, productoId, true, s.usuario);
  revalidatePath("/panel/inventario");
}

// ---------- Entregas (cualquier rol del negocio) ----------

/** Avanza un paso la entrega de un pedido pagado. `esperado` evita avanzar dos veces por un doble clic. */
export async function avanzarEntregaPanel(codigo: string, esperado: string) {
  const s = await personaConSesion("entregas");
  const r = await avanzarEntrega(s.tenantId, codigo, s.usuario, esperado);
  revalidatePath("/panel");
  if (!r.ok) redirect(`/panel?aviso=${encodeURIComponent(`${codigo}: ${r.mensaje}`)}`);
}

// ---------- Catálogo (solo el dueño de ese negocio) ----------

/** Corrige un producto. El stock NO se toca aquí (eso es el inventario, con historial). */
export async function guardarProducto(productoId: string, datos: FormData) {
  const s = await personaConSesion("catalogo");
  const texto = (k: string) => (datos.has(k) ? String(datos.get(k) ?? "") : undefined);
  const num = (k: string) => {
    const t = String(datos.get(k) ?? "").trim().replace(",", ".");
    return t === "" ? undefined : Number(t);
  };
  const r = await editarProducto(
    s.tenantId,
    productoId,
    { nombre: texto("nombre"), marca: texto("marca"), categoria: texto("categoria"), descripcion: texto("descripcion"), precioBs: num("precio"), mayoreoDesdeUnidades: num("mayoreo") },
    s.usuario,
  );
  revalidatePath("/panel/catalogo");
  const vuelta = String(datos.get("volver") ?? "/panel/catalogo");
  const base = vuelta.startsWith("/panel/catalogo") ? vuelta.split("#")[0].split("&aviso=")[0].split("?aviso=")[0] : "/panel/catalogo";
  const sep = base.includes("?") ? "&" : "?";
  redirect(`${base}${sep}${r.ok ? `ok=${encodeURIComponent(productoId)}` : `error=${encodeURIComponent(r.error)}`}`);
}

// ---------- Asistente de consulta (solo lectura) ----------

/** Responde una pregunta sobre el negocio de la sesión. No cambia nada; el negocio sale de la sesión, nunca del texto. */
export async function preguntar(texto: string): Promise<{ texto: string; origen: string }> {
  const s = await personaConSesion("ver_panel");
  return preguntarAlAsistente(s.tenantId, String(texto ?? ""));
}
