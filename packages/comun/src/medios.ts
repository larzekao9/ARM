/** Decodificación de archivos que llegan como data URL (funciones puras; las usan Nova, en sus canales, y el ARM). */

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/;
const DATA_URL_AUDIO = /^data:(audio\/(?:ogg|mpeg|mp3|mp4|x-m4a|m4a|wav|x-wav|webm))(?:;[a-z0-9=.+-]+)*;base64,([A-Za-z0-9+/=\s]+)$/i;

const DATA_URL_PDF = /^data:application\/pdf(?:;[a-z0-9=.+-]+)*;base64,([A-Za-z0-9+/=\s]+)$/i;

/** Decodifica un PDF enviado como data URL. Devuelve null si no empieza como un PDF real (%PDF). */
export function decodificarDocumento(url: string): Buffer | null {
  const m = DATA_URL_PDF.exec(url);
  if (!m) return null;
  const bytes = Buffer.from(m[1].replace(/\s/g, ""), "base64");
  return bytes.subarray(0, 5).toString("latin1") === "%PDF-" ? bytes : null;
}

/** Decodifica una imagen enviada como data URL. Devuelve null si no es una imagen válida. */
export function decodificarImagen(url: string): Buffer | null {
  const m = DATA_URL.exec(url);
  return m ? Buffer.from(m[2].replace(/\s/g, ""), "base64") : null;
}

/** Decodifica un audio enviado como data URL. Devuelve null si no es un audio con un tipo permitido. */
export function decodificarAudio(url: string): Buffer | null {
  const m = DATA_URL_AUDIO.exec(url);
  return m ? Buffer.from(m[2].replace(/\s/g, ""), "base64") : null;
}
