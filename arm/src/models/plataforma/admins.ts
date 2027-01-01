import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { claveCorrecta, hashClave, normalizarEmail } from "../cuentas";
import { registrarAuditoriaPlataforma } from "./auditoria";

export const CLAVE_ADMIN_MIN = 15;
/** Solo para el ingreso sencillo en la computadora del dueño (ver `ingresoSencillo`). */
export const CLAVE_ADMIN_MIN_LOCAL = 8;
const HASH_FALSO_ADMIN = hashClave("relleno-admin-igualar-tiempos-12345");

export function hashRespaldo(codigo: string): string {
  return createHash("sha256").update(codigo.trim().toUpperCase()).digest("hex");
}

export async function crearCuentaAdmin(
  emailCrudo: string,
  nombre: string,
  quien = "consola",
): Promise<{ ok: true; id: number; email: string; claveTemporal: string } | { ok: false; error: string }> {
  const email = normalizarEmail(emailCrudo);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Correo inválido." };
  if (nombre.trim().length < 2) return { ok: false, error: "Nombre inválido." };

  const claveTemporal = randomBytes(15).toString("base64url").slice(0, 20);
  const claveHash = hashClave(claveTemporal);

  try {
    const id = await db.transaction(async (tx) => {
      const [creado] = await tx
        .insert(schema.cuentasAdmin)
        .values({ email, nombre: nombre.trim(), claveHash, debeCambiarClave: true })
        .returning({ id: schema.cuentasAdmin.id });
      await registrarAuditoriaPlataforma(tx, {
        quien,
        accion: "admin_creado",
        detalle: { email, nombre: nombre.trim() },
      });
      return creado.id;
    });
    return { ok: true, id, email, claveTemporal };
  } catch (e) {
    const pg = (e as { cause?: { code?: string }; code?: string })?.cause ?? (e as { code?: string });
    if (pg?.code === "23505") return { ok: false, error: `Ya existe un administrador con el correo ${email}.` };
    throw e;
  }
}

export async function buscarAdminPorEmail(emailCrudo: string) {
  const email = normalizarEmail(emailCrudo);
  const [a] = await db.select().from(schema.cuentasAdmin).where(eq(schema.cuentasAdmin.email, email));
  return a ?? null;
}

export async function buscarAdminPorId(id: number) {
  const [a] = await db.select().from(schema.cuentasAdmin).where(eq(schema.cuentasAdmin.id, id));
  return a ?? null;
}

export async function verificarClaveAdmin(emailCrudo: string, clave: string) {
  const a = await buscarAdminPorEmail(emailCrudo);
  const ok = claveCorrecta(clave, a?.claveHash ?? HASH_FALSO_ADMIN);
  return a && a.activa && ok ? a : null;
}

export async function cambiarClaveAdmin(adminId: number, nuevaClave: string, minimo = CLAVE_ADMIN_MIN): Promise<number> {
  if (nuevaClave.length < minimo) {
    throw new Error(`La clave debe tener al menos ${minimo} caracteres.`);
  }
  const claveHash = hashClave(nuevaClave);
  return db.transaction(async (tx) => {
    const [u] = await tx
      .update(schema.cuentasAdmin)
      .set({
        claveHash,
        debeCambiarClave: false,
        sesionVersion: sql`${schema.cuentasAdmin.sesionVersion} + 1`,
      })
      .where(eq(schema.cuentasAdmin.id, adminId))
      .returning({ sesionVersion: schema.cuentasAdmin.sesionVersion, email: schema.cuentasAdmin.email });
    if (!u) throw new Error("Administrador no encontrado.");
    await registrarAuditoriaPlataforma(tx, {
      quien: u.email,
      accion: "admin_clave_cambiada",
    });
    return u.sesionVersion;
  });
}

export async function guardarTotpPendienteAdmin(adminId: number, totpCifrado: string): Promise<void> {
  await db
    .update(schema.cuentasAdmin)
    .set({ totpCifrado })
    .where(eq(schema.cuentasAdmin.id, adminId));
}

export async function confirmarTotpAdmin(
  adminId: number,
  paso: number,
  respaldosHash: string[],
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [u] = await tx
      .update(schema.cuentasAdmin)
      .set({
        totpConfirmadoEn: sql`now()`,
        totpUltimoPaso: paso,
        respaldos: respaldosHash,
      })
      .where(and(eq(schema.cuentasAdmin.id, adminId), lt(schema.cuentasAdmin.totpUltimoPaso, paso)))
      .returning({ email: schema.cuentasAdmin.email });
    if (!u) return false;
    await registrarAuditoriaPlataforma(tx, {
      quien: u.email,
      accion: "admin_totp_activado",
    });
    return true;
  });
}

/** Consume atómicamente un paso TOTP: ante dos usos simultáneos del mismo código, solo entra uno. */
export async function consumirPasoTotp(adminId: number, paso: number): Promise<boolean> {
  const [u] = await db
    .update(schema.cuentasAdmin)
    .set({ totpUltimoPaso: paso })
    .where(and(eq(schema.cuentasAdmin.id, adminId), lt(schema.cuentasAdmin.totpUltimoPaso, paso)))
    .returning({ id: schema.cuentasAdmin.id });
  return Boolean(u);
}

export async function consumirRespaldoAdmin(adminId: number, codigo: string): Promise<boolean> {
  const h = hashRespaldo(codigo);
  return db.transaction(async (tx) => {
    const [a] = await tx
      .select({ respaldos: schema.cuentasAdmin.respaldos, email: schema.cuentasAdmin.email })
      .from(schema.cuentasAdmin)
      .where(eq(schema.cuentasAdmin.id, adminId))
      .for("update");
    if (!a) return false;
    const lista = Array.isArray(a.respaldos) ? (a.respaldos as string[]) : [];
    const idx = lista.indexOf(h);
    if (idx < 0) return false;
    const restantes = [...lista.slice(0, idx), ...lista.slice(idx + 1)];
    await tx
      .update(schema.cuentasAdmin)
      .set({ respaldos: restantes })
      .where(eq(schema.cuentasAdmin.id, adminId));
    await registrarAuditoriaPlataforma(tx, {
      quien: a.email,
      accion: "admin_respaldo_usado",
      detalle: { restantes: restantes.length },
    });
    return true;
  });
}

export async function restablecerAdminPorEmail(
  emailCrudo: string,
  quien = "consola",
): Promise<{ ok: true; email: string; claveTemporal: string } | { ok: false; error: string }> {
  const email = normalizarEmail(emailCrudo);
  const claveTemporal = randomBytes(15).toString("base64url").slice(0, 20);
  const claveHash = hashClave(claveTemporal);
  const ok = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(schema.cuentasAdmin)
      .set({
        claveHash,
        debeCambiarClave: true,
        totpCifrado: null,
        totpConfirmadoEn: null,
        totpUltimoPaso: 0,
        respaldos: [],
        sesionVersion: sql`${schema.cuentasAdmin.sesionVersion} + 1`,
      })
      .where(eq(schema.cuentasAdmin.email, email))
      .returning({ id: schema.cuentasAdmin.id });
    if (!u) return false;
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: "admin_restablecido",
      detalle: { email },
    });
    return true;
  });
  if (!ok) return { ok: false, error: `No existe administrador con correo ${email}.` };
  return { ok: true, email, claveTemporal };
}

export async function registrarIntentoAcceso(clave: string): Promise<void> {
  await db.insert(schema.intentosAcceso).values({ clave });
}

export async function contarIntentosAcceso(clave: string, ventanaMs: number): Promise<number> {
  const desde = new Date(Date.now() - ventanaMs);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.intentosAcceso)
    .where(and(eq(schema.intentosAcceso.clave, clave), gt(schema.intentosAcceso.creado, desde)));
  return Number(row?.n ?? 0);
}

/**
 * Cuenta y registra un intento en una sola transacción con bloqueo por clave,
 * evitando que varias solicitudes simultáneas superen el tope.
 */
export async function consumirIntentoAcceso(
  clave: string,
  maxPorMin = 5,
  maxPorHora = 20,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${clave}))`);
    const haceUnMin = new Date(Date.now() - 60_000);
    const haceUnaHora = new Date(Date.now() - 3_600_000);
    const [row] = await tx
      .select({
        enMin: sql<number>`count(*) FILTER (WHERE ${schema.intentosAcceso.creado} > ${haceUnMin})::int`,
        enHora: sql<number>`count(*) FILTER (WHERE ${schema.intentosAcceso.creado} > ${haceUnaHora})::int`,
      })
      .from(schema.intentosAcceso)
      .where(and(eq(schema.intentosAcceso.clave, clave), gt(schema.intentosAcceso.creado, haceUnaHora)));
    if (Number(row?.enMin ?? 0) >= maxPorMin || Number(row?.enHora ?? 0) >= maxPorHora) {
      return false;
    }
    await tx.insert(schema.intentosAcceso).values({ clave });
    return true;
  });
}
