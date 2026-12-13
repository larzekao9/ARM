import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { ErrorApiArmSchema, OPERACIONES_API_V1 } from "../packages/contrato/src";

/**
 * Genera el contrato JSON Schema de la API ARM v1 desde los esquemas Zod (`packages/contrato/dist/`).
 * Permite al repo del agente Python generar sus modelos Pydantic sin compartir código TS.
 */

const RAIZ = resolve(__dirname, "..");
const DIST = join(RAIZ, "packages", "contrato", "dist");
mkdirSync(DIST, { recursive: true });

const definiciones: Record<string, unknown> = {
  ErrorApiArm: z.toJSONSchema(ErrorApiArmSchema, { target: "draft-2020-12" }),
};

const operacionesMeta: Record<string, { escritura: boolean; entradaRef: string; salidaRef: string }> = {};

for (const [nombre, def] of Object.entries(OPERACIONES_API_V1)) {
  const entradaNombre = `Entrada_${nombre}`;
  const salidaNombre = `Salida_${nombre}`;
  const entradaSchema = z.toJSONSchema(def.entrada, { target: "draft-2020-12" });
  const salidaSchema = z.toJSONSchema(def.salida, { target: "draft-2020-12" });

  definiciones[entradaNombre] = entradaSchema;
  definiciones[salidaNombre] = salidaSchema;
  operacionesMeta[nombre] = {
    escritura: def.escritura,
    entradaRef: `#/$defs/${entradaNombre}`,
    salidaRef: `#/$defs/${salidaNombre}`,
  };

  writeFileSync(
    join(DIST, `${nombre}.schema.json`),
    JSON.stringify(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: `ARM API v1 · ${nombre}`,
        escritura: def.escritura,
        entrada: entradaSchema,
        salida: salidaSchema,
        error: definiciones.ErrorApiArm,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
}

const bundle = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://arm.local/schemas/api-v1.schema.json",
  title: "ARM API v1",
  version: "1.0.0",
  operaciones: operacionesMeta,
  $defs: definiciones,
};

const destinoBundle = join(DIST, "api-v1.schema.json");
writeFileSync(destinoBundle, JSON.stringify(bundle, null, 2) + "\n", "utf8");

console.log(`✅ JSON Schema generado en packages/contrato/dist/ (${Object.keys(OPERACIONES_API_V1).length} operaciones + bundle api-v1.schema.json)`);
