import { PAISES, esMoneda, monedaDe, paisDe } from "@nova/comun/moneda";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { inicializarContadorPedidos } from "./pedidos";
import { existenTablasPlataforma, inicializarPlataformaNegocio } from "./plataforma";

/**
 * Cuentas de los dueños de negocio. Cada cuenta pertenece a UN negocio (tenant): desde la sesión se sabe a cuál,
 * y nada de lo que el navegador envíe puede cambiarlo. Las claves se guardan con scrypt + sal propia.
 */

export const CLAVE_MIN = 10;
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
  prueba: { nombre: "Prueba", precio: "Gratis (por ahora)", incluye: ["Hasta 100 productos", "Panel de gestión"], maxProductos: 100 },
  basico: { nombre: "Básico", precio: "Bs 199 / mes (simulado)", incluye: ["Hasta 500 productos", "Cobro verificado"], maxProductos: 500 },
  pro: { nombre: "Pro", precio: "Bs 499 / mes (simulado)", incluye: ["Catálogo ilimitado", "Soporte prioritario"], maxProductos: 50_000 },
};

/** Configuración inicial de un negocio nuevo: neutra, para que el dueño la complete. */
/** Lo que el país define en la configuración del negocio. */
export function datosDePais(paisCodigo?: string, moneda?: string) {
  const p = paisDe(paisCodigo);
  return { pais: p.nombre, pais_codigo: p.codigo, zona_horaria: p.zona, moneda: monedaDe(moneda ?? p.moneda).codigo };
}

export function configInicial(nombreNegocio: string, rubro: string, paisCodigo?: string, moneda?: string) {
  return {
    negocio: { nombre: nombreNegocio, rubro, ciudad: "", ...(paisCodigo ? datosDePais(paisCodigo, moneda) : { moneda: "Bs" }) },
    horario_atencion: { texto: "", fuera_de_horario: "Las personas del equipo responden en horario de atención." },
    metodos_pago: [] as Array<{ tipo: string; nombre: string; detalle: string }>,
    destinatarios_validos: [nombreNegocio],
    politicas: {
      mayoreo_desde_unidades_default: 5,
      mayoreo: "Desde ciertas cantidades, o ante un pedido grande, lo decide una persona.",
      descuentos: "Los descuentos los decide una persona.",
      pago: "Una persona valida cada comprobante de pago.",
    },
  };
}

export type DatosAlta = { nombreNegocio: string; rubro: string; nombre: string; email: string; clave: string; plan: Plan; /** País y moneda; sin indicarlos, Bolivia. */ pais?: string; moneda?: string };

export function validarAlta(d: DatosAlta): string | null {
  if (d.nombreNegocio.trim().length < 2 || d.nombreNegocio.length > 80) return "Escriba el nombre de su negocio (2 a 80 letras).";
  if (d.rubro.trim().length < 2 || d.rubro.length > 60) return "Indique a qué se dedica su negocio.";
  if (d.nombre.trim().length < 2 || d.nombre.length > 80) return "Escriba su nombre.";
  if (!EMAIL_OK.test(normalizarEmail(d.email))) return "El correo no parece válido.";
  if (d.clave.length < CLAVE_MIN) return `La clave debe tener al menos ${CLAVE_MIN} caracteres.`;
  if (!(d.plan in PLANES)) return "Plan no válido.";
  if (d.pais && !PAISES.some((p) => p.codigo === d.pais)) return "Elija el país del negocio.";
  if (d.moneda && !esMoneda(d.moneda)) return "Elija la moneda en la que vende.";
  return null;
}

/** Crea el negocio (en borrador) y la cuenta del dueño, en una sola transacción. */
export async function crearNegocioYCuenta(
  d: DatosAlta,
): Promise<{ ok: true; tenantId: string; claveHash: string } | { ok: false; error: string }> {
  const error = validarAlta(d);
  if (error) return { ok: false, error };
  const email = normalizarEmail(d.email);

  const [existente] = await db.select({ id: schema.cuentas.id }).from(schema.cuentas).where(eq(schema.cuentas.email, email));
  if (existente) return { ok: false, error: "Ya existe una cuenta con ese correo." };

  const tenantId = crearTenantId(d.nombreNegocio);
  const claveHash = hashClave(d.clave);
  const conPlataforma = await existenTablasPlataforma();
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.negocios).values({
        tenantId,
        nombre: d.nombreNegocio.trim(),
        config: configInicial(d.nombreNegocio.trim(), d.rubro.trim(), d.pais, d.moneda),
        ...(d.pais ? { moneda: datosDePais(d.pais, d.moneda).moneda } : {}),
        plan: d.plan,
        estado: "borrador",
        onboarding: {},
      });
      await inicializarContadorPedidos(tx, tenantId);
      await tx.insert(schema.cuentas).values({ tenantId, email, claveHash, nombre: d.nombre.trim(), rol: "dueno" });
      if (conPlataforma) {
        await inicializarPlataformaNegocio(tx, tenantId, d.plan);
      }
    });
  } catch (e) {
    const pg = (e as { cause?: { code?: string } })?.cause ?? (e as { code?: string });
    if (pg?.code === "23505") return { ok: false, error: "Ya existe una cuenta con ese correo." };
    throw e;
  }
  return { ok: true, tenantId, claveHash };
}

export async function cuentaPorEmail(emailCrudo: string) {
  const email = normalizarEmail(emailCrudo);
  const [c] = await db.select().from(schema.cuentas).where(eq(schema.cuentas.email, email));
  return c ?? null;
}

export async function verificarCuenta(emailCrudo: string, clave: string) {
  const c = await cuentaPorEmail(emailCrudo);
  const ok = claveCorrecta(clave, c?.claveHash ?? HASH_FALSO);
  return c && ok ? c : null;
}

export type ResultadoCambioClave =
  | { ok: true; claveHash: string }
  | { ok: false; motivo: "no_existe" | "actual_incorrecta" | "nueva_invalida" | "igual"; error: string };

/** Cambia la clave del dueño tras comprobar la actual. Al cambiar `clave_hash`, las sesiones anteriores dejan de valer. */
export async function cambiarClave(
  tenantId: string,
  emailCrudo: string,
  actual: string,
  nueva: string,
): Promise<ResultadoCambioClave> {
  const email = normalizarEmail(emailCrudo);
  const [c] = await db
    .select()
    .from(schema.cuentas)
    .where(and(eq(schema.cuentas.tenantId, tenantId), eq(schema.cuentas.email, email)));

  const okActual = claveCorrecta(actual, c?.claveHash ?? HASH_FALSO);
  if (!c) {
    return { ok: false, motivo: "no_existe", error: "No se encontró esa cuenta." };
  }
  if (!okActual) {
    return { ok: false, motivo: "actual_incorrecta", error: "La clave actual no es correcta." };
  }
  if (nueva.length < CLAVE_MIN) {
    return { ok: false, motivo: "nueva_invalida", error: `La clave nueva debe tener al menos ${CLAVE_MIN} caracteres.` };
  }
  if (nueva === actual) {
    return { ok: false, motivo: "igual", error: "La clave nueva debe ser distinta a la actual." };
  }

  const nuevoHash = hashClave(nueva);
  await db.transaction(async (tx) => {
    await tx
      .update(schema.cuentas)
      .set({ claveHash: nuevoHash })
      .where(and(eq(schema.cuentas.tenantId, tenantId), eq(schema.cuentas.id, c.id)));
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: email,
      accion: "clave_cambiada",
      entidad: "cuenta",
      entidadId: String(c.id),
      detalle: { email },
    });
  });

  return { ok: true, claveHash: nuevoHash };
}

/** Genera una clave aleatoria de 16 caracteres para recuperación por consola. Nunca guarda la clave en claro ni en auditoría. */
export async function restablecerClavePorEmail(
  emailCrudo: string,
): Promise<{ ok: true; tenantId: string; email: string; claveTemporal: string } | { ok: false; error: string }> {
  const email = normalizarEmail(emailCrudo);
  const [c] = await db.select().from(schema.cuentas).where(eq(schema.cuentas.email, email));
  if (!c) return { ok: false, error: `No existe ninguna cuenta con el correo ${email}.` };

  const claveTemporal = randomBytes(12).toString("base64url").slice(0, 16);
  const nuevoHash = hashClave(claveTemporal);
  await db.transaction(async (tx) => {
    await tx.update(schema.cuentas).set({ claveHash: nuevoHash }).where(eq(schema.cuentas.id, c.id));
    await tx.insert(schema.auditoria).values({
      tenantId: c.tenantId,
      quien: "administrador",
      accion: "clave_restablecida",
      entidad: "cuenta",
      entidadId: String(c.id),
      detalle: { email },
    });
  });
  return { ok: true, tenantId: c.tenantId, email, claveTemporal };
}
