import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema, transaccionApi } from "./db";
import { emitirEvento } from "./eventos-salida";

/**
 * Infraestructura de la API HTTP v1 del ARM:
 * - Credenciales por negocio (`credenciales_api_arm`), hash SHA-256, revocables.
 * - Idempotencia para escrituras (`idempotencia_arm`), resultado durable, sin reutilizar claves históricas.
 * - Límite de tasa por credencial (ventana deslizante de 60 s).
 * - Tareas humanas `atencion_cliente` y auditoría sin datos personales en claro.
 */

// Se conserva expira_en por compatibilidad histórica; no autoriza reejecución.
const VENTANA_HISTORICA_MS = 24 * 60 * 60 * 1000;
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
  /** ARM #5: `crearPedido` queda cerrado y solo se compra con `confirmarCotizacion`. */
  exigirCotizacion: boolean;
};

export async function crearCredencialApi(
  tenantId: string,
  p: { nombre: string; alcance?: string; limitePorMinuto?: number; exigirCotizacion?: boolean },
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
      exigirCotizacion: p.exigirCotizacion ?? false,
    })
    .returning();

  return {
    id: fila.id,
    tenantId: fila.tenantId,
    nombre: fila.nombre,
    prefijo: fila.prefijo,
    alcance: fila.alcance,
    limitePorMinuto: fila.limitePorMinuto,
    exigirCotizacion: fila.exigirCotizacion,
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
    .where(
      and(
        eq(schema.credencialesApiArm.id, fila.id),
        sql`(${schema.credencialesApiArm.ultimoUsoEn} is null or ${schema.credencialesApiArm.ultimoUsoEn} < now() - interval '5 minutes')`,
      ),
    );

  return {
    ok: true,
    credencial: {
      id: fila.id,
      tenantId: fila.tenantId,
      nombre: fila.nombre,
      prefijo: fila.prefijo,
      alcance: fila.alcance,
      limitePorMinuto: fila.limitePorMinuto,
      exigirCotizacion: fila.exigirCotizacion,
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

// ---------- Idempotencia durable ----------

export type ResultadoIdempotencia =
  | { estado: "nuevo" | "repetido"; statusHttp: number; respuesta: unknown }
  | { estado: "conflicto_parametros" }
  | { estado: "en_curso"; requiereReconciliacion: boolean };

/**
 * Reserva, efecto y resultado comparten una transacción. Una caída anterior al
 * commit revierte todo; posterior al commit reproduce la respuesta. No se
 * borra ninguna reserva histórica: en_curso visible implica legado incierto
 * (o escritura externa al protocolo), nunca evidencia de ausencia de efecto.
 * El lock de transacción no necesita lease ni limpieza manual.
 */
export async function ejecutarIdempotente(
  tenantId: string,
  clave: string,
  operacion: string,
  hash: string,
  ejecutar: () => Promise<{ statusHttp: number; respuesta: unknown }>,
): Promise<ResultadoIdempotencia> {
  return transaccionApi(async (tx): Promise<ResultadoIdempotencia> => {
    // El lock se libera por commit, rollback o caída del backend. Colisiones
    // del hash solo provocan un 409 temporal, nunca replay entre ámbitos.
    const ambito = JSON.stringify(["arm-api-v1", tenantId, operacion, clave]);
    const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtextextended(${ambito}, 0)) as adquirido`);
    if (lock.rows[0]?.adquirido !== true) {
      return { estado: "en_curso", requiereReconciliacion: false };
    }
    const filtro = and(
      eq(schema.idempotenciaArm.tenantId, tenantId),
      eq(schema.idempotenciaArm.clave, clave),
      eq(schema.idempotenciaArm.operacion, operacion),
    );
    const insertado = await tx.insert(schema.idempotenciaArm).values({
      tenantId, clave, operacion, hashParametros: hash, estado: "en_curso",
      expiraEn: new Date(Date.now() + VENTANA_HISTORICA_MS),
    }).onConflictDoNothing().returning({ clave: schema.idempotenciaArm.clave });

    if (!insertado.length) {
      const [existente] = await tx.select().from(schema.idempotenciaArm).where(filtro).for("update");
      if (!existente) throw new Error("Reserva idempotente desaparecida");
      if (existente.hashParametros !== hash) return { estado: "conflicto_parametros" };
      if (existente.estado !== "completado" || existente.statusHttp == null ||
          existente.statusHttp < 200 || existente.statusHttp > 599) {
        return { estado: "en_curso", requiereReconciliacion: true };
      }
      return { estado: "repetido", statusHttp: existente.statusHttp, respuesta: existente.respuesta };
    }

    const resultado = await ejecutar();
    // Validar serialización antes del commit; primera respuesta y replay comparten
    // el mismo JSON. Un error inesperado revierte la reserva y todo el negocio.
    const respuesta = JSON.parse(JSON.stringify(resultado.respuesta ?? null)) as unknown;
    const actualizado = await tx.update(schema.idempotenciaArm)
      .set({ estado: "completado", statusHttp: resultado.statusHttp, respuesta })
      .where(and(filtro, eq(schema.idempotenciaArm.estado, "en_curso"),
        eq(schema.idempotenciaArm.hashParametros, hash)))
      .returning({ clave: schema.idempotenciaArm.clave });
    if (actualizado.length !== 1) throw new Error("No se confirmó el resultado idempotente");
    return { estado: "nuevo", statusHttp: resultado.statusHttp, respuesta };
  });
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
