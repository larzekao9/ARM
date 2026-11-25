import { Mastra } from "@mastra/core";
import { LibSQLStore } from "@mastra/libsql";
import { nova } from "./agents/nova";
import { raizProyecto } from "./raiz";

// Ruta absoluta: Studio y Next.js comparten la misma base local de memoria.
const dbUrl = `file:${raizProyecto()}/mastra.db`;

export const mastra = new Mastra({
  agents: { nova },
  storage: new LibSQLStore({ id: "nova-storage", url: dbUrl }),
});
