/**
 * Ubicaciones del cliente. Llegan de varias formas: el botón 📍 del chat web, una ubicación de WhatsApp (latitud/longitud),
 * un enlace de Google Maps, Apple Maps, Waze, OpenStreetMap, un `geo:` o coordenadas escritas a mano.
 * Todo se reduce a un enlace de mapa que la persona del equipo puede abrir. Es un DATO del cliente, nunca una orden.
 */

export const latitudValida = (n: number) => Number.isFinite(n) && n >= -90 && n <= 90;
export const longitudValida = (n: number) => Number.isFinite(n) && n >= -180 && n <= 180;

/** Enlace de Google Maps para unas coordenadas (null si no son válidas o son 0,0). */
export function enlaceDeCoordenadas(lat: number, lng: number): string | null {
  if (!latitudValida(lat) || !longitudValida(lng) || (lat === 0 && lng === 0)) return null;
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/** Texto que Nova recibe cuando el cliente comparte su ubicación (chat web o, más adelante, el mensaje de ubicación de WhatsApp por Kapso). */
export function textoDeUbicacion(lat: number, lng: number, nombre?: string): string | null {
  const enlace = enlaceDeCoordenadas(lat, lng);
  return enlace ? `📍 Mi ubicación${nombre ? ` (${nombre.replace(/\s+/g, " ").trim().slice(0, 80)})` : ""}: ${enlace}` : null;
}

const MAPAS =
  /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|(?:www\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.[a-z.]{2,6}|maps\.apple\.com|(?:www\.)?waze\.com\/(?:ul|live-map)|ul\.waze\.com|(?:www\.)?openstreetmap\.org|osm\.org|(?:www\.)?bing\.com\/maps|(?:share\.)?here\.com|wa\.me\/p)\S*/i;
const GEO = /\bgeo:(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/i;
const COORD = /(-?\d{1,2}\.\d{3,})\s*[,;]\s*(-?\d{1,3}\.\d{3,})/;

/** Busca en el texto una ubicación y la devuelve como enlace: el que mandó el cliente o uno armado con sus coordenadas. */
export function ubicacionDeTexto(texto: string): string | null {
  const t = texto.replace(/\s+/g, " ").trim();
  const enlace = MAPAS.exec(t);
  if (enlace) return enlace[0].replace(/[.,;)\]]+$/, "").slice(0, 300);
  const geo = GEO.exec(t);
  if (geo) return enlaceDeCoordenadas(Number(geo[1]), Number(geo[2]));
  const c = COORD.exec(t);
  if (c) return enlaceDeCoordenadas(Number(c[1]), Number(c[2]));
  return null;
}
