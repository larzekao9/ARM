import { asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { plantillaDe } from "@nova/comun/rubros";
import { leerImagenPrivada } from "./almacen";

import type { Negocio, NegocioDisponible, Ubicacion } from "@nova/contrato";
export type { AgenteConfig, EstiloAgente, MetodoPago, Negocio, Ubicacion } from "@nova/contrato";

/** Configuración del negocio (nombre del agente, tono, pagos, políticas) desde Postgres. */
export async function cargarNegocio(tenantId: string): Promise<Negocio> {
  const [fila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!fila) throw new Error(`No existe el negocio "${tenantId}". ¿Corriste npm run db:seed?`);
  const config = fila.config as Negocio;
  // Los sinónimos del rubro se suman a los del negocio; si chocan, mandan los del negocio.
  const sinonimos = { ...plantillaDe(config.negocio?.rubro, config.plantilla).sinonimos, ...(config.sinonimos ?? {}) };
  // La imagen y su ruta privada NUNCA salen en el negocio: solo si hay QR vigente y hasta cuándo.
  const qr = (config as unknown as { cuenta_qr?: CuentaQr | null }).cuenta_qr;
  const { cuenta_qr: _omitida, ...resto } = config as Negocio & { cuenta_qr?: unknown };
  void _omitida;
  return { ...resto, sinonimos, ubicacion: (fila.ubicacion as Ubicacion | null) ?? null, qr_pago: qrVigente(qr) ? { vigente_hasta: qr!.vigenteHasta! } : null, estado: fila.estado };
}

export type CuentaQr = { titular: string; numero: string; imagenRef?: string; imagenMime?: string; vigenteHasta?: string };

const hoy = () => new Date().toISOString().slice(0, 10);
/** El QR sirve si tiene imagen y su fecha de vigencia (AAAA-MM-DD) no pasó. */
export function qrVigente(qr: CuentaQr | null | undefined): boolean {
  return !!qr?.imagenRef && !!qr.vigenteHasta && qr.vigenteHasta >= hoy();
}

/** Imagen del QR de cobro (null si no hay o venció). */
export async function leerQrPago(tenantId: string): Promise<{ mime: string; base64: string } | null> {
  const [fila] = await db.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  const qr = (fila?.config as { cuenta_qr?: CuentaQr | null } | undefined)?.cuenta_qr;
  if (!qr || !qrVigente(qr)) return null;
  try {
    return { mime: qr.imagenMime ?? "image/png", base64: leerImagenPrivada(qr.imagenRef!).toString("base64") };
  } catch {
    return null;
  }
}

/** Negocios con el agente ya publicado (los que un cliente puede elegir en el chat). */
export async function listarNegociosDisponibles(): Promise<NegocioDisponible[]> {
  const filas = await db.select({ tenantId: schema.negocios.tenantId, nombre: schema.negocios.nombre, config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.estado, "publicado")).orderBy(asc(schema.negocios.nombre));
  return filas.map((f) => ({ tenantId: f.tenantId, nombre: f.nombre, rubro: (f.config as { negocio?: { rubro?: string } } | null)?.negocio?.rubro ?? null }));
}
