import { Suspense } from "react";
import { MarcoPanel, sesionConPermiso } from "@/views/panel/ui";
import Chat from "@/views/panel/asistente-chat";

export const metadata = { title: "Consultar datos · ARM" };

export default function Asistente() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const s = await sesionConPermiso("ver_panel");
  return (
    <MarcoPanel
      activa="asistente"
      sesion={s}
      titulo="Consultar datos del negocio"
      subtitulo="Pregunte por sus ventas, productos más vendidos, stock por reponer o cobros pendientes. Solo lectura: nunca modifica registros."
    >
      <div className="max-w-3xl">
        <Chat />
      </div>
    </MarcoPanel>
  );
}
