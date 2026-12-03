import { Mastra } from "@mastra/core";
import { PostgresStore } from "@mastra/pg";
import { nova } from "./agents/nova";
import { cadenaNova } from "./db";

// La memoria de conversación (hilos y mensajes, tablas mastra_*) vive en la base PROPIA de Nova (NOVA_DATABASE_URL),
// no en la del negocio: así Studio, el chat web y los scripts comparten historial y Nova no necesita la base del ARM.
const connectionString = cadenaNova();

export const mastra = new Mastra({
  agents: { nova },
  storage: new PostgresStore({ id: "nova-storage", connectionString }),
});
