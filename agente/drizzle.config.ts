import { defineConfig } from "drizzle-kit";

/** Migraciones de la base PROPIA de Nova (uso del modelo). Las del ARM están en arm. */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/mastra/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.NOVA_DATABASE_URL?.trim() || "postgresql://localhost:5432/nova_agente" },
});
