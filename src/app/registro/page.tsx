import Link from "next/link";
import { Suspense } from "react";
import Formulario from "./formulario";

export const metadata = { title: "Crear mi agente · Nova" };

async function Contenido({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const plan = (await searchParams).plan;
  return <Formulario planInicial={["prueba", "basico", "pro"].includes(plan ?? "") ? plan! : "prueba"} />;
}

export default function Registro(props: { searchParams: Promise<{ plan?: string }> }) {
  return (
    <div className="min-h-screen bg-neutral-100 px-4 py-12">
      <main className="mx-auto max-w-md rounded-xl bg-white p-6 text-neutral-900 shadow">
        <h1 className="mb-1 text-xl font-semibold">Cree su agente</h1>
        <p className="mb-4 text-sm text-neutral-500">Le toma un minuto. Después nos cuenta de su negocio.</p>
        <Suspense fallback={<p className="text-sm text-neutral-500">Cargando…</p>}>
          <Contenido searchParams={props.searchParams} />
        </Suspense>
        <p className="mt-4 text-center text-sm text-neutral-500">
          ¿Ya tiene cuenta? <Link href="/panel/login" className="text-[#075e54] underline">Entrar</Link>
        </p>
      </main>
    </div>
  );
}
