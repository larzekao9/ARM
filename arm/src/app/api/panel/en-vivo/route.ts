import { cookies } from "next/headers";
import { COOKIE, verificarTokenActivo } from "@/controllers/sesion";
import { suscribirCambiosEnVivo } from "@/services/cambios-en-vivo";

/**
 * Canal en vivo del panel (Server-Sent Events). Comparte una sola conexión `LISTEN arm_cambios` por proceso
 * (`services/cambios-en-vivo.ts`) y reenvía SOLO los avisos del negocio de la sesión.
 */
export async function GET(req: Request) {
  const token = (await cookies()).get(COOKIE)?.value;
  const sesion = await verificarTokenActivo(token);
  if (!sesion) return new Response("No autorizado", { status: 401 });
  const tenantId = sesion.tenantId;
  const enc = new TextEncoder();
  let cerrado = false;
  let latido: ReturnType<typeof setInterval> | undefined;
  let desuscribir: (() => void) | null = null;

  const cerrar = () => {
    if (cerrado) return;
    cerrado = true;
    if (latido) clearInterval(latido);
    if (desuscribir) {
      desuscribir();
      desuscribir = null;
    }
  };

  const stream = new ReadableStream({
    start(controller) {
      const enviar = (texto: string) => {
        if (cerrado) return;
        try {
          controller.enqueue(enc.encode(texto));
        } catch {
          cerrar();
        }
      };

      desuscribir = suscribirCambiosEnVivo(tenantId, () => {
        enviar("event: cambio\ndata: 1\n\n");
      });

      enviar("retry: 2000\n\nevent: listo\ndata: 1\n\n");
      latido = setInterval(() => {
        void verificarTokenActivo(token)
          .then((activa) => {
            if (!activa) {
              cerrar();
              try { controller.close(); } catch {}
              return;
            }
            enviar(": latido\n\n");
          })
          .catch(() => {
            cerrar();
            try { controller.close(); } catch {}
          });
      }, 25_000);
      req.signal.addEventListener("abort", () => {
        cerrar();
        try { controller.close(); } catch {}
      });
    },
    cancel() {
      cerrar();
    },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
