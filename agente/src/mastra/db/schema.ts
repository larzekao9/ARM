import { index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

/**
 * BASE DE DATOS PROPIA DE NOVA (F1.4b). Aquí solo viven datos del agente: el registro de uso del modelo y, en la misma base,
 * la memoria de conversación de Mastra (tablas mastra_*). NADA del negocio (catálogo, pedidos, clientes...): eso es del ARM.
 */

/** Registro de uso del modelo por mensaje (RF-09). Nunca guarda texto del cliente. */
export const usoModelo = pgTable(
  "uso_modelo",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    /** agente | atajo | codigo | vision | audio */
    origen: text("origen").notNull(),
    modelo: text("modelo"),
    /** rapido | completo */
    nivel: text("nivel"),
    ms: integer("ms").notNull().default(0),
    tokensEntrada: integer("tokens_entrada").notNull().default(0),
    tokensSalida: integer("tokens_salida").notNull().default(0),
    herramientas: jsonb("herramientas").notNull().default([]),
    /** Cuántas veces la guardia de salida pidió rehacer la respuesta, y si el cliente recibió el mensaje neutro. */
    reintentosGuardia: integer("reintentos_guardia").notNull().default(0),
    cortada: integer("cortada").notNull().default(0),
    ok: integer("ok").notNull().default(1),
  },
  (t) => [index("uso_tenant_creado").on(t.tenantId, t.creado)],
);
