import { eq } from "drizzle-orm";
import { db, schema } from "../db";

export type MetodoPago = { tipo: string; nombre: string; detalle: string };

export type Negocio = {
  tenantId: string;
  negocio: { nombre: string; rubro: string; ciudad: string; moneda: string };
  agente: { nombre: string; tono: string };
  horario_atencion: { texto: string; fuera_de_horario: string };
  metodos_pago: MetodoPago[];
  politicas: {
    mayoreo_desde_unidades_default: number;
    mayoreo: string;
    descuentos: string;
    pago: string;
  };
};

/** Configuración del negocio (nombre del agente, tono, pagos, políticas) desde Postgres. */
export async function cargarNegocio(tenantId: string): Promise<Negocio> {
  const [fila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!fila) throw new Error(`No existe el negocio "${tenantId}". ¿Corriste npm run db:seed?`);
  return fila.config as Negocio;
}
