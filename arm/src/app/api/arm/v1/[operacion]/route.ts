import { manejarOperacionApiV1 } from "@/controllers/api-arm";

/**
 * Puerta HTTP versionada del ARM v1 (`/api/arm/v1/<operacion>`).
 * Toda la lógica vive en `controllers/api-arm.ts`; esta ruta no toca la base de datos.
 */
export async function POST(req: Request, { params }: { params: Promise<{ operacion: string }> }) {
  const { operacion } = await params;
  return manejarOperacionApiV1(req, operacion);
}
