/**
 * Validación y conversión de lo que el dueño configura (horario, ubicación y pagos).
 * Funciones PURAS, sin base de datos: así se prueban solas. Todo texto del dueño se limpia y se acota, porque
 * se usa como DATO del negocio (nunca como reglas).
 */

export const DIAS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"] as const;
export type Dia = (typeof DIAS)[number];
export const NOMBRE_DIA: Record<Dia, string> = {
  lunes: "Lunes", martes: "Martes", miercoles: "Miércoles", jueves: "Jueves", viernes: "Viernes", sabado: "Sábado", domingo: "Domingo",
};

export type Intervalo = { desde: string; hasta: string };
export type Horario = Record<Dia, Intervalo[]>;

/** Quita caracteres de control y espacios raros, y acota el largo. */
export function limpiarTexto(s: unknown, max = 200): string {
  return String(s ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function horarioVacio(): Horario {
  return Object.fromEntries(DIAS.map((d) => [d, []])) as unknown as Horario;
}

/** Valida una semana: horas HH:MM, desde < hasta, máximo 2 turnos por día y sin solaparse. */
export function validarHorario(h: Horario): string | null {
  for (const d of DIAS) {
    const turnos = h[d] ?? [];
    if (turnos.length > 2) return `${NOMBRE_DIA[d]}: máximo 2 turnos.`;
    for (const t of turnos) {
      if (!HORA.test(t.desde) || !HORA.test(t.hasta)) return `${NOMBRE_DIA[d]}: use horas como 08:00.`;
      if (t.desde >= t.hasta) return `${NOMBRE_DIA[d]}: la hora de cierre debe ser después de la apertura.`;
    }
    if (turnos.length === 2 && turnos[0].hasta > turnos[1].desde) return `${NOMBRE_DIA[d]}: los turnos se solapan.`;
  }
  return null;
}

const hhmm = (s: string) => s.replace(/^0/, "");

/** "Lunes a viernes 8:00–18:30; sábado 8:00–13:00; domingo cerrado": el texto del horario. */
export function horarioATexto(h: Horario): string {
  const clave = (d: Dia) => (h[d]?.length ? h[d].map((t) => `${hhmm(t.desde)} a ${hhmm(t.hasta)}`).join(" y ") : "cerrado");
  const grupos: Array<{ dias: Dia[]; v: string }> = [];
  for (const d of DIAS) {
    const v = clave(d);
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.v === v) ultimo.dias.push(d);
    else grupos.push({ dias: [d], v });
  }
  if (grupos.every((g) => g.v === "cerrado")) return "";
  return grupos
    .map((g) => {
      const n = (d: Dia) => NOMBRE_DIA[d];
      const etiqueta = g.dias.length === 1 ? n(g.dias[0]) : g.dias.length === 2 ? `${n(g.dias[0])} y ${n(g.dias[1])}` : `${n(g.dias[0])} a ${n(g.dias[g.dias.length - 1])}`;
      return `${etiqueta} ${g.v}`;
    })
    .join("; ");
}

// ---------- ubicación ----------

export type Ubicacion = { direccion: string; link: string; lat: number | null; lng: number | null };

const HOSTS_MAPAS = ["google.com", "www.google.com", "maps.google.com", "maps.app.goo.gl", "goo.gl", "waze.com", "www.waze.com", "ul.waze.com"];

/** Solo enlaces https de mapas conocidos: nada de javascript:, ni sitios cualquiera. */
export function enlaceDeMapaValido(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "https:") return null;
    return HOSTS_MAPAS.includes(u.hostname.toLowerCase()) ? u.toString().slice(0, 500) : null;
  } catch {
    return null;
  }
}

const enRango = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** Saca latitud y longitud de un enlace de Google Maps o Waze, si las trae. */
export function coordenadasDeEnlace(url: string): { lat: number; lng: number } | null {
  const patrones = [/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/, /[?&](?:q|ll|query)=(-?\d{1,2}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/, /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/];
  for (const re of patrones) {
    const m = re.exec(decodeURIComponent(url));
    if (m && enRango(Number(m[1]), Number(m[2]))) return { lat: Number(m[1]), lng: Number(m[2]) };
  }
  return null;
}

export function armarUbicacion(e: { direccion?: unknown; link?: unknown; lat?: unknown; lng?: unknown }): { ok: true; ubicacion: Ubicacion } | { ok: false; error: string } {
  const direccion = limpiarTexto(e.direccion, 200);
  const linkCrudo = String(e.link ?? "").trim();
  let link = "";
  if (linkCrudo) {
    const v = enlaceDeMapaValido(linkCrudo);
    if (!v) return { ok: false, error: "El enlace debe ser de Google Maps o Waze (empieza con https://)." };
    link = v;
  }
  let lat: number | null = e.lat === "" || e.lat == null ? null : Number(e.lat);
  let lng: number | null = e.lng === "" || e.lng == null ? null : Number(e.lng);
  if ((lat === null) !== (lng === null)) return { ok: false, error: "Indique latitud y longitud juntas, o ninguna." };
  if (lat !== null && lng !== null && !enRango(lat, lng)) return { ok: false, error: "La latitud o la longitud están fuera de rango." };
  if (lat === null && link) {
    const c = coordenadasDeEnlace(link);
    if (c) ({ lat, lng } = c);
  }
  if (!direccion && !link && lat === null) return { ok: false, error: "Escriba la dirección, pegue un enlace de mapa o use su ubicación." };
  return { ok: true, ubicacion: { direccion, link, lat, lng } };
}

// ---------- pagos ----------

export type MetodoPago = { tipo: string; nombre: string; detalle: string };
// Formas de pago admitidas: QR (se valida con titular y número de cuenta) y efectivo.

/**
 * Formas de pago del formulario: QR (con titular y número de cuenta, que sirven para validar los comprobantes) y/o efectivo.
 * Devuelve los métodos que ve el cliente, los destinatarios válidos de un comprobante y la cuenta del QR.
 */
export function armarPagos(e: { qr?: boolean; titular?: unknown; cuenta?: unknown; efectivo?: boolean }):
  | { ok: true; metodos: MetodoPago[]; destinatarios: string[]; cuentaQr: { titular: string; numero: string } | null }
  | { ok: false; error: string } {
  const metodos: MetodoPago[] = [];
  let cuentaQr: { titular: string; numero: string } | null = null;
  if (e.qr) {
    const titular = limpiarTexto(e.titular, 80);
    const numero = limpiarTexto(e.cuenta, 30);
    if (titular.length < 3) return { ok: false, error: "Para cobrar con QR escriba el nombre del titular de la cuenta." };
    if (!/^[0-9][0-9 .-]{3,29}$/.test(numero)) return { ok: false, error: "Para cobrar con QR escriba el número de cuenta (solo números, 4 dígitos o más)." };
    cuentaQr = { titular, numero };
    metodos.push({ tipo: "qr", nombre: "Pago con QR", detalle: `QR a nombre de ${titular} · Cuenta N.º ${numero}` });
  }
  if (e.efectivo) metodos.push({ tipo: "efectivo", nombre: "Efectivo", detalle: "Pago en efectivo en la tienda" });
  if (metodos.length === 0) return { ok: false, error: "Elija al menos una forma de pago: QR o efectivo." };
  return { ok: true, metodos, destinatarios: cuentaQr ? [cuentaQr.titular] : [], cuentaQr };
}
