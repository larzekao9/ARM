import { defineConfig } from "drizzle-kit";

/** Migraciones de la base del ARM (el negocio). Las de la base propia de Nova están en agente. */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/models/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL?.trim() || "postgresql://localhost:5432/nova" },
});
