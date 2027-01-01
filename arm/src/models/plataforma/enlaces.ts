import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { CLAVE_MIN, hashClave } from "../cuentas";
import { registrarAuditoriaPlataforma } from "./auditoria";

export type TipoEnlace = "invitacion" | "clave";

export function hashTokenEnlace(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Crea un enlace de un solo uso (32 bytes aleatorios, guardado como SHA-256).
 * Anula los enlaces anteriores pendientes del mismo tipo para esa cuenta.
 */
export async function crearEnlaceUnUso(
  cuentaId: number,
  tipo: TipoEnlace,
  creadoPor: string,
  tenantId: string,
): Promise<{ token: string; expiraEn: Date }> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashTokenEnlace(token);
  const horas = tipo === "invitacion" ? 72 : 1;
  const expiraEn = new Date(Date.now() + horas * 3600 * 1000);

  await db.transaction(async (tx) => {
    await tx
      .update(schema.enlacesUnUso)
      .set({ usadoEn: sql`now()` })
      .where(
        and(
          eq(schema.enlacesUnUso.cuentaId, cuentaId),
          eq(schema.enlacesUnUso.tipo, tipo),
          isNull(schema.enlacesUnUso.usadoEn),
        ),
      );
    await tx.insert(schema.enlacesUnUso).values({
      cuentaId,
      tipo,
      tokenHash,
      expiraEn,
      creadoPor,
    });
    await registrarAuditoriaPlataforma(tx, {
      quien: creadoPor,
      accion: tipo === "invitacion" ? "enlace_invitacion_creado" : "enlace_clave_creado",
      tenantId,
      detalle: { cuentaId },
    });
  });

  return { token, expiraEn };
}

/** Consulta sin consumir el enlace (para mostrar la pantalla `/acceso/[token]`). */
export async function leerEnlaceActivo(token: string) {
  if (!token || token.length < 16) return null;
  const tokenHash = hashTokenEnlace(token);
  const [row] = await db
    .select({
      id: schema.enlacesUnUso.id,
      tipo: schema.enlacesUnUso.tipo,
      expiraEn: schema.enlacesUnUso.expiraEn,
      cuentaId: schema.cuentas.id,
      email: schema.cuentas.email,
      nombre: schema.cuentas.nombre,
      tenantId: schema.cuentas.tenantId,
      negocioNombre: schema.negocios.nombre,
    })
    .from(schema.enlacesUnUso)
    .innerJoin(schema.cuentas, eq(schema.cuentas.id, schema.enlacesUnUso.cuentaId))
    .innerJoin(schema.negocios, eq(schema.negocios.tenantId, schema.cuentas.tenantId))
    .where(
      and(
        eq(schema.enlacesUnUso.tokenHash, tokenHash),
        isNull(schema.enlacesUnUso.usadoEn),
        gt(schema.enlacesUnUso.expiraEn, sql`now()`),
      ),
    );
  return row ?? null;
}

/**
 * Consume atómicamente el enlace (`UPDATE ... WHERE usado_en IS NULL AND expira_en > now() RETURNING`)
 * y guarda la nueva clave en la misma transacción. Ante dos usos simultáneos, solo uno entra.
 */
export async function consumirEnlaceUnUso(
  token: string,
  nuevaClave: string,
): Promise<
  | { ok: true; cuentaId: number; tenantId: string; email: string; nombre: string; rol: string; claveHash: string }
  | { ok: false; error: string }
> {
  if (nuevaClave.length < CLAVE_MIN) {
    return { ok: false, error: `La clave debe tener al menos ${CLAVE_MIN} caracteres.` };
  }
  const tokenHash = hashTokenEnlace(token);
  const claveHash = hashClave(nuevaClave);

  return db.transaction(async (tx) => {
    const [consumido] = await tx
      .update(schema.enlacesUnUso)
      .set({ usadoEn: sql`now()` })
      .where(
        and(
          eq(schema.enlacesUnUso.tokenHash, tokenHash),
          isNull(schema.enlacesUnUso.usadoEn),
          gt(schema.enlacesUnUso.expiraEn, sql`now()`),
        ),
      )
      .returning({ cuentaId: schema.enlacesUnUso.cuentaId, tipo: schema.enlacesUnUso.tipo });

    if (!consumido) {
      return { ok: false as const, error: "Este enlace ya no sirve. Pida uno nuevo." };
    }

    const [cuenta] = await tx
      .update(schema.cuentas)
      .set({ claveHash })
      .where(eq(schema.cuentas.id, consumido.cuentaId))
      .returning({
        id: schema.cuentas.id,
        tenantId: schema.cuentas.tenantId,
        email: schema.cuentas.email,
        nombre: schema.cuentas.nombre,
        rol: schema.cuentas.rol,
      });

    if (!cuenta) {
      return { ok: false as const, error: "No se encontró la cuenta asociada." };
    }

    await tx.insert(schema.auditoria).values({
      tenantId: cuenta.tenantId,
      quien: cuenta.email,
      accion: consumido.tipo === "invitacion" ? "invitacion_aceptada" : "clave_cambiada_enlace",
      entidad: "cuenta",
      entidadId: String(cuenta.id),
    });

    return {
      ok: true as const,
      cuentaId: cuenta.id,
      tenantId: cuenta.tenantId,
      email: cuenta.email,
      nombre: cuenta.nombre,
      rol: cuenta.rol,
      claveHash,
    };
  });
}
