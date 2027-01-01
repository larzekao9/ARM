import { eq, sql } from "drizzle-orm";
import { db, schema, siExisteTabla } from "../db";
import { marcarCambio } from "./suscripciones";

export type AgenteConfigDb = {
  tenantId: string;
  nombre: string;
  trato: "usted" | "tu";
  atiende: "siempre" | "fuera_de_horario";
  indicaciones: string;
  probadoEn: Date | null;
};

export async function leerAgenteConfig(tenantId: string): Promise<AgenteConfigDb> {
  const fila = await siExisteTabla(async () => {
    const [r] = await db
      .select()
      .from(schema.agenteConfig)
      .where(eq(schema.agenteConfig.tenantId, tenantId));
    return r ?? null;
  }, null);

  if (!fila) {
    return {
      tenantId,
      nombre: "Asistente",
      trato: "usted",
      atiende: "siempre",
      indicaciones: "",
      probadoEn: null,
    };
  }
  return {
    tenantId: fila.tenantId,
    nombre: fila.nombre,
    trato: fila.trato === "tu" ? "tu" : "usted",
    atiende: fila.atiende === "fuera_de_horario" ? "fuera_de_horario" : "siempre",
    indicaciones: fila.indicaciones,
    probadoEn: fila.probadoEn,
  };
}

export async function guardarAgenteConfig(
  tenantId: string,
  datos: {
    nombre: string;
    trato: "usted" | "tu";
    atiende: "siempre" | "fuera_de_horario";
    indicaciones: string;
  },
): Promise<void> {
  const nombre = datos.nombre.trim();
  const indicaciones = datos.indicaciones.trim();
  if (nombre.length < 2 || nombre.length > 30) {
    throw new Error("El nombre del agente debe tener entre 2 y 30 letras.");
  }
  if (indicaciones.length > 600) {
    throw new Error("Las indicaciones no pueden superar 600 letras.");
  }
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.agenteConfig)
      .values({
        tenantId,
        nombre,
        trato: datos.trato,
        atiende: datos.atiende,
        indicaciones,
      })
      .onConflictDoUpdate({
        target: schema.agenteConfig.tenantId,
        set: {
          nombre,
          trato: datos.trato,
          atiende: datos.atiende,
          indicaciones,
          actualizado: sql`now()`,
        },
      });
    await marcarCambio(tx, tenantId);
  });
}

export async function marcarAgenteProbado(tenantId: string): Promise<void> {
  await db
    .insert(schema.agenteConfig)
    .values({ tenantId, probadoEn: new Date() })
    .onConflictDoUpdate({
      target: schema.agenteConfig.tenantId,
      set: { probadoEn: sql`COALESCE(${schema.agenteConfig.probadoEn}, now())`, actualizado: sql`now()` },
    });
}
