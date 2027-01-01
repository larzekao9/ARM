import { formatearBs } from "@nova/comun/numeros";

export type ChequeoComprobante = { ok: boolean; etiqueta: string; clave: string };

/** C1/C2: resume las validaciones automáticas del comprobante y el aviso de confirmación si falla alguna. */
export function resumenValidacionComprobante(c: {
  validaciones: unknown;
  montoBs?: number | null;
  nroOperacion?: string | null;
  destinatario?: string | null;
  fechaOperacion?: string | null;
  extraido?: unknown;
}, moneda?: string) {
  const v = (c.validaciones ?? {}) as Partial<{
    legible: boolean;
    monto_ok: boolean;
    destinatario_ok: boolean;
    operacion_nueva: boolean;
    fecha_ok: boolean;
  }>;
  const chequeos: ChequeoComprobante[] = [
    { clave: "legible", ok: Boolean(v.legible), etiqueta: v.legible ? "Lectura completa" : "Lectura incompleta" },
    {
      clave: "monto_ok",
      ok: Boolean(v.monto_ok),
      etiqueta: v.monto_ok ? "Monto coincide" : c.montoBs != null ? `Monto distinto (${formatearBs(c.montoBs, moneda)})` : "Verificar monto",
    },
    { clave: "destinatario_ok", ok: Boolean(v.destinatario_ok), etiqueta: v.destinatario_ok ? "Destinatario válido" : "Revisar destinatario" },
    { clave: "operacion_nueva", ok: Boolean(v.operacion_nueva), etiqueta: v.operacion_nueva ? "Operación única" : "Operación repetida" },
    { clave: "fecha_ok", ok: Boolean(v.fecha_ok), etiqueta: v.fecha_ok ? "Fecha reciente" : "Revisar fecha" },
  ];
  const fallidos = chequeos.filter((x) => !x.ok);
  const todoOk = fallidos.length === 0;
  const confirmarAprobacion = todoOk
    ? undefined
    : `Hay alertas en la revisión automática (${fallidos.map((f) => f.etiqueta).join(", ")}). ¿Confirma que verificó el pago en su banco y desea aprobarlo?`;
  return { chequeos, todoOk, confirmarAprobacion, extraido: c.extraido ?? null };
}
