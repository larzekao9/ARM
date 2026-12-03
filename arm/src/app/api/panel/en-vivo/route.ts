import { Client } from "pg";
import { sesionActual } from "@/controllers/sesion";

/**
 * Canal en vivo del panel (Server-Sent Events). Postgres avisa (trigger `cambios_en_vivo`, `pg_notify('arm_cambios', tenant_id)`)
 * en cada cambio; aquí se reenvía SOLO el aviso del negocio de la sesión. No lleva datos: el navegador vuelve a pedir la página.
 */
export async function GET(req: Request) {
  const sesion = await sesionActual();
  if (!sesion) return new Response("No autorizado", { status: 401 });
  const tenantId = sesion.tenantId;
  const enc = new TextEncoder();
  // Conexión propia (fuera del pool) para escuchar los avisos; misma cadena que el resto del ARM.
  const cliente = new Client({ connectionString: process.env.DATABASE_URL?.trim() || "postgresql://localhost:5432/nova" });
  let cerrado = false;
  let latido: ReturnType<typeof setInterval> | undefined;

  const cerrar = async () => {
    if (cerrado) return;
    cerrado = true;
    if (latido) clearInterval(latido);
    await cliente.end().catch(() => {});
  };

  const stream = new ReadableStream({
    async start(controller) {
      const enviar = (texto: string) => {
        if (cerrado) return;
        try {
          controller.enqueue(enc.encode(texto));
        } catch {
          void cerrar();
        }
      };
      try {
        await cliente.connect();
        cliente.on("notification", (m) => {
          if (m.channel === "arm_cambios" && m.payload === tenantId) enviar("event: cambio\ndata: 1\n\n");
        });
        cliente.on("error", () => void cerrar());
        await cliente.query("LISTEN arm_cambios");
      } catch {
        await cerrar();
        controller.close();
        return;
      }
      enviar("retry: 2000\n\nevent: listo\ndata: 1\n\n");
      latido = setInterval(() => enviar(": latido\n\n"), 25_000);
      req.signal.addEventListener("abort", () => {
        void cerrar();
        try { controller.close(); } catch {}
      });
    },
    cancel() {
      void cerrar();
    },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
