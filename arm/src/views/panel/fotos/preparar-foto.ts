"use client";

const MAX_ENTRADA_BYTES = 40 * 1024 * 1024;
const LADO_MAX_PX = 1600;
const CALIDAD_JPEG = 0.85;

export type FotoPreparada =
  | { ok: true; archivo: File }
  | { ok: false; error: string };

/**
 * Achica y convierte cualquier foto a JPEG (máx. 1600 px, calidad 0,85, fondo blanco).
 * Convierte incluso fotos pequeñas para eliminar metadatos GPS/EXIF del celular.
 */
export async function prepararFoto(archivo: File): Promise<FotoPreparada> {
  if (archivo.size === 0) {
    return { ok: false, error: "El archivo está vacío." };
  }
  if (archivo.size > MAX_ENTRADA_BYTES) {
    return { ok: false, error: "La foto supera los 40 MB. Elija una foto más pequeña." };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  } catch {
    return {
      ok: false,
      error: "Este celular guardó la foto en un formato que no se puede leer aquí. Ábrala y compártala como JPG.",
    };
  }

  try {
    const anchoOrig = bitmap.width;
    const altoOrig = bitmap.height;
    if (anchoOrig <= 0 || altoOrig <= 0) {
      return { ok: false, error: "No se pudo leer el tamaño de la imagen." };
    }

    const mayor = Math.max(anchoOrig, altoOrig);
    const escala = mayor > LADO_MAX_PX ? LADO_MAX_PX / mayor : 1;
    const ancho = Math.max(1, Math.round(anchoOrig * escala));
    const alto = Math.max(1, Math.round(altoOrig * escala));

    const canvas = document.createElement("canvas");
    canvas.width = ancho;
    canvas.height = alto;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { ok: false, error: "No se pudo preparar la imagen en este navegador." };
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, ancho, alto);
    ctx.drawImage(bitmap, 0, 0, ancho, alto);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/jpeg", CALIDAD_JPEG);
    });
    if (!blob) {
      return { ok: false, error: "No se pudo convertir la foto a JPG." };
    }

    const nombreBase = archivo.name.replace(/\.[^.]+$/, "") || "foto";
    const listo = new File([blob], `${nombreBase}.jpg`, { type: "image/jpeg" });
    return { ok: true, archivo: listo };
  } finally {
    bitmap.close();
  }
}
