import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { plantillaDe } from "./rubros";

export type MetodoPago = { tipo: string; nombre: string; detalle: string };

export type Ubicacion = { direccion: string; link: string; lat: number | null; lng: number | null };

export type EstiloAgente = {
  preset?: string;
  formalidad?: "usted" | "tu";
  detalle?: "conciso" | "detallado";
  emojis?: "ninguno" | "moderado" | "frecuente";
  saludo?: string;
  instrucciones_extra?: string;
  respuestas_ejemplo?: Record<string, string>;
};

export type AgenteConfig = {
  nombre: string;
  tono: string;
  estilo?: EstiloAgente;
};

export type Negocio = {
  tenantId: string;
  negocio: { nombre: string; rubro: string; ciudad: string; moneda: string };
  agente: AgenteConfig;
  horario_atencion: { texto: string; fuera_de_horario: string };
  metodos_pago: MetodoPago[];
  /** Nombres a los que se acepta el pago. El destinatario del comprobante debe coincidir con alguno. */
  destinatarios_validos: string[];
  politicas: {
    mayoreo_desde_unidades_default: number;
    mayoreo: string;
    descuentos: string;
    pago: string;
  };
  /** ¿Lleva control de cantidades? Si no, Nova no dirá cuántas unidades hay. */
  inventario?: { controla_stock: boolean };
  /** ¿Hace delivery? Si no, solo recojo en tienda. */
  entrega?: { delivery: boolean };
  /** Palabras del cliente → palabras del catálogo (ej. pintar → pintura). Propias de cada rubro. */
  sinonimos?: Record<string, string[]>;
  /** Plantilla de rubro elegida a mano (opcional); si falta, se deduce del texto del rubro. */
  plantilla?: string;
  ubicacion?: Ubicacion | null;
  estado?: string;
};

/** Configuración del negocio (nombre del agente, tono, pagos, políticas) desde Postgres. */
export async function cargarNegocio(tenantId: string): Promise<Negocio> {
  const [fila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!fila) throw new Error(`No existe el negocio "${tenantId}". ¿Corriste npm run db:seed?`);
  const config = fila.config as Negocio;
  // Los sinónimos del rubro se suman a los del negocio; si chocan, mandan los del negocio.
  const sinonimos = { ...plantillaDe(config.negocio?.rubro, config.plantilla).sinonimos, ...(config.sinonimos ?? {}) };
  return { ...config, sinonimos, ubicacion: (fila.ubicacion as Ubicacion | null) ?? null, estado: fila.estado };
}
