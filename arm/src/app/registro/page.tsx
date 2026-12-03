import Link from "next/link";
import { Suspense } from "react";
import Formulario from "../../views/registro/formulario";

export const metadata = { title: "Registrar negocio · ARM + Nova" };

async function Contenido({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const plan = (await searchParams).plan;
  return <Formulario planInicial={["prueba", "basico", "pro"].includes(plan ?? "") ? plan! : "prueba"} />;
}

export default function Registro(props: { searchParams: Promise<{ plan?: string }> }) {
  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--arm-bg)] px-4 py-12 text-[#111917]">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <Link href="/" className="inline-flex items-center gap-2">
            <span className="rounded-md bg-[#0b5d4b] px-2.5 py-1 font-mono text-xs font-semibold tracking-tight text-white">
              ARM
            </span>
            <span className="text-lg font-semibold tracking-tight text-[#111917]">+ Agente Nova</span>
          </Link>
          <p className="mt-2 text-sm text-[var(--arm-muted)]">
            Cree el espacio de su negocio en un minuto y configure su catálogo real.
          </p>
        </div>

        <main className="rounded-2xl border border-[var(--arm-border)] bg-white p-6 shadow-xs">
          <h1 className="mb-1 text-lg font-semibold text-[#111917]">Crear cuenta de dueño</h1>
          <p className="mb-4 text-xs text-[var(--arm-muted)]">
            Usted mantiene el control total de precios, inventario y aprobación de pagos.
          </p>
          <Suspense fallback={<p className="text-sm text-[var(--arm-muted)]">Cargando formulario…</p>}>
            <Contenido searchParams={props.searchParams} />
          </Suspense>
        </main>

        <p className="mt-5 text-center text-sm text-[var(--arm-muted)]">
          ¿Ya registró su negocio?{" "}
          <Link href="/panel/login" className="font-medium text-[#0b5d4b] underline">
            Iniciar sesión
          </Link>
        </p>
      </div>
    </div>
  );
}
