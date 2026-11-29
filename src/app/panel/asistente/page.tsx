import { Suspense } from "react";
import { MenuPanel, sesionConPermiso } from "../ui";
import Chat from "./chat";

export const metadata = { title: "Preguntar · Nova" };

export default function Asistente() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const s = await sesionConPermiso("ver_panel");
  return (
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-3xl space-y-6 p-6 text-neutral-900">
        <header>
          <h1 className="text-xl font-semibold">Pregúntele a sus datos</h1>
          <p className="text-sm text-neutral-500">Los números salen de sus pedidos e inventario, calculados por el sistema. Este asistente solo consulta: no puede cambiar nada.</p>
        </header>
        <MenuPanel activa="asistente" rol={s.rol} />
        <Chat />
      </main>
    </div>
  );
}
