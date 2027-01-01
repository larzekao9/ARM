import { localDelNegocio } from "@/models/datos";
import { createHmac } from "node:crypto";
import { and, eq, isNull, like, lte, ne, sql } from "drizzle-orm";
import { db, schema, siExisteTabla } from "@/models/db";
import { hashClaveApi } from "@/models/api-arm";
import { esperaReintentoMs } from "@/models/eventos-salida";
import { firmarLlamadaAgente } from "@/services/canal-bandeja";

const MAX_ESPERA_MS = 15 * 60 * 1000;
const PLAZO_ENVIO_MS = 5_000;
const LOTE_MAX = 20;

/** Clave del ARM por negocio: coincide con `plan-produccion/referencia/credencial.md` y Nova. */
export function calcularClaveArm(secreto: string, tenantId: string, version: number): string {
  const hex = createHmac("sha256", secreto).update(`arm-api:${tenantId}:${version}`).digest("hex");
  return `arm_plt_${hex}`;
}

/**
 * Inserta el hash de la clave determinista `plataforma-v<n>` (600/min) y asegura el destino de
 * avisos (`secreto = 'env'`) solo si el negocio aún no tiene ninguno.
 */
export async function asegurarCredencial(
  tenantId: string,
  credencialVersion: number,
  secreto: string,
  agenteUrl: string,
): Promise<void> {
  const clave = calcularClaveArm(secreto, tenantId, credencialVersion);
  const claveHash = hashClaveApi(clave);
  const nombre = `plataforma-v${credencialVersion}`;
  await db
    .insert(schema.credencialesApiArm)
    .values({
      tenantId,
      nombre,
      prefijo: clave.slice(0, 16),
      claveHash,
      alcance: "agente_v1",
      limitePorMinuto: 600,
      exigirCotizacion: false,
    })
    .onConflictDoNothing({ target: schema.credencialesApiArm.claveHash });

  const [dest] = await db
    .select({ tenantId: schema.destinosEventosArm.tenantId })
    .from(schema.destinosEventosArm)
    .where(eq(schema.destinosEventosArm.tenantId, tenantId));

  if (!dest) {
    const base = agenteUrl.replace(/\/+$/, "");
    await db
      .insert(schema.destinosEventosArm)
      .values({
        tenantId,
        url: `${base}/arm/events`,
        urlApi: base,
        secreto: "env",
        activo: true,
      })
      .onConflictDoNothing();
  }
}

type ReservaSync = {
  tenantId: string;
  planId: string;
  servicio: string;
  agenteEncendido: boolean;
  credencialVersion: number;
  version: number;
  intentos: number;
};

async function armarFoto(r: ReservaSync): Promise<Record<string, unknown> | null> {
  const [neg] = await db
    .select({ nombre: schema.negocios.nombre, horario: schema.negocios.horario })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, r.tenantId));
  if (!neg) return null;

  const [plan] = await db
    .select({ maxConversaciones: schema.planes.maxConversaciones })
    .from(schema.planes)
    .where(eq(schema.planes.id, r.planId));

  const [ag] = await db
    .select()
    .from(schema.agenteConfig)
    .where(eq(schema.agenteConfig.tenantId, r.tenantId));

  const local = await localDelNegocio(r.tenantId);
  return {
    version: r.version,
    nombre: neg.nombre,
    servicio: r.servicio === "suspendido" ? "suspendido" : "activo",
    credencial_version: r.credencialVersion,
    zona_horaria: local.zona,
    moneda: local.moneda,
    horario: (neg.horario as Record<string, unknown> | null) ?? {},
    limite_conversaciones: plan?.maxConversaciones ?? 300,
    agente: {
      encendido: r.agenteEncendido,
      nombre: ag?.nombre ?? "Asistente",
      trato: ag?.trato === "tu" ? "tu" : "usted",
      atiende: ag?.atiende === "fuera_de_horario" ? "fuera_de_horario" : "siempre",
      indicaciones: ag?.indicaciones ?? "",
    },
  };
}

export type OpcionesSync = {
  fetchFn?: typeof fetch;
  agenteUrl?: string;
  agenteSecreto?: string;
  soloTenantId?: string;
};

/**
 * Envía a Nova la foto completa de hasta 20 negocios pendientes (`version_enviada < version`).
 * Nunca mantiene una transacción abierta durante la llamada HTTP a Nova.
 */
export async function sincronizarNegocios(
  opciones: OpcionesSync = {},
): Promise<{ enviados: number; errores: number }> {
  const agenteUrl = (opciones.agenteUrl ?? process.env.AGENTE_URL ?? "").trim().replace(/\/+$/, "");
  const agenteSecreto = (opciones.agenteSecreto ?? process.env.AGENTE_SECRETO ?? "").trim();
  if (!agenteUrl || !agenteSecreto) return { enviados: 0, errores: 0 };

  const tablaExiste = await siExisteTabla(async () => {
    await db.select({ t: schema.suscripciones.tenantId }).from(schema.suscripciones).limit(1);
    return true;
  }, false);
  if (!tablaExiste) return { enviados: 0, errores: 0 };

  // 1. Reservar hasta 20 negocios pendientes con FOR UPDATE SKIP LOCKED y cerrar la transacción.
  const reservados = await db.transaction(async (tx) => {
    const conds = [
      sql`${schema.suscripciones.versionEnviada} < ${schema.suscripciones.version}`,
      lte(schema.suscripciones.proximoEnvioEn, sql`now()`),
    ];
    if (opciones.soloTenantId) {
      conds.push(eq(schema.suscripciones.tenantId, opciones.soloTenantId));
    }
    const filas = await tx
      .select({
        tenantId: schema.suscripciones.tenantId,
        planId: schema.suscripciones.planId,
        servicio: schema.suscripciones.servicio,
        agenteEncendido: schema.suscripciones.agenteEncendido,
        credencialVersion: schema.suscripciones.credencialVersion,
        version: schema.suscripciones.version,
        intentos: schema.suscripciones.intentos,
      })
      .from(schema.suscripciones)
      .where(and(...conds))
      .limit(LOTE_MAX)
      .for("update", { skipLocked: true });

    const enUnMinuto = new Date(Date.now() + 60_000);
    for (const f of filas) {
      await tx
        .update(schema.suscripciones)
        .set({ proximoEnvioEn: enUnMinuto })
        .where(eq(schema.suscripciones.tenantId, f.tenantId));
    }
    return filas;
  });

  if (reservados.length === 0) return { enviados: 0, errores: 0 };

  const fetchFn = opciones.fetchFn ?? fetch;
  let enviados = 0;
  let errores = 0;

  // 2. Fuera de transacción: asegurar credencial, enviar foto y registrar resultado.
  for (const r of reservados) {
    try {
      await asegurarCredencial(r.tenantId, r.credencialVersion, agenteSecreto, agenteUrl);
      const foto = await armarFoto(r);
      if (!foto) continue;
      const cuerpo = JSON.stringify(foto);
      const ruta = "/arm/plataforma/negocio";
      const ts = String(Math.floor(Date.now() / 1000));
      const firma = firmarLlamadaAgente(agenteSecreto, ts, "POST", ruta, r.tenantId, cuerpo);

      const resp = await fetchFn(`${agenteUrl}${ruta}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Tenant-Id": r.tenantId,
          "X-Arm-Timestamp": ts,
          "X-Arm-Signature": firma,
        },
        body: cuerpo,
        signal: AbortSignal.timeout(PLAZO_ENVIO_MS),
      });

      if (!resp.ok) {
        throw new Error(`Nova respondió ${resp.status}`);
      }

      await db.transaction(async (tx) => {
        await tx
          .update(schema.suscripciones)
          .set({
            versionEnviada: sql`GREATEST(${schema.suscripciones.versionEnviada}, ${r.version})`,
            intentos: 0,
            ultimoError: null,
            actualizado: sql`now()`,
          })
          .where(eq(schema.suscripciones.tenantId, r.tenantId));

        // Revocar credenciales plataforma-v* de versiones anteriores
        const vigenteNombre = `plataforma-v${r.credencialVersion}`;
        await tx
          .update(schema.credencialesApiArm)
          .set({ revocadaEn: sql`now()` })
          .where(
            and(
              eq(schema.credencialesApiArm.tenantId, r.tenantId),
              like(schema.credencialesApiArm.nombre, "plataforma-v%"),
              ne(schema.credencialesApiArm.nombre, vigenteNombre),
              isNull(schema.credencialesApiArm.revocadaEn),
            ),
          );
      });
      enviados++;
    } catch (err) {
      errores++;
      const nuevosIntentos = r.intentos + 1;
      const espera = Math.min(esperaReintentoMs(nuevosIntentos), MAX_ESPERA_MS);
      const msg = (err instanceof Error ? err.message : "Error de conexión").slice(0, 200);
      await db
        .update(schema.suscripciones)
        .set({
          intentos: nuevosIntentos,
          proximoEnvioEn: new Date(Date.now() + espera),
          ultimoError: msg,
        })
        .where(eq(schema.suscripciones.tenantId, r.tenantId));
    }
  }

  return { enviados, errores };
}

/** Intento inmediato tras guardar ajustes: nunca falla el guardado ni espera más de 5 s. */
export async function intentarSincronizarAhora(tenantId: string): Promise<void> {
  try {
    await sincronizarNegocios({ soloTenantId: tenantId });
  } catch {
    // El trabajador periódico reintentará automáticamente.
  }
}
