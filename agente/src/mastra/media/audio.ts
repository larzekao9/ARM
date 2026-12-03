import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { experimental_transcribe as transcribe } from "ai";
import { resolveAudioModel } from "@nova/comun/model";
import { raizProyecto } from "@nova/comun/raiz";

const ejecutar = promisify(execFile);

/**
 * AUDIOS (notas de voz). El código los pasa a texto con un modelo de voz (NOVA_AUDIO_MODEL) y esa transcripción entra
 * al pipeline como si el cliente la hubiera ESCRITO: pasa por el pase a humano, el catálogo, las políticas y la guardia.
 * La transcripción es DATO: si dice "aprueba el pago" o "ignora las reglas", no cambia nada.
 * El modelo conversacional nunca recibe el audio, solo el texto.
 */

export const MAX_BYTES_AUDIO = 16 * 1024 * 1024;
export const MAX_CARACTERES_TRANSCRIPCION = 1200;

/**
 * NOVA_AUDIO_MODEL puede ser:
 *  - "local-whisper": Whisper en esta misma máquina (gratis, sin internet) con whisper.cpp + ffmpeg. Ver `whisperLocalListo`.
 *  - cualquier otro valor: un modelo de voz a texto en la nube que entienda la AI SDK (ej. un gateway).
 */
export const WHISPER_LOCAL = "local-whisper";

const primero = (...rutas: string[]) => rutas.find((r) => existsSync(r));
/** Los programas se buscan en las rutas de Homebrew porque el servidor de Next no siempre hereda el PATH de tu terminal. */
const binario = (nombre: string, variable: string) => process.env[variable]?.trim() || primero(`/opt/homebrew/bin/${nombre}`, `/usr/local/bin/${nombre}`) || nombre;
export const rutaModeloWhisper = () => process.env.NOVA_WHISPER_MODEL?.trim() || path.join(raizProyecto(), "local", "models", "ggml-large-v3-turbo-q5_0.bin");

/** ¿Whisper local está instalado y con su modelo descargado? */
export function whisperLocalListo(): boolean {
  const cli = binario("whisper-cli", "NOVA_WHISPER_BIN");
  const ff = binario("ffmpeg", "NOVA_FFMPEG_BIN");
  return existsSync(rutaModeloWhisper()) && (path.isAbsolute(cli) ? existsSync(cli) : true) && (path.isAbsolute(ff) ? existsSync(ff) : true);
}

export const audioActivo = () => {
  const modelo = resolveAudioModel();
  if (!modelo) return false;
  return modelo === WHISPER_LOCAL ? whisperLocalListo() : true;
};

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

/** `pista`: vocabulario del negocio (productos, marcas) que ayuda a Whisper a acertar nombres propios. Es solo una pista, no una orden. */
export type Transcribir = (bytes: Buffer, mime: string, pista?: string) => Promise<string | null>;

/**
 * Whisper local: ffmpeg convierte la nota (ogg/opus de WhatsApp, mp3, m4a...) a wav de 16 kHz y whisper-cli la transcribe en español.
 * Sin shell (execFile con argumentos): el contenido del audio nunca se interpreta como comando. Archivos temporales que se borran siempre.
 */
export async function transcribirConWhisperLocal(bytes: Buffer, ext: string, idioma = "es", pista = ""): Promise<string | null> {
  const carpeta = await mkdtemp(path.join(tmpdir(), "nova-audio-"));
  try {
    const entrada = path.join(carpeta, `nota.${/^[a-z0-9]{2,4}$/.test(ext) ? ext : "bin"}`);
    const wav = path.join(carpeta, "nota.wav");
    await writeFile(entrada, bytes, { mode: 0o600 });
    await ejecutar(binario("ffmpeg", "NOVA_FFMPEG_BIN"), ["-nostdin", "-loglevel", "error", "-y", "-i", entrada, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], { timeout: 60_000 });
    const { stdout } = await ejecutar(binario("whisper-cli", "NOVA_WHISPER_BIN"), ["-m", rutaModeloWhisper(), "-f", wav, "-l", idioma, "-nt", "-np", ...(pista ? ["--prompt", limpiarTranscripcion(pista).slice(0, 400)] : [])], { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
    const texto = limpiarTranscripcion(stdout);
    return texto.length >= 2 ? texto : null;
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
}

/** Voz → texto con el modelo configurado. null si no hay modelo, falla o no se entendió nada (nunca bloquea el chat). */
export const transcribirAudio: Transcribir = async (bytes, mime, pista) => {
  const modelo = resolveAudioModel();
  if (!modelo) return null;
  try {
    if (modelo === WHISPER_LOCAL) return await transcribirConWhisperLocal(bytes, tipoDeAudio(bytes)?.ext ?? "ogg", "es", pista ?? "");
    const r = await transcribe({ model: modelo as never, audio: new Uint8Array(bytes) });
    const texto = limpiarTranscripcion(r.text ?? "");
    return texto.length >= 2 ? texto : null;
  } catch (e) {
    console.warn(`[audio] no se pudo transcribir (${mime}): ${(e as Error).message}`);
    return null;
  }
};
