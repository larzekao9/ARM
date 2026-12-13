import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { db, schema } from "./db";
import { emitirEvento } from "./eventos-salida";

/**
 * Infraestructura de la API HTTP v1 del ARM:
 * - Credenciales por negocio (`credenciales_api_arm`), hash SHA-256, revocables.
 * - Idempotencia para escrituras (`idempotencia_arm`), retención 24 h.
 * - Límite de tasa por credencial (ventana deslizante de 60 s).
 * - Tareas humanas `atencion_cliente` y auditoría sin datos personales en claro.
 */

const RETENCION_IDEMPOTENCIA_MS = 24 * 60 * 60 * 1000;
const VENTANA_TASA_MS = 60 * 1000;

export function hashClaveApi(clave: string): string {
  return createHash("sha256").update(clave, "utf8").digest("hex");
}

function canonico(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(canonico);
  if (valor && typeof valor === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(valor as Record<string, unknown>).sort()) {
      const v = (valor as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = canonico(v);
    }
    return out;
  }
  return valor;
}

export function hashParametros(parametros: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonico(parametros)), "utf8").digest("hex");
}

// ---------- Credenciales por negocio ----------

export type CredencialActiva = {
  id: number;
  tenantId: string;
  nombre: string;
  prefijo: string;
  alcance: string;
  limitePorMinuto: number;
};

export async function crearCredencialApi(
  tenantId: string,
  p: { nombre: string; alcance?: string; limitePorMinuto?: number },
): Promise<CredencialActiva & { clave: string }> {
  const clave = `arm_live_${randomBytes(24).toString("hex")}`;
  const prefijo = clave.slice(0, 16);
  const claveHash = hashClaveApi(clave);
  const [fila] = await db
    .insert(schema.credencialesApiArm)
    .values({
      tenantId,
      nombre: p.nombre.trim().slice(0, 80) || "Agente API v1",
      prefijo,
      claveHash,
      alcance: p.alcance ?? "agente_v1",
      limitePorMinuto: p.limitePorMinuto ?? 120,
    })
    .returning();

  return {
    id: fila.id,
    tenantId: fila.tenantId,
    nombre: fila.nombre,
    prefijo: fila.prefijo,
    alcance: fila.alcance,
    limitePorMinuto: fila.limitePorMinuto,
    clave,
  };
}

export async function revocarCredencialApi(tenantId: string, id: number): Promise<boolean> {
  const r = await db
    .update(schema.credencialesApiArm)
    .set({ revocadaEn: new Date() })
    .where(and(eq(schema.credencialesApiArm.tenantId, tenantId), eq(schema.credencialesApiArm.id, id), isNull(schema.credencialesApiArm.revocadaEn)))
    .returning({ id: schema.credencialesApiArm.id });
  return r.length > 0;
}

export type ResultadoAuthApi =
  | { ok: true; credencial: CredencialActiva }
  | { ok: false; motivo: "no_autorizado" | "credencial_no_corresponde" };

export async function autenticarCredencialApi(bearerToken: string, tenantIdHeader: string): Promise<ResultadoAuthApi> {
  if (!bearerToken || bearerToken.length < 16) return { ok: false, motivo: "no_autorizado" };
  const hashRecibido = hashClaveApi(bearerToken);
  const [fila] = await db
    .select()
    .from(schema.credencialesApiArm)
    .where(and(eq(schema.credencialesApiArm.claveHash, hashRecibido), isNull(schema.credencialesApiArm.revocadaEn)))
    .limit(1);

  if (!fila) return { ok: false, motivo: "no_autorizado" };

  const a = Buffer.from(fila.claveHash, "hex");
  const b = Buffer.from(hashRecibido, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, motivo: "no_autorizado" };

  if (fila.tenantId !== tenantIdHeader) {
    return { ok: false, motivo: "credencial_no_corresponde" };
  }

  await db
    .update(schema.credencialesApiArm)
    .set({ ultimoUsoEn: new Date() })
    .where(eq(schema.credencialesApiArm.id, fila.id));

  return {
    ok: true,
    credencial: {
      id: fila.id,
      tenantId: fila.tenantId,
      nombre: fila.nombre,
      prefijo: fila.prefijo,
      alcance: fila.alcance,
      limitePorMinuto: fila.limitePorMinuto,
    },
  };
}

// ---------- Límite de tasa por credencial (ventana deslizante 60 s) ----------

const llamadasPorCredencial = new Map<number, number[]>();

export function consumirLimiteTasa(
  credencialId: number,
  limitePorMinuto: number,
  ahoraMs = Date.now(),
): { permitido: boolean; restante: number; reintentarEnSeg: number } {
  const corte = ahoraMs - VENTANA_TASA_MS;
  const recientes = (llamadasPorCredencial.get(credencialId) ?? []).filter((t) => t > corte);
  if (recientes.length >= limitePorMinuto) {
    llamadasPorCredencial.set(credencialId, recientes);
    const masAntiguo = recientes[0] ?? ahoraMs;
    const reintentarEnSeg = Math.max(1, Math.ceil((masAntiguo + VENTANA_TASA_MS - ahoraMs) / 1000));
    return { permitido: false, restante: 0, reintentarEnSeg };
  }
  recientes.push(ahoraMs);
  llamadasPorCredencial.set(credencialId, recientes);
  return { permitido: true, restante: Math.max(0, limitePorMinuto - recientes.length), reintentarEnSeg: 0 };
}

export function limpiarLimiteTasa(credencialId?: number): void {
  if (credencialId === undefined) llamadasPorCredencial.clear();
  else llamadasPorCredencial.delete(credencialId);
}

// ---------- Idempotencia (24 h) ----------

export type InicioIdempotencia =
  | { estado: "nuevo" }
  | { estado: "repetido"; statusHttp: number; respuesta: unknown }
  | { estado: "conflicto_parametros" }
  | { estado: "en_curso" };

export async function iniciarIdempotencia(
  tenantId: string,
  clave: string,
  operacion: string,
  hash: string,
  ahora = new Date(),
): Promise<InicioIdempotencia> {
  const expiraEn = new Date(ahora.getTime() + RETENCION_IDEMPOTENCIA_MS);

  // Limpia expiradas de esta clave antes de intentar reservar
  await db
    .delete(schema.idempotenciaArm)
    .where(
      and(
        eq(schema.idempotenciaArm.tenantId, tenantId),
        eq(schema.idempotenciaArm.clave, clave),
        eq(schema.idempotenciaArm.operacion, operacion),
        lt(schema.idempotenciaArm.expiraEn, ahora),
      ),
    );

  const insertado = await db
    .insert(schema.idempotenciaArm)
    .values({
      tenantId,
      clave,
      operacion,
      hashParametros: hash,
      estado: "en_curso",
      expiraEn,
    })
    .onConflictDoNothing()
    .returning({ clave: schema.idempotenciaArm.clave });

  if (insertado.length > 0) return { estado: "nuevo" };

  const [existente] = await db
    .select()
    .from(schema.idempotenciaArm)
    .where(
      and(
        eq(schema.idempotenciaArm.tenantId, tenantId),
        eq(schema.idempotenciaArm.clave, clave),
        eq(schema.idempotenciaArm.operacion, operacion),
      ),
    )
    .limit(1);

  if (!existente) return { estado: "nuevo" };
  if (existente.hashParametros !== hash) return { estado: "conflicto_parametros" };
  if (existente.estado === "en_curso") return { estado: "en_curso" };
  return {
    estado: "repetido",
    statusHttp: existente.statusHttp ?? 200,
    respuesta: existente.respuesta ?? null,
  };
}

export async function completarIdempotencia(
  tenantId: string,
  clave: string,
  operacion: string,
  statusHttp: number,
  respuesta: unknown,
): Promise<void> {
  await db
    .update(schema.idempotenciaArm)
    .set({ estado: "completado", statusHttp, respuesta: respuesta ?? null })
    .where(
      and(
        eq(schema.idempotenciaArm.tenantId, tenantId),
        eq(schema.idempotenciaArm.clave, clave),
        eq(schema.idempotenciaArm.operacion, operacion),
      ),
    );
}

export async function abortarIdempotencia(tenantId: string, clave: string, operacion: string): Promise<void> {
  await db
    .delete(schema.idempotenciaArm)
    .where(
      and(
        eq(schema.idempotenciaArm.tenantId, tenantId),
        eq(schema.idempotenciaArm.clave, clave),
        eq(schema.idempotenciaArm.operacion, operacion),
        eq(schema.idempotenciaArm.estado, "en_curso"),
      ),
    );
}

// ---------- Pase a persona (`atencion_cliente`) ----------

export async function crearTareaAtencionCliente(
  tenantId: string,
  p: { resourceId: string; resumen: string; detalle?: string | null; pedidoCodigo?: string | null },
): Promise<{ ok: true; tareaId: number; motivo: "atencion_cliente" }> {
  const [fila] = await db
    .insert(schema.tareasHumanas)
    .values({
      tenantId,
      resourceId: p.resourceId.trim().slice(0, 200),
      motivo: "atencion_cliente",
      pedidoCodigo: p.pedidoCodigo ? p.pedidoCodigo.trim().toUpperCase().slice(0, 30) : null,
      resumen: p.resumen.trim().slice(0, 600),
      detalle: p.detalle ? p.detalle.trim().slice(0, 2000) : null,
    })
    .returning({ id: schema.tareasHumanas.id });

  return { ok: true, tareaId: fila.id, motivo: "atencion_cliente" };
}

/**
 * Marca que una persona del negocio tomó una tarea `atencion_cliente` abierta
 * y emite `atencion_tomada` en la misma transacción (la tarea sigue abierta hasta pulsar "Atendido").
 */
export async function marcarAtencionTomada(
  tenantId: string,
  tareaId: number,
  tomadoPor: string,
): Promise<{ ok: true; tareaId: number; resourceId: string } | { ok: false }> {
  return db.transaction(async (tx) => {
    const [fila] = await tx
      .update(schema.tareasHumanas)
      .set({ atendidoPor: tomadoPor })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.id, tareaId),
          eq(schema.tareasHumanas.motivo, "atencion_cliente"),
          eq(schema.tareasHumanas.estado, "abierto"),
          isNull(schema.tareasHumanas.atendidoPor),
        ),
      )
      .returning({
        id: schema.tareasHumanas.id,
        resourceId: schema.tareasHumanas.resourceId,
        pedidoCodigo: schema.tareasHumanas.pedidoCodigo,
      });

    if (!fila) return { ok: false as const };

    await emitirEvento(tx, tenantId, {
      tipo: "atencion_tomada",
      resourceId: fila.resourceId,
      pedidoCodigo: fila.pedidoCodigo,
      datos: { tareaId: fila.id, tomadoPor },
    });

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: tomadoPor,
      accion: "atencion_tomada",
      entidad: "tarea_humana",
      entidadId: String(fila.id),
      detalle: { tareaId: fila.id, pedidoCodigo: fila.pedidoCodigo },
    });

    return { ok: true as const, tareaId: fila.id, resourceId: fila.resourceId };
  });
}

/**
 * Marca atendida una tarea `atencion_cliente` y emite `atencion_finalizada` en la misma transacción
 * para que el agente reactive la conversación del cliente sin enviar mensaje automático.
 */
export async function marcarAtencionAtendida(
  tenantId: string,
  tareaId: number,
  atendidoPor: string,
): Promise<{ ok: true; tareaId: number; resourceId: string } | { ok: false }> {
  return db.transaction(async (tx) => {
    const [fila] = await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.id, tareaId),
          eq(schema.tareasHumanas.motivo, "atencion_cliente"),
          eq(schema.tareasHumanas.estado, "abierto"),
        ),
      )
      .returning({
        id: schema.tareasHumanas.id,
        resourceId: schema.tareasHumanas.resourceId,
        pedidoCodigo: schema.tareasHumanas.pedidoCodigo,
      });

    if (!fila) return { ok: false as const };

    await emitirEvento(tx, tenantId, {
      tipo: "atencion_finalizada",
      resourceId: fila.resourceId,
      pedidoCodigo: fila.pedidoCodigo,
      datos: { tareaId: fila.id },
    });

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: atendidoPor,
      accion: "atencion_finalizada",
      entidad: "tarea_humana",
      entidadId: String(fila.id),
      detalle: { tareaId: fila.id, pedidoCodigo: fila.pedidoCodigo },
    });

    return { ok: true as const, tareaId: fila.id, resourceId: fila.resourceId };
  });
}

// ---------- Auditoría sin PII ----------

export async function registrarAuditoriaApi(
  tenantId: string,
  p: {
    credencialId: number;
    prefijo: string;
    operacion: string;
    statusHttp: number;
    codigoError?: string | null;
    idempotenteRepetido?: boolean;
    duracionMs: number;
  },
): Promise<void> {
  await db.insert(schema.auditoria).values({
    tenantId,
    quien: `api:${p.prefijo}`,
    accion: `api_v1:${p.operacion}`,
    entidad: "api_arm",
    entidadId: String(p.credencialId),
    detalle: {
      statusHttp: p.statusHttp,
      codigoError: p.codigoError ?? null,
      idempotenteRepetido: Boolean(p.idempotenteRepetido),
      duracionMs: p.duracionMs,
    },
  });
}
