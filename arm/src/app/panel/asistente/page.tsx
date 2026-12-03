import { Suspense } from "react";
import { MarcoPanel, sesionConPermiso } from "../../../views/panel/ui";
import Chat from "../../../views/panel/asistente-chat";

export const metadata = { title: "Consultar datos · ARM" };

export default function Asistente() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando asistente…</p>}>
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
      subtitulo="Pregunte en lenguaje cotidiano por sus ventas, productos estrella, reposición o cobros pendientes. Las cifras las calcula el ARM en SQL; este asistente es de solo lectura y nunca altera registros."
    >
      <div className="max-w-3xl">
        <Chat />
      </div>
    </MarcoPanel>
  );
}
