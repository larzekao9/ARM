import { PAISES, esMoneda, monedaDe, paisDe } from "@nova/comun/moneda";
import { datosDePais } from "./cuentas";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { plantillaDe } from "@nova/comun/rubros";
import { guardarImagenPrivada, ImagenInvalida, leerImagenPrivada } from "./almacen";
import { urlPublicaTienda } from "./catalogo";
import { armarPagos, armarUbicacion, horarioATexto, limpiarTexto, validarHorario, type Horario } from "./configuracion";
import { emitirEvento } from "./eventos-salida";
import { existenTablasPlataforma, marcarCambio } from "./plataforma";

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
    return { mime: qr.imagenMime ?? "image/png", base64: (await leerImagenPrivada(qr.imagenRef!)).toString("base64") };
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

export async function leerSlugTiendaActiva(tenantId: string): Promise<string | null> {
  const [fila] = await db
    .select({ tiendaActiva: schema.negocios.tiendaActiva, tiendaSlug: schema.negocios.tiendaSlug })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, tenantId));
  return fila?.tiendaActiva && fila.tiendaSlug ? fila.tiendaSlug : null;
}

export async function cargarInformacionNegocio(tenantId: string) {
  const [fila] = await db
    .select({
      nombre: schema.negocios.nombre,
      recojoDireccion: schema.negocios.recojoDireccion,
      recojoHorario: schema.negocios.recojoHorario,
      tiendaSlug: schema.negocios.tiendaSlug,
      tiendaActiva: schema.negocios.tiendaActiva,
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
    enlaceTienda: fila.tiendaActiva && fila.tiendaSlug ? urlPublicaTienda(fila.tiendaSlug) : null,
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
    paisCodigo: paisDe(config.negocio?.pais_codigo).codigo,
    moneda: monedaDe(fila.moneda).codigo,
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
    tienda: {
      activa: fila.tiendaActiva,
      slug: fila.tiendaSlug ?? "",
      whatsapp: String(config.tienda?.whatsapp ?? ""),
      url: fila.tiendaSlug ? urlPublicaTienda(fila.tiendaSlug) : null,
    },
  };
}

/** Mezcla cambios en `config` con la fila bloqueada y deja constancia en la auditoría. */
async function guardar(
  tenantId: string,
  usuario: string,
  seccion: string,
  cambios: { config?: (c: Config) => Config; columnas?: Columnas; sincronizarAgente?: boolean },
) {
  if (!usuario.trim()) throw new Error("Configurar el negocio requiere una persona identificada");
  const marcar = cambios.sincronizarAgente ? await existenTablasPlataforma() : false;
  await db.transaction(async (tx) => {
    const [n] = await tx.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).for("update");
    if (!n) throw new Error(`No existe el negocio "${tenantId}".`);
    const config = (n.config ?? {}) as Config;
    await tx
      .update(schema.negocios)
      .set({ ...(cambios.columnas ?? {}), config: cambios.config ? cambios.config(config) : config })
      .where(eq(schema.negocios.tenantId, tenantId));
    await tx.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: `config_${seccion}`, entidad: "negocio", entidadId: tenantId });
    if (marcar) await marcarCambio(tx, tenantId);
  });
}

export async function guardarDatosNegocio(tenantId: string, d: { nombre: unknown; rubro: unknown }, usuario: string): Promise<ResultadoGuardado> {
  const nombre = limpiarTexto(d.nombre, 80);
  const rubro = limpiarTexto(d.rubro, 60);
  if (nombre.length < 2 || rubro.length < 2) return { ok: false, error: "Indique el nombre y a qué se dedica el negocio." };
  await guardar(tenantId, usuario, "negocio", {
    columnas: { nombre },
    sincronizarAgente: true,
    config: (c) => ({
      ...c,
      negocio: { ciudad: "", ...(c.negocio ?? {}), nombre, rubro },
      destinatarios_validos: Array.from(new Set([...((c.destinatarios_validos as string[]) ?? []), nombre])).slice(0, 6),
    }),
  });
  return { ok: true, mensaje: "Datos del negocio guardados." };
}

/** País y moneda. El país fija la hora local y el código de teléfono; la moneda puede ser otra. */
export async function guardarPaisNegocio(tenantId: string, d: { pais: unknown; moneda: unknown }, usuario: string): Promise<ResultadoGuardado> {
  const pais = PAISES.find((p) => p.codigo === d.pais);
  const moneda = String(d.moneda ?? "");
  if (!pais) return { ok: false, error: "Elija el país del negocio." };
  if (!esMoneda(moneda)) return { ok: false, error: "Elija la moneda en la que vende." };
  await guardar(tenantId, usuario, "negocio", {
    columnas: { moneda },
    sincronizarAgente: true,
    config: (c) => ({ ...c, negocio: { ...(c.negocio ?? {}), ...datosDePais(pais.codigo, moneda) } }),
  });
  return { ok: true, mensaje: `Listo: vende en ${monedaDe(moneda).nombre.toLowerCase()}, con la hora de ${pais.nombre}.` };
}

export async function guardarHorarioNegocio(tenantId: string, horario: Horario, usuario: string): Promise<ResultadoGuardado> {
  const error = validarHorario(horario);
  if (error) return { ok: false, error };
  const texto = horarioATexto(horario);
  if (!texto) return { ok: false, error: "Indique al menos un día con horario de atención." };
  await guardar(tenantId, usuario, "horario", {
    columnas: { horario, recojoHorario: texto },
    sincronizarAgente: true,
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
        const g = await guardarImagenPrivada(tenantId, d.imagenQr);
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

// ---------- Tienda web pública (escritor único de tienda_slug, tienda_activa y tienda_slugs) ----------

const REGEX_SLUG_TIENDA = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const SLUGS_RESERVADOS = new Set(["panel", "api", "registro", "tienda", "admin", "login", "static", "_next", "favicon", "www"]);

/** Normaliza el texto del dueño a un slug válido de tienda (`Ferretería Don José` → `ferreteria-don-jose`). */
export function normalizarSlugTienda(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export async function guardarTiendaNegocio(
  tenantId: string,
  d: { activa: boolean; slug: unknown; whatsapp: unknown },
  usuario: string,
): Promise<ResultadoGuardado> {
  if (!usuario.trim()) throw new Error("Configurar el negocio requiere una persona identificada");

  // 1. Slug
  const slug = normalizarSlugTienda(d.slug);
  if (slug && !REGEX_SLUG_TIENDA.test(slug)) {
    return { ok: false, error: "El nombre del enlace debe tener entre 3 y 40 caracteres (letras, números y guiones)." };
  }
  if (!slug && d.activa) {
    return { ok: false, error: "Indique un nombre de enlace para encender la tienda." };
  }

  // 2. Palabras reservadas
  if (slug && SLUGS_RESERVADOS.has(slug)) {
    return { ok: false, error: "Ese nombre está reservado. Elija otro." };
  }

  // 4. WhatsApp (solo dígitos, 8–15 dígitos; obligatorio para encender)
  const whatsapp = String(d.whatsapp ?? "").replace(/\D/g, "");
  if (whatsapp && (whatsapp.length < 8 || whatsapp.length > 15)) {
    return { ok: false, error: "El WhatsApp debe tener entre 8 y 15 dígitos (con código de país, ej. 59171234567)." };
  }
  if (!whatsapp && d.activa) {
    return { ok: false, error: "Indique el número de WhatsApp de la tienda para encenderla." };
  }

  // 3 y guardado en transacción (los slugs antiguos se conservan en tienda_slugs para redirigir)
  return db.transaction(async (tx) => {
    const [n] = await tx
      .select({
        config: schema.negocios.config,
        tiendaActiva: schema.negocios.tiendaActiva,
        tiendaSlug: schema.negocios.tiendaSlug,
      })
      .from(schema.negocios)
      .where(eq(schema.negocios.tenantId, tenantId))
      .for("update");
    if (!n) throw new Error(`No existe el negocio "${tenantId}".`);

    if (slug) {
      const [existente] = await tx
        .select({ tenantId: schema.tiendaSlugs.tenantId })
        .from(schema.tiendaSlugs)
        .where(eq(schema.tiendaSlugs.slug, slug));
      if (existente && existente.tenantId !== tenantId) {
        return { ok: false, error: "Ese nombre ya está en uso." };
      }
    }

    const config = (n.config ?? {}) as Config;
    const nuevaConfig: Config = { ...config, tienda: { ...(config.tienda ?? {}), whatsapp } };
    const nuevoSlug = slug || null;
    const cambioActiva = n.tiendaActiva !== d.activa;
    const cambioSlug = (n.tiendaSlug ?? null) !== nuevoSlug;

    await tx
      .update(schema.negocios)
      .set({
        tiendaSlug: nuevoSlug,
        tiendaActiva: d.activa,
        config: nuevaConfig,
      })
      .where(eq(schema.negocios.tenantId, tenantId));

    if (slug) {
      await tx.insert(schema.tiendaSlugs).values({ slug, tenantId }).onConflictDoNothing();
    }

    if (cambioActiva || cambioSlug) {
      await emitirEvento(tx, tenantId, {
        tipo: "tienda_actualizada",
        datos: { cambioActiva, cambioSlug, activa: d.activa },
      });
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "config_tienda",
      entidad: "negocio",
      entidadId: tenantId,
      detalle: { activa: d.activa, slug: nuevoSlug },
    });

    return {
      ok: true,
      mensaje: d.activa ? "Tienda web encendida y guardada." : "Configuración de tienda web guardada.",
    };
  });
}
