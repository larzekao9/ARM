import { createHmac, randomUUID } from "node:crypto";
import { and, asc, desc, eq, lte, sql } from "drizzle-orm";
import { db, schema } from "./db";

/**
 * Cola de salida de eventos del ARM hacia el agente (outbox).
 *
 * - Cada evento se escribe en la MISMA transacción que el cambio de negocio (`emitirEvento(tx, …)`).
 * - Un proceso aparte (`enviarPendientes`) lo entrega con reintentos: espera exponencial con aleatoriedad y
 *   ventana de 72 h; pasada la ventana queda `fallido` y se ve en el panel.
 * - Entrega AL MENOS UNA VEZ: el receptor deduplica por `X-Arm-Delivery-Id` (= id del evento).
 * - Firma HMAC-SHA256 sobre `"<timestamp>.<bytes crudos del cuerpo>"`; el receptor rechaza fuera de 5 minutos.
 * - Solo este archivo escribe `eventos_salida` y `destinos_eventos_arm`.
 */

export const TIPOS_EVENTO = [
  "pago_aprobado",
  "pago_rechazado",
  "envio_cotizado",
  "envio_rechazado",
  "delivery_pedido",
  "pedido_en_camino",
  "pedido_listo_para_recoger",
  "pedido_entregado",
  "devolucion_aprobada",
  "devolucion_rechazada",
  "pago_envio_aprobado",
  "pago_envio_rechazado",
  "pedido_cancelado",
  "atencion_tomada",
  "atencion_finalizada",
  "tienda_actualizada",
  "ofertas_actualizadas",
] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

export const VENTANA_REINTENTOS_MS = 72 * 60 * 60 * 1000;
const ESPERA_BASE_MS = 30_000;
const ESPERA_MAXIMA_MS = 6 * 60 * 60 * 1000;
const TIEMPO_ENTREGA_MS = 10_000;
/** Mientras se entrega un evento queda "reservado" este tiempo para que otro proceso no lo envíe a la vez. */
const RESERVA_ENTREGA_MS = 5 * 60_000;
/** Tiempo máximo que un evento pendiente puede bloquear a los siguientes del mismo pedido. */
export const BLOQUEO_MAXIMO_MS = 2 * 60 * 60 * 1000;
const CONCURRENCIA_NEGOCIOS = 5;

type Tx = Pick<typeof db, "select" | "insert" | "update" | "delete">;

export type EntradaEvento = {
  tipo: TipoEvento;
  pedidoCodigo?: string | null;
  resourceId?: string | null;
  datos?: Record<string, unknown>;
};

/** Evento que corresponde a un cambio de estado de un pedido (carril + estado nuevo), o `null` si no genera ninguno. */
export function tipoDeTransicion(carril: "pedido" | "pago" | "envio", estadoNuevo: string): TipoEvento | null {
  if (carril === "pago" && estadoNuevo === "pagado") return "pago_aprobado";
  if (carril === "pago" && estadoNuevo === "rechazado") return "pago_rechazado";
  if (carril === "envio" && estadoNuevo === "en_camino") return "pedido_en_camino";
  if (carril === "envio" && estadoNuevo === "listo_para_recoger") return "pedido_listo_para_recoger";
  if (carril === "envio" && estadoNuevo === "entregado") return "pedido_entregado";
  return null;
}

/**
 * Escribe el evento en la cola dentro de la transacción del llamador. Si el negocio no tiene destino activo
 * no guarda nada (no hay a quién avisar).
 */
export async function emitirEvento(tx: Tx, tenantId: string, e: EntradaEvento): Promise<string | null> {
  const [destino] = await tx
    .select({ activo: schema.destinosEventosArm.activo })
    .from(schema.destinosEventosArm)
    .where(eq(schema.destinosEventosArm.tenantId, tenantId));
  if (!destino?.activo) return null;
  const id = `evt_${randomUUID()}`;
  await tx.insert(schema.eventosSalida).values({
    id,
    tenantId,
    tipo: e.tipo,
    pedidoCodigo: e.pedidoCodigo ?? null,
    resourceId: e.resourceId ?? null,
    datos: e.datos ?? {},
    creado: sql`clock_timestamp()`,
  });
  return id;
}

/** Indica si el negocio tiene destino activo de eventos y el cliente usa WhatsApp (`wa:` o `bsuid:`). */
export async function avisaAlCliente(tenantId: string, resourceId: string | null | undefined): Promise<boolean> {
  if (!resourceId?.startsWith("wa:") && !resourceId?.startsWith("bsuid:")) return false;
  const [destino] = await db
    .select({ activo: schema.destinosEventosArm.activo })
    .from(schema.destinosEventosArm)
    .where(eq(schema.destinosEventosArm.tenantId, tenantId));
  return Boolean(destino?.activo);
}

/**
 * Resuelve el secreto de un destino de eventos: si guarda la palabra `env`,
 * lee `AGENTE_SECRETO` del entorno; si no, usa el valor guardado (destinos existentes).
 */
export function secretoDe(destino: { secreto: string }): string {
  if (destino.secreto === "env") return process.env.AGENTE_SECRETO?.trim() ?? "";
  return destino.secreto;
}

/** Firma el cuerpo crudo. El receptor debe calcular lo mismo con el secreto compartido. */
export function firmarEvento(secreto: string, timestamp: string, cuerpo: string): string {
  return `sha256=${createHmac("sha256", secreto).update(`${timestamp}.${cuerpo}`).digest("hex")}`;
}

/** Espera antes del siguiente intento: exponencial con aleatoriedad (0,5×–1,5×). */
export function esperaReintentoMs(intentos: number, azar: () => number = Math.random): number {
  const base = Math.min(ESPERA_BASE_MS * 2 ** Math.max(0, intentos - 1), ESPERA_MAXIMA_MS);
  return Math.round(base * (0.5 + azar()));
}

export async function configurarDestino(tenantId: string, p: { url: string; secreto: string; activo?: boolean }) {
  if (!/^https?:\/\//.test(p.url)) throw new Error("La URL del destino debe empezar con http:// o https://");
  if (p.secreto.length < 16) throw new Error("El secreto de firma debe tener al menos 16 caracteres");
  await db
    .insert(schema.destinosEventosArm)
    .values({ tenantId, url: p.url, secreto: p.secreto, activo: p.activo ?? true })
    .onConflictDoUpdate({
      target: schema.destinosEventosArm.tenantId,
      set: { url: p.url, secreto: p.secreto, activo: p.activo ?? true },
    });
}

export type ResultadoEnvio = { entregados: number; reintentos: number; fallidos: number };

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Entrega los eventos vencidos en orden por `(tenantId, pedidoCodigo)`.
 * - Filtra en la consulta los bloqueados por un evento anterior pendiente del mismo pedido (salvo > 2h o si también está listo en este lote).
 * - Procesa hasta 5 negocios en paralelo y en fila dentro de cada uno.
 * - Si uno falla, los siguientes del mismo pedido en el lote se devuelven a su `proximoIntentoEn` anterior sin contar intento.
 */
export async function enviarPendientes(
  opciones: { limite?: number; ahora?: Date; fetchFn?: FetchFn; azar?: () => number } = {},
): Promise<ResultadoEnvio> {
  const ahora = opciones.ahora ?? new Date();
  const corteBloqueo = new Date(ahora.getTime() - BLOQUEO_MAXIMO_MS);
  const fetchFn: FetchFn = opciones.fetchFn ?? ((url, init) => fetch(url, init));
  const resultado: ResultadoEnvio = { entregados: 0, reintentos: 0, fallidos: 0 };

  const lote = await db.transaction(async (tx) => {
    // Serializa solo la reserva (~1 ms) para que dos procesos concurrentes nunca dividan dos eventos del mismo pedido.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('eventos_salida_lote'))`);
    const filas = await tx
      .select()
      .from(schema.eventosSalida)
      .where(
        and(
          eq(schema.eventosSalida.estado, "pendiente"),
          lte(schema.eventosSalida.proximoIntentoEn, ahora),
          sql`(
            ${schema.eventosSalida.pedidoCodigo} is null
            or not exists (
              select 1 from eventos_salida prev
              where prev.tenant_id = ${schema.eventosSalida.tenantId}
                and prev.pedido_codigo = ${schema.eventosSalida.pedidoCodigo}
                and prev.estado = 'pendiente'
                and prev.creado > ${corteBloqueo}
                and prev.proximo_intento_en > ${ahora}
                and (prev.creado < ${schema.eventosSalida.creado} or (prev.creado = ${schema.eventosSalida.creado} and prev.id < ${schema.eventosSalida.id}))
            )
          )`,
        ),
      )
      .orderBy(asc(schema.eventosSalida.creado), asc(schema.eventosSalida.id))
      .limit(opciones.limite ?? 20)
      .for("update", { skipLocked: true });
    for (const f of filas) {
      await tx
        .update(schema.eventosSalida)
        .set({ proximoIntentoEn: new Date(ahora.getTime() + RESERVA_ENTREGA_MS) })
        .where(eq(schema.eventosSalida.id, f.id));
    }
    return filas;
  });

  if (lote.length === 0) return resultado;

  // Agrupar por negocio manteniendo el orden `(creado, id)` dentro de cada negocio.
  const porNegocio = new Map<string, typeof lote>();
  for (const ev of lote) {
    const lista = porNegocio.get(ev.tenantId);
    if (lista) lista.push(ev);
    else porNegocio.set(ev.tenantId, [ev]);
  }
  const grupos = [...porNegocio.entries()];
  let indice = 0;

  const procesarNegocio = async (tenantId: string, eventos: typeof lote) => {
    const [destino] = await db.select().from(schema.destinosEventosArm).where(eq(schema.destinosEventosArm.tenantId, tenantId));
    const pedidosBloqueados = new Set<string>();

    for (const ev of eventos) {
      if (ev.pedidoCodigo && pedidosBloqueados.has(ev.pedidoCodigo)) {
        // Devolver su proximoIntentoEn anterior sin enviar ni contar intento.
        await db
          .update(schema.eventosSalida)
          .set({ proximoIntentoEn: ev.proximoIntentoEn })
          .where(eq(schema.eventosSalida.id, ev.id));
        continue;
      }

      let error: string | null = null;
      if (!destino?.activo) {
        error = "El negocio no tiene un destino de eventos activo";
      } else {
        const cuerpo = JSON.stringify({
          id: ev.id,
          tipo: ev.tipo,
          tenantId: ev.tenantId,
          pedidoCodigo: ev.pedidoCodigo,
          resourceId: ev.resourceId,
          ocurridoEn: ev.creado.toISOString(),
          datos: ev.datos,
        });
        const timestamp = String(Math.floor(ahora.getTime() / 1000));
        try {
          const res = await fetchFn(destino.url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-arm-delivery-id": ev.id,
              "x-arm-timestamp": timestamp,
              "x-arm-signature": firmarEvento(secretoDe(destino), timestamp, cuerpo),
            },
            body: cuerpo,
            signal: AbortSignal.timeout(TIEMPO_ENTREGA_MS),
          });
          if (!res.ok) error = `El destino respondió HTTP ${res.status}`;
        } catch (e) {
          error = e instanceof Error ? e.message.slice(0, 200) : "Error de red";
        }
      }

      const intentos = ev.intentos + 1;
      if (!error) {
        await db
          .update(schema.eventosSalida)
          .set({ estado: "entregado", intentos, entregadoEn: ahora, ultimoError: null })
          .where(eq(schema.eventosSalida.id, ev.id));
        resultado.entregados++;
      } else if (ahora.getTime() - ev.creado.getTime() >= VENTANA_REINTENTOS_MS) {
        await db
          .update(schema.eventosSalida)
          .set({ estado: "fallido", intentos, ultimoError: error })
          .where(eq(schema.eventosSalida.id, ev.id));
        resultado.fallidos++;
      } else {
        await db
          .update(schema.eventosSalida)
          .set({
            intentos,
            ultimoError: error,
            proximoIntentoEn: new Date(ahora.getTime() + esperaReintentoMs(intentos, opciones.azar)),
          })
          .where(eq(schema.eventosSalida.id, ev.id));
        resultado.reintentos++;
        if (ev.pedidoCodigo && ev.creado.getTime() > corteBloqueo.getTime()) {
          pedidosBloqueados.add(ev.pedidoCodigo);
        }
      }
    }
  };

  const trabajadores = Math.min(CONCURRENCIA_NEGOCIOS, grupos.length);
  await Promise.all(
    Array.from({ length: trabajadores }, async () => {
      while (indice < grupos.length) {
        const actual = grupos[indice++];
        await procesarNegocio(actual[0], actual[1]);
      }
    }),
  );

  return resultado;
}

/** Alarma de salud de avisos: cuántos llevan > 5 min pendientes (sin contar los que esperan a otro) y cuántos fallaron en 24 h. */
export async function saludAvisos(
  tenantId: string,
  ahora = new Date(),
): Promise<{ pendientesDemorados: number; fallidos24h: number; total: number }> {
  const [destino] = await db
    .select({ activo: schema.destinosEventosArm.activo })
    .from(schema.destinosEventosArm)
    .where(eq(schema.destinosEventosArm.tenantId, tenantId));
  if (!destino?.activo) return { pendientesDemorados: 0, fallidos24h: 0, total: 0 };

  const hace5m = new Date(ahora.getTime() - 5 * 60_000);
  const hace24h = new Date(ahora.getTime() - 24 * 60 * 60 * 1000);
  const corteBloqueo = new Date(ahora.getTime() - BLOQUEO_MAXIMO_MS);

  const [[pend], [fall]] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.eventosSalida)
      .where(
        and(
          eq(schema.eventosSalida.tenantId, tenantId),
          eq(schema.eventosSalida.estado, "pendiente"),
          lte(schema.eventosSalida.creado, hace5m),
          sql`(
            ${schema.eventosSalida.pedidoCodigo} is null
            or not exists (
              select 1 from eventos_salida prev
              where prev.tenant_id = ${schema.eventosSalida.tenantId}
                and prev.pedido_codigo = ${schema.eventosSalida.pedidoCodigo}
                and prev.estado = 'pendiente'
                and prev.creado > ${corteBloqueo}
                and (prev.creado < ${schema.eventosSalida.creado} or (prev.creado = ${schema.eventosSalida.creado} and prev.id < ${schema.eventosSalida.id}))
            )
          )`,
        ),
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.eventosSalida)
      .where(
        and(
          eq(schema.eventosSalida.tenantId, tenantId),
          eq(schema.eventosSalida.estado, "fallido"),
          sql`${schema.eventosSalida.creado} >= ${hace24h}`,
        ),
      ),
  ]);

  const pendientesDemorados = pend?.n ?? 0;
  const fallidos24h = fall?.n ?? 0;
  return { pendientesDemorados, fallidos24h, total: pendientesDemorados + fallidos24h };
}

export async function listarEventos(tenantId: string, filtro: { estado?: "pendiente" | "entregado" | "fallido"; limite?: number } = {}) {
  const condiciones = [eq(schema.eventosSalida.tenantId, tenantId)];
  if (filtro.estado) condiciones.push(eq(schema.eventosSalida.estado, filtro.estado));
  return db
    .select()
    .from(schema.eventosSalida)
    .where(and(...condiciones))
    .orderBy(desc(schema.eventosSalida.creado))
    .limit(filtro.limite ?? 100);
}

export async function resumenEventos(tenantId: string) {
  const filas = await db
    .select({ estado: schema.eventosSalida.estado, n: sql<number>`count(*)::int` })
    .from(schema.eventosSalida)
    .where(eq(schema.eventosSalida.tenantId, tenantId))
    .groupBy(schema.eventosSalida.estado);
  const por = Object.fromEntries(filas.map((f) => [f.estado, f.n]));
  return { pendientes: por.pendiente ?? 0, fallidos: por.fallido ?? 0, entregados: por.entregado ?? 0 };
}

/** SOLO PANEL. Vuelve a poner en cola un evento fallido (o pendiente) para el próximo envío. */
export async function reintentarEvento(tenantId: string, id: string, usuario: string): Promise<boolean> {
  if (!usuario.trim()) throw new Error("Reintentar un evento requiere una persona identificada");
  return db.transaction(async (tx) => {
    const filas = await tx
      .update(schema.eventosSalida)
      .set({ estado: "pendiente", proximoIntentoEn: new Date() })
      .where(and(eq(schema.eventosSalida.tenantId, tenantId), eq(schema.eventosSalida.id, id), sql`${schema.eventosSalida.estado} <> 'entregado'`))
      .returning({ id: schema.eventosSalida.id });
    if (filas.length === 0) return false;
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "evento_reintentado",
      entidad: "evento_salida",
      entidadId: id,
      detalle: {},
    });
    return true;
  });
}
