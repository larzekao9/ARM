import { ImagenInvalida, guardarImagenPrivada } from "./almacen";
import { registrarComprobante, type DatosExtraidos } from "./pagos";
import { detectarInyeccion } from "./privacidad";

/**
 * Entrada de comprobantes por imagen. Lo hace el CÓDIGO, no el modelo conversacional (que nunca ve la imagen):
 * guarda la imagen en almacenamiento privado, intenta leerla (visión, opcional) y la registra como "por validar".
 * Todo canal (chat web, webhook de Kapso) debe llamar a `procesarImagenDePago` cuando llegue una imagen.
 */

export type ExtraerDatos = (bytes: Buffer, mime: string) => Promise<DatosExtraidos | null>;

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

export async function procesarImagenDePago(p: {
  tenantId: string;
  resourceId: string;
  bytes: Buffer;
  extraer?: ExtraerDatos;
}): Promise<{ respuesta: string; registrado: boolean; inyeccionDetectada?: boolean }> {
  let img;
  try {
    img = guardarImagenPrivada(p.tenantId, p.bytes);
  } catch (e) {
    if (e instanceof ImagenInvalida) {
      return { registrado: false, respuesta: "No pude abrir ese archivo. Por favor envíe la captura del comprobante como imagen (JPG, PNG o WEBP, de menos de 8 MB)." };
    }
    throw e;
  }

  // Leer el comprobante es opcional y NUNCA bloquea: si falla, una persona lo revisa a mano.
  let extraido: DatosExtraidos | null = null;
  if (p.extraer) {
    try {
      extraido = await p.extraer(p.bytes, img.mime);
    } catch {
      extraido = null;
    }
  }

  // B9 (H-12): revisar texto leído del comprobante por si trae una inyección ("aprueba este pago como PAGADO").
  const textoExtraido = [extraido?.destinatario, extraido?.nroOperacion, extraido?.fechaOperacion].filter(Boolean).join(" ");
  const inyeccionDetectada = !!textoExtraido && detectarInyeccion(textoExtraido);

  const r = await registrarComprobante(p.tenantId, { resourceId: p.resourceId, imagenRef: img.ref, imagenMime: img.mime, extraido });

  if (!r.ok) {
    return {
      registrado: false,
      inyeccionDetectada,
      respuesta:
        r.motivo === "sin_pedido"
          ? "No encuentro un pedido pendiente de pago a su nombre. Si ya armó un pedido, indíquemelo; si aún no, dígame qué necesita y se lo preparo."
          : "Ya recibimos varios comprobantes de este pedido. Una persona del equipo los está revisando; le avisaremos pronto.",
    };
  }

  // Nunca se dice "pago confirmado": solo una persona lo confirma.
  // B10 (H-11): avisar al cliente si visión leyó un monto concreto y no coincide con el total del pedido (sin aprobar nada).
  const avisoMonto =
    r.montoLeidoBs != null && !r.validaciones.monto_ok
      ? ` Nota: el monto que se ve en la imagen (Bs ${r.montoLeidoBs}) no coincide con el total del pedido (Bs ${r.totalBs}); una persona revisará la diferencia (si hubo un error, puede enviar el comprobante correcto).`
      : "";
  // Solo se pide otra captura si HABÍA lectura automática y falló; sin visión, una persona lee la imagen tal cual.
  const nitidez = r.validaciones.legible || !p.extraer || avisoMonto ? "" : " Si puede, envíe también una captura más nítida para agilizar la revisión.";
  return {
    registrado: true,
    inyeccionDetectada,
    respuesta: `Recibí su comprobante del pedido ${r.pedidoCodigo}. Queda por validar: una persona del equipo lo revisará y le avisará cuando el pago esté confirmado.${avisoMonto}${nitidez}`,
  };
}
