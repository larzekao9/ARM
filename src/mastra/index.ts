import { Mastra } from "@mastra/core";
import { PostgresStore } from "@mastra/pg";
import { nova } from "./agents/nova";

// La memoria de conversación (hilos y mensajes) vive en el mismo Postgres que el negocio (tablas mastra_*),
// así Studio, el chat web y los scripts comparten historial y sobrevive a los despliegues.
const connectionString = process.env.DATABASE_URL?.trim() || "postgresql://localhost:5432/nova";

export const mastra = new Mastra({
  agents: { nova },
  storage: new PostgresStore({ id: "nova-storage", connectionString }),
});
