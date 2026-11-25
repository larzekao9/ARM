import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";

/**
 * Cuentas de los dueños de negocio. Cada cuenta pertenece a UN negocio (tenant): desde la sesión se sabe a cuál,
 * y nada de lo que el navegador envíe puede cambiarlo. Las claves se guardan con scrypt + sal propia.
 */

const CLAVE_MIN = 10;
const EMAIL_OK = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export function hashClave(clave: string): string {
  const sal = randomBytes(16);
  const h = scryptSync(clave, sal, 64);
  return `scrypt$${sal.toString("hex")}$${h.toString("hex")}`;
}

export function claveCorrecta(clave: string, guardado: string): boolean {
  const [alg, salHex, hHex] = guardado.split("$");
  if (alg !== "scrypt" || !salHex || !hHex) return false;
  const esperado = Buffer.from(hHex, "hex");
  const h = scryptSync(clave, Buffer.from(salHex, "hex"), esperado.length);
  return timingSafeEqual(h, esperado);
}

// Hash de relleno: si el email no existe se compara igual, para no revelar por tiempo qué emails están registrados.
const HASH_FALSO = hashClave("relleno-para-igualar-tiempos");

export const normalizarEmail = (e: string) => e.trim().toLowerCase();

/** "Barbería Don Pepe" → "barberia-don-pepe-4f2a" (único y seguro para usar como tenantId). */
export function crearTenantId(nombre: string): string {
  const base = nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter(Boolean)
    .join("-")
    .slice(0, 32);
  return `${base || "negocio"}-${randomBytes(2).toString("hex")}`;
}

export type Plan = "prueba" | "basico" | "pro";
export const PLANES: Record<Plan, { nombre: string; precio: string; incluye: string[]; maxProductos: number }> = {
  prueba: { nombre: "Prueba", precio: "Gratis (por ahora)", incluye: ["1 agente", "Hasta 100 productos", "Chat de prueba"], maxProductos: 100 },
  basico: { nombre: "Básico", precio: "Bs 199 / mes (simulado)", incluye: ["1 agente en WhatsApp", "Hasta 500 productos", "Cobro verificado"], maxProductos: 500 },
  pro: { nombre: "Pro", precio: "Bs 499 / mes (simulado)", incluye: ["Agentes ilimitados", "Catálogo ilimitado", "Soporte prioritario"], maxProductos: 50_000 },
};

/** Configuración inicial de un negocio nuevo: neutra, para que el dueño la complete. */
export function configInicial(nombreNegocio: string, rubro: string) {
  return {
    negocio: { nombre: nombreNegocio, rubro, ciudad: "", moneda: "Bs" },
    agente: { nombre: "Nova", tono: "Cercano y respetuoso, trato de usted, mensajes cortos y completos, sin exceso de emojis." },
    horario_atencion: { texto: "", fuera_de_horario: "Nova atiende las 24 horas; las personas del equipo responden en horario de atención." },
    metodos_pago: [] as Array<{ tipo: string; nombre: string; detalle: string }>,
    destinatarios_validos: [nombreNegocio],
    politicas: {
      mayoreo_desde_unidades_default: 5,
      mayoreo: "Desde ciertas cantidades, o ante un pedido grande, lo decide una persona: Nova no fija precio especial.",
      descuentos: "Nova no ofrece ni negocia descuentos. Los decide una persona.",
      pago: "Nova nunca confirma pagos: una persona valida el comprobante.",
    },
  };
}

export type DatosAlta = { nombreNegocio: string; rubro: string; nombre: string; email: string; clave: string; plan: Plan };

export function validarAlta(d: DatosAlta): string | null {
  if (d.nombreNegocio.trim().length < 2 || d.nombreNegocio.length > 80) return "Escriba el nombre de su negocio (2 a 80 letras).";
  if (d.rubro.trim().length < 2 || d.rubro.length > 60) return "Indique a qué se dedica su negocio.";
  if (d.nombre.trim().length < 2 || d.nombre.length > 80) return "Escriba su nombre.";
  if (!EMAIL_OK.test(normalizarEmail(d.email))) return "El correo no parece válido.";
  if (d.clave.length < CLAVE_MIN) return `La clave debe tener al menos ${CLAVE_MIN} caracteres.`;
  if (!(d.plan in PLANES)) return "Plan no válido.";
  return null;
}

/** Crea el negocio (en borrador) y la cuenta del dueño, en una sola transacción. */
export async function crearNegocioYCuenta(d: DatosAlta): Promise<{ ok: true; tenantId: string } | { ok: false; error: string }> {
  const error = validarAlta(d);
  if (error) return { ok: false, error };
  const email = normalizarEmail(d.email);

  const [existente] = await db.select({ id: schema.cuentas.id }).from(schema.cuentas).where(eq(schema.cuentas.email, email));
  if (existente) return { ok: false, error: "Ya existe una cuenta con ese correo." };

  const tenantId = crearTenantId(d.nombreNegocio);
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.negocios).values({
        tenantId,
        nombre: d.nombreNegocio.trim(),
        config: configInicial(d.nombreNegocio.trim(), d.rubro.trim()),
        plan: d.plan,
        estado: "borrador",
        onboarding: {},
      });
      await tx.insert(schema.contadoresPedido).values({ tenantId, ultimo: 0 });
      await tx.insert(schema.cuentas).values({ tenantId, email, claveHash: hashClave(d.clave), nombre: d.nombre.trim(), rol: "dueno" });
    });
  } catch (e) {
    const pg = (e as { cause?: { code?: string } })?.cause ?? (e as { code?: string });
    if (pg?.code === "23505") return { ok: false, error: "Ya existe una cuenta con ese correo." };
    throw e;
  }
  return { ok: true, tenantId };
}

export async function verificarCuenta(emailCrudo: string, clave: string) {
  const email = normalizarEmail(emailCrudo);
  const [c] = await db.select().from(schema.cuentas).where(eq(schema.cuentas.email, email));
  const ok = claveCorrecta(clave, c?.claveHash ?? HASH_FALSO);
  return c && ok ? c : null;
}

// ---------- equipo del negocio (RF-05) ----------

const MAX_EQUIPO = 10;

export async function listarEquipo(tenantId: string) {
  return db.select({ id: schema.cuentas.id, nombre: schema.cuentas.nombre, email: schema.cuentas.email, rol: schema.cuentas.rol }).from(schema.cuentas).where(eq(schema.cuentas.tenantId, tenantId)).orderBy(schema.cuentas.id);
}

/** El dueño suma a una persona de su equipo (rol vendedor: atiende casos y citas, pero no aprueba pagos ni cambia la configuración). */
export async function crearCuentaDeEquipo(tenantId: string, d: { nombre: string; email: string; clave: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = normalizarEmail(d.email);
  if (d.nombre.trim().length < 2 || d.nombre.length > 80) return { ok: false, error: "Escriba el nombre de la persona." };
  if (!EMAIL_OK.test(email)) return { ok: false, error: "El correo no parece válido." };
  if (d.clave.length < CLAVE_MIN) return { ok: false, error: `La clave debe tener al menos ${CLAVE_MIN} caracteres.` };
  if ((await listarEquipo(tenantId)).length >= MAX_EQUIPO) return { ok: false, error: `Llegó al máximo de ${MAX_EQUIPO} personas en el equipo.` };
  try {
    await db.insert(schema.cuentas).values({ tenantId, email, claveHash: hashClave(d.clave), nombre: d.nombre.trim(), rol: "vendedor" });
    await db.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "equipo_agregado", entidad: "cuenta", entidadId: email });
  } catch (e) {
    const pg = (e as { cause?: { code?: string } })?.cause ?? (e as { code?: string });
    if (pg?.code === "23505") return { ok: false, error: "Ya existe una cuenta con ese correo." };
    throw e;
  }
  return { ok: true };
}

/** Quita a alguien del equipo. Nunca al dueño, y siempre dentro de SU negocio. */
export async function quitarCuentaDeEquipo(tenantId: string, id: number): Promise<boolean> {
  const r = await db.delete(schema.cuentas).where(and(eq(schema.cuentas.tenantId, tenantId), eq(schema.cuentas.id, id), eq(schema.cuentas.rol, "vendedor"))).returning({ id: schema.cuentas.id });
  if (r.length) await db.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "equipo_quitado", entidad: "cuenta", entidadId: String(id) });
  return r.length > 0;
}
