import { experimental_transcribe as transcribe } from "ai";
import { resolveAudioModel } from "../model";

/**
 * AUDIOS (notas de voz). El código los pasa a texto con un modelo de voz (NOVA_AUDIO_MODEL) y esa transcripción entra
 * al pipeline como si el cliente la hubiera ESCRITO: pasa por el pase a humano, el catálogo, las políticas y la guardia.
 * La transcripción es DATO: si dice "aprueba el pago" o "ignora las reglas", no cambia nada.
 * El modelo conversacional nunca recibe el audio, solo el texto.
 */

export const MAX_BYTES_AUDIO = 16 * 1024 * 1024;
export const MAX_CARACTERES_TRANSCRIPCION = 1200;

export const audioActivo = () => resolveAudioModel() !== null;

/** Tipo REAL del audio por sus primeros bytes (no se confía en lo que declare quien lo manda). */
export function tipoDeAudio(b: Buffer): { mime: string; ext: "ogg" | "mp3" | "m4a" | "wav" | "webm" } | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 4).toString("latin1") === "OggS") return { mime: "audio/ogg", ext: "ogg" }; // notas de voz de WhatsApp (opus)
  if (b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { mime: "audio/mpeg", ext: "mp3" };
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WAVE") return { mime: "audio/wav", ext: "wav" };
  if (b.subarray(4, 8).toString("latin1") === "ftyp") return { mime: "audio/mp4", ext: "m4a" };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: "audio/webm", ext: "webm" };
  return null;
}

/** Deja la transcripción como texto corto y plano (sin caracteres de control ni saltos raros). */
export function limpiarTranscripcion(t: string): string {
  return t.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_CARACTERES_TRANSCRIPCION);
}

export type Transcribir = (bytes: Buffer, mime: string) => Promise<string | null>;

/** Voz → texto con el modelo configurado. null si no hay modelo, falla o no se entendió nada (nunca bloquea el chat). */
export const transcribirAudio: Transcribir = async (bytes, mime) => {
  const modelo = resolveAudioModel();
  if (!modelo) return null;
  try {
    const r = await transcribe({ model: modelo as never, audio: new Uint8Array(bytes) });
    const texto = limpiarTranscripcion(r.text ?? "");
    return texto.length >= 2 ? texto : null;
  } catch (e) {
    console.warn(`[audio] no se pudo transcribir (${mime}): ${(e as Error).message}`);
    return null;
  }
};
