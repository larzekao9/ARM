import { eq, sql } from "drizzle-orm";
import { db, schema, siExisteTabla, type Tx } from "../db";
import { registrarAuditoriaPlataforma } from "./auditoria";

export type EstadoSuscripcion = {
  tenantId: string;
  planId: string;
  servicio: "activo" | "suspendido";
  motivo: string | null;
  venceEn: string | null;
  agenteEncendido: boolean;
  credencialVersion: number;
  version: number;
  versionEnviada: number;
  proximoEnvioEn: Date;
  intentos: number;
  ultimoError: string | null;
  /** True si el negocio no tiene fila propia en `suscripciones` (pruebas/guiones previos). */
  sinTope: boolean;
};

/** Comprueba fuera de transacción si las tablas de la migración 0034 existen. */
export async function existenTablasPlataforma(): Promise<boolean> {
  return siExisteTabla(async () => {
    await db.select({ id: schema.planes.id }).from(schema.planes).limit(1);
    return true;
  }, false);
}

/** Inicializa suscripción y configuración del agente para un negocio recién creado. */
export async function inicializarPlataformaNegocio(
  tx: Tx,
  tenantId: string,
  planId: string,
  venceEn: string | null = null,
): Promise<void> {
  await tx
    .insert(schema.suscripciones)
    .values({
      tenantId,
      planId,
      servicio: "activo",
      venceEn,
      agenteEncendido: false,
      credencialVersion: 1,
      version: 1,
      versionEnviada: 0,
    })
    .onConflictDoNothing();
  await tx
    .insert(schema.agenteConfig)
    .values({ tenantId })
    .onConflictDoNothing();
}

/**
 * Incrementa la versión de sincronización de un negocio dentro de una transacción abierta.
 * Si el negocio no tenía fila en `suscripciones`, la crea con plan `prueba`.
 */
export async function marcarCambio(tx: Tx, tenantId: string): Promise<void> {
  const updated = await tx
    .update(schema.suscripciones)
    .set({
      version: sql`${schema.suscripciones.version} + 1`,
      proximoEnvioEn: sql`now()`,
      intentos: 0,
      actualizado: sql`now()`,
    })
    .where(eq(schema.suscripciones.tenantId, tenantId))
    .returning({ tenantId: schema.suscripciones.tenantId });

  if (updated.length === 0) {
    await tx
      .insert(schema.suscripciones)
      .values({
        tenantId,
        planId: "prueba",
        servicio: "activo",
        agenteEncendido: false,
        credencialVersion: 1,
        version: 1,
        versionEnviada: 0,
      })
      .onConflictDoUpdate({
        target: schema.suscripciones.tenantId,
        set: {
          version: sql`${schema.suscripciones.version} + 1`,
          proximoEnvioEn: sql`now()`,
          intentos: 0,
          actualizado: sql`now()`,
        },
      });
  }
}

export async function leerSuscripcion(tenantId: string): Promise<EstadoSuscripcion> {
  const fila = await siExisteTabla(async () => {
    const [r] = await db
      .select()
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.tenantId, tenantId));
    return r ?? null;
  }, null);

  if (!fila) {
    return {
      tenantId,
      planId: "prueba",
      servicio: "activo",
      motivo: null,
      venceEn: null,
      agenteEncendido: true,
      credencialVersion: 1,
      version: 0,
      versionEnviada: 0,
      proximoEnvioEn: new Date(0),
      intentos: 0,
      ultimoError: null,
      sinTope: true,
    };
  }
  return {
    tenantId: fila.tenantId,
    planId: fila.planId,
    servicio: fila.servicio === "suspendido" ? "suspendido" : "activo",
    motivo: fila.motivo,
    venceEn: fila.venceEn,
    agenteEncendido: fila.agenteEncendido,
    credencialVersion: fila.credencialVersion,
    version: fila.version,
    versionEnviada: fila.versionEnviada,
    proximoEnvioEn: fila.proximoEnvioEn,
    intentos: fila.intentos,
    ultimoError: fila.ultimoError,
    sinTope: false,
  };
}

export async function cambiarPlanNegocio(
  tenantId: string,
  planId: string,
  quien: string,
  venceEn?: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [plan] = await tx.select({ id: schema.planes.id }).from(schema.planes).where(eq(schema.planes.id, planId));
    if (!plan) throw new Error(`Plan "${planId}" no existe.`);
    const set: Record<string, unknown> = { planId, actualizado: sql`now()` };
    if (venceEn !== undefined) set.venceEn = venceEn;
    await tx
      .insert(schema.suscripciones)
      .values({
        tenantId,
        planId,
        venceEn: venceEn ?? null,
        version: 1,
        versionEnviada: 0,
      })
      .onConflictDoUpdate({
        target: schema.suscripciones.tenantId,
        set,
      });
    await marcarCambio(tx, tenantId);
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: "cambiar_plan",
      tenantId,
      detalle: { planId, ...(venceEn !== undefined ? { venceEn } : {}) },
    });
  });
}

export async function cambiarServicioNegocio(
  tenantId: string,
  servicio: "activo" | "suspendido",
  motivo: string | null,
  quien: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.suscripciones)
      .values({
        tenantId,
        planId: "prueba",
        servicio,
        motivo: servicio === "suspendido" ? motivo : null,
        version: 1,
        versionEnviada: 0,
      })
      .onConflictDoUpdate({
        target: schema.suscripciones.tenantId,
        set: {
          servicio,
          motivo: servicio === "suspendido" ? motivo : null,
          actualizado: sql`now()`,
        },
      });
    await marcarCambio(tx, tenantId);
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: servicio === "suspendido" ? "suspender_negocio" : "reactivar_negocio",
      tenantId,
      detalle: { motivo: motivo ?? "" },
    });
  });
}

export async function renovarCredencialNegocio(tenantId: string, quien: string): Promise<number> {
  return db.transaction(async (tx) => {
    const [actual] = await tx
      .select({ credencialVersion: schema.suscripciones.credencialVersion })
      .from(schema.suscripciones)
      .where(eq(schema.suscripciones.tenantId, tenantId))
      .for("update");
    const nueva = (actual?.credencialVersion ?? 1) + 1;
    await tx
      .insert(schema.suscripciones)
      .values({
        tenantId,
        planId: "prueba",
        credencialVersion: nueva,
        version: 1,
        versionEnviada: 0,
      })
      .onConflictDoUpdate({
        target: schema.suscripciones.tenantId,
        set: { credencialVersion: nueva, actualizado: sql`now()` },
      });
    await marcarCambio(tx, tenantId);
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: "renovar_credencial",
      tenantId,
      detalle: { credencialVersion: nueva },
    });
    return nueva;
  });
}

export async function fijarAgenteEncendido(
  tenantId: string,
  encendido: boolean,
  quien: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.suscripciones)
      .values({
        tenantId,
        planId: "prueba",
        agenteEncendido: encendido,
        version: 1,
        versionEnviada: 0,
      })
      .onConflictDoUpdate({
        target: schema.suscripciones.tenantId,
        set: { agenteEncendido: encendido, actualizado: sql`now()` },
      });
    await marcarCambio(tx, tenantId);
    await registrarAuditoriaPlataforma(tx, {
      quien,
      accion: encendido ? "encender_agente" : "apagar_agente",
      tenantId,
    });
  });
}

/** Comprueba que el servicio del negocio esté activo (tolerante a base sin migrar). */
export async function exigirServicioActivo(tenantId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const sus = await leerSuscripcion(tenantId);
  if (sus.servicio === "suspendido") {
    return {
      ok: false,
      error: "Su servicio está suspendido. Puede atender chats y pedidos existentes, pero no realizar esta acción.",
    };
  }
  return { ok: true };
}


/**
 * Dentro de una transacción abierta: bloquea `suscripciones` con FOR UPDATE,
 * verifica que el servicio esté activo y que `actual + cantidadNueva <= plan.maxProductos`.
 * Negocios sin fila en `suscripciones` (pruebas/guiones previos) no tienen tope.
 */
export async function verificarTopeProductosTx(
  tx: Tx,
  tenantId: string,
  cantidadNueva: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [sus] = await tx
    .select({
      planId: schema.suscripciones.planId,
      servicio: schema.suscripciones.servicio,
    })
    .from(schema.suscripciones)
    .where(eq(schema.suscripciones.tenantId, tenantId))
    .for("update");

  if (!sus) return { ok: true };
  if (sus.servicio === "suspendido") {
    return {
      ok: false,
      error: "Su servicio está suspendido. Puede atender chats y pedidos existentes, pero no agregar productos.",
    };
  }
  if (cantidadNueva <= 0) return { ok: true };

  const [plan] = await tx
    .select({ nombre: schema.planes.nombre, maxProductos: schema.planes.maxProductos })
    .from(schema.planes)
    .where(eq(schema.planes.id, sus.planId));
  if (!plan) return { ok: true };

  const [cnt] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.productos)
    .where(sql`${schema.productos.tenantId} = ${tenantId} and ${schema.productos.activo} = true`);
  const actual = Number(cnt?.n ?? 0);

  if (actual + cantidadNueva > plan.maxProductos) {
    return {
      ok: false,
      error: `Su plan ${plan.nombre} permite ${plan.maxProductos} productos y tiene ${actual}. Descontinúe algunos o pida un plan mayor.`,
    };
  }
  return { ok: true };
}

/** Lo mismo, para avisar antes de confirmar. No reserva nada: al guardar se vuelve a comprobar. */
export async function revisarTopeProductos(tenantId: string, cantidadNueva: number): Promise<{ ok: true } | { ok: false; error: string }> {
  if (cantidadNueva <= 0 || !(await existenTablasPlataforma())) return { ok: true };
  return db.transaction((tx) => verificarTopeProductosTx(tx, tenantId, cantidadNueva));
}
