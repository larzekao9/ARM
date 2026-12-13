import { asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { plantillaDe } from "@nova/comun/rubros";
import { guardarImagenPrivada, ImagenInvalida, leerImagenPrivada } from "./almacen";
import { armarPagos, armarUbicacion, horarioATexto, limpiarTexto, validarHorario, type Horario } from "./configuracion";

import type { Negocio, Ubicacion } from "@nova/contrato";
export type { MetodoPago, Negocio, Ubicacion } from "@nova/contrato";

/** Configuración del negocio (pagos, políticas, horario) desde Postgres. */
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

/** Datos públicos del negocio (horario, ubicación, recojo, formas de pago y QR vigente) para API v1. */
/** Dirección con ciudad y país al final, sin repetir lo que el dueño ya escribió. */
function conCiudadYPais(direccion: string, negocio: { ciudad?: string; pais?: string } | undefined): string {
  if (!direccion) return "";
  const extras = [negocio?.ciudad, negocio?.pais].filter((x): x is string => !!x && !direccion.toLowerCase().includes(x.toLowerCase()));
  return [direccion, ...extras].join(", ");
}

export async function cargarInformacionNegocio(tenantId: string) {
  const [fila] = await db
    .select({
      nombre: schema.negocios.nombre,
      recojoDireccion: schema.negocios.recojoDireccion,
      recojoHorario: schema.negocios.recojoHorario,
    })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, tenantId));
  if (!fila) throw new Error(`No existe el negocio "${tenantId}".`);

  const negocio = await cargarNegocio(tenantId);
  const qrImg = await leerQrPago(tenantId);
  const qr =
    qrImg && negocio.qr_pago?.vigente_hasta
      ? { mime: qrImg.mime, base64: qrImg.base64, vigenteHasta: negocio.qr_pago.vigente_hasta }
      : null;

  return {
    nombre: negocio.negocio?.nombre || fila.nombre || "",
    rubro: negocio.negocio?.rubro ?? "",
    delivery: negocio.entrega?.delivery !== false,
    direccion: conCiudadYPais(negocio.ubicacion?.direccion ?? "", negocio.negocio),
    ubicacionLink: negocio.ubicacion?.link ?? "",
    horarioTexto: negocio.horario_atencion?.texto ?? "",
    recojoDireccion: conCiudadYPais(fila.recojoDireccion ?? "", negocio.negocio),
    recojoHorario: fila.recojoHorario ?? "",
    metodosPago: negocio.metodos_pago ?? [],
    qr,
  };
}

// ---------- Configuración que edita el dueño (este módulo es su único escritor) ----------

export type ResultadoGuardado = { ok: true; mensaje: string } | { ok: false; error: string };

type Config = Record<string, any>;
type Columnas = Partial<typeof schema.negocios.$inferInsert>;

const MAX_BYTES_QR = 3 * 1024 * 1024;
/** El QR que sube el dueño debe seguir sirviendo al menos este tiempo; se guarda hasta cuándo vale. */
const DIAS_VIGENCIA_QR = 365;

/** Lo que muestra la pantalla de configuración. */
export async function leerConfiguracion(tenantId: string) {
  const [fila] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!fila) return null;
  const config = (fila.config ?? {}) as Config;
  const metodos = (config.metodos_pago ?? []) as Array<{ tipo: string }>;
  const cuenta = (config.cuenta_qr ?? null) as CuentaQr | null;
  return {
    nombre: fila.nombre,
    rubro: String(config.negocio?.rubro ?? ""),
    ciudad: String(config.negocio?.ciudad ?? ""),
    pais: String(config.negocio?.pais ?? ""),
    horario: (fila.horario as Horario | null) ?? null,
    ubicacion: (fila.ubicacion as Ubicacion | null) ?? null,
    pagos: {
      qr: metodos.some((m) => m.tipo === "qr"),
      efectivo: metodos.some((m) => m.tipo === "efectivo"),
      titular: cuenta?.titular ?? "",
      cuenta: cuenta?.numero ?? "",
      tieneImagen: !!cuenta?.imagenRef,
      vigenteHasta: cuenta?.vigenteHasta ?? null,
    },
    delivery: config.entrega?.delivery !== false,
  };
}

/** Mezcla cambios en `config` con la fila bloqueada y deja constancia en la auditoría. */
async function guardar(tenantId: string, usuario: string, seccion: string, cambios: { config?: (c: Config) => Config; columnas?: Columnas }) {
  if (!usuario.trim()) throw new Error("Configurar el negocio requiere una persona identificada");
  await db.transaction(async (tx) => {
    const [n] = await tx.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).for("update");
    if (!n) throw new Error(`No existe el negocio "${tenantId}".`);
    const config = (n.config ?? {}) as Config;
    await tx
      .update(schema.negocios)
      .set({ ...(cambios.columnas ?? {}), config: cambios.config ? cambios.config(config) : config })
      .where(eq(schema.negocios.tenantId, tenantId));
    await tx.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: `config_${seccion}`, entidad: "negocio", entidadId: tenantId });
  });
}

export async function guardarDatosNegocio(tenantId: string, d: { nombre: unknown; rubro: unknown }, usuario: string): Promise<ResultadoGuardado> {
  const nombre = limpiarTexto(d.nombre, 80);
  const rubro = limpiarTexto(d.rubro, 60);
  if (nombre.length < 2 || rubro.length < 2) return { ok: false, error: "Indique el nombre y a qué se dedica el negocio." };
  await guardar(tenantId, usuario, "negocio", {
    columnas: { nombre },
    config: (c) => ({
      ...c,
      negocio: { ciudad: "", ...(c.negocio ?? {}), nombre, rubro, moneda: "Bs" },
      destinatarios_validos: Array.from(new Set([...((c.destinatarios_validos as string[]) ?? []), nombre])).slice(0, 6),
    }),
  });
  return { ok: true, mensaje: "Datos del negocio guardados." };
}

export async function guardarHorarioNegocio(tenantId: string, horario: Horario, usuario: string): Promise<ResultadoGuardado> {
  const error = validarHorario(horario);
  if (error) return { ok: false, error };
  const texto = horarioATexto(horario);
  if (!texto) return { ok: false, error: "Indique al menos un día con horario de atención." };
  await guardar(tenantId, usuario, "horario", {
    columnas: { horario, recojoHorario: texto },
    config: (c) => ({ ...c, horario_atencion: { ...(c.horario_atencion ?? {}), texto } }),
  });
  return { ok: true, mensaje: `Horario guardado: ${texto}.` };
}

export async function guardarUbicacionNegocio(tenantId: string, d: { direccion: unknown; ciudad: unknown; pais: unknown; link: unknown }, usuario: string): Promise<ResultadoGuardado> {
  const r = armarUbicacion(d);
  if (!r.ok) return { ok: false, error: r.error };
  const ubicacion = r.ubicacion;
  // Si el enlace no cambió y no trae coordenadas, se conservan las que ya había.
  const previa = (await leerConfiguracion(tenantId))?.ubicacion;
  if (ubicacion.lat === null && previa && previa.link === ubicacion.link && previa.direccion === ubicacion.direccion) {
    ubicacion.lat = previa.lat;
    ubicacion.lng = previa.lng;
  }
  await guardar(tenantId, usuario, "ubicacion", {
    columnas: { ubicacion, recojoDireccion: ubicacion.direccion },
    config: (c) => ({ ...c, negocio: { ...(c.negocio ?? {}), ciudad: limpiarTexto(d.ciudad, 60), pais: limpiarTexto(d.pais, 60) } }),
  });
  return { ok: true, mensaje: "Dirección guardada." };
}

export async function guardarPagosNegocio(
  tenantId: string,
  d: { qr: boolean; titular: unknown; cuenta: unknown; efectivo: boolean; imagenQr: Buffer | null; confirmaVigencia: boolean },
  usuario: string,
): Promise<ResultadoGuardado> {
  const v = armarPagos(d);
  if (!v.ok) return { ok: false, error: v.error };
  let cuentaQr: CuentaQr | null = v.cuentaQr;
  if (cuentaQr) {
    const [n] = await db.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
    const previa = (n?.config as { cuenta_qr?: CuentaQr | null } | undefined)?.cuenta_qr;
    if (d.imagenQr && d.imagenQr.length > 0) {
      if (!d.confirmaVigencia) return { ok: false, error: "Confirme que el QR que sube no vence durante al menos 1 año." };
      if (d.imagenQr.length > MAX_BYTES_QR) return { ok: false, error: "La imagen del QR supera 3 MB." };
      try {
        const g = guardarImagenPrivada(tenantId, d.imagenQr);
        const hasta = new Date(Date.now() + DIAS_VIGENCIA_QR * 86_400_000).toISOString().slice(0, 10);
        cuentaQr = { ...cuentaQr, imagenRef: g.ref, imagenMime: g.mime, vigenteHasta: hasta };
      } catch (err) {
        return { ok: false, error: err instanceof ImagenInvalida ? err.message : "No se pudo guardar la imagen del QR." };
      }
    } else if (previa?.imagenRef) {
      cuentaQr = { ...cuentaQr, imagenRef: previa.imagenRef, imagenMime: previa.imagenMime, vigenteHasta: previa.vigenteHasta };
    } else {
      return { ok: false, error: "Suba la imagen de su QR de cobro (PNG, JPG o WEBP): se muestra al cliente para que pague." };
    }
  }
  await guardar(tenantId, usuario, "pagos", {
    config: (c) => ({ ...c, metodos_pago: v.metodos, destinatarios_validos: v.destinatarios, cuenta_qr: cuentaQr }),
  });
  return { ok: true, mensaje: "Formas de pago guardadas." };
}

export async function guardarEntregaNegocio(tenantId: string, delivery: boolean, usuario: string): Promise<ResultadoGuardado> {
  await guardar(tenantId, usuario, "entrega", { config: (c) => ({ ...c, entrega: { ...(c.entrega ?? {}), delivery } }) });
  return { ok: true, mensaje: delivery ? "Guardado: recojo en tienda y delivery." : "Guardado: solo recojo en tienda." };
}
