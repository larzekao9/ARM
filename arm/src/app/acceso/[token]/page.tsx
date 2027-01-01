import { Suspense } from "react";
import { leerEnlaceActivo } from "@/models/plataforma";
import { FormEnlaceUnUso } from "@/views/acceso/form-enlace";

export const metadata = {
  title: "Acceso a su cuenta · ARM",
  robots: { index: false, follow: false },
};

export default function PaginaAcceso({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Verificando enlace…</p>}>
      <Contenido params={params} />
    </Suspense>
  );
}

async function Contenido({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const enlace = await leerEnlaceActivo(token);
  const soporte = (process.env.SOPORTE_WHATSAPP ?? "").replace(/\D/g, "");

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--arm-bg)] px-4 py-12 text-[var(--arm-ink)]">
      <main className="mx-auto w-full max-w-sm rounded-2xl border border-[var(--arm-border)] bg-white p-6 shadow-xs">
        {!enlace ? (
          <div className="space-y-3">
            <h1 className="text-lg font-semibold">Este enlace ya no sirve</h1>
            <p className="text-sm text-[var(--arm-muted)]">
              Este enlace ya no sirve. Pida uno nuevo.
            </p>
            {soporte && (
              <a
                href={`https://wa.me/${soporte}?text=${encodeURIComponent("Hola, necesito un enlace nuevo para entrar a mi cuenta.")}`}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--arm-brand)] px-4 text-sm font-semibold text-white"
              >
                Escribir a soporte por WhatsApp
              </a>
            )}
          </div>
        ) : (
          <div>
            <p className="text-xs font-medium text-[var(--arm-muted)]">{enlace.negocioNombre}</p>
            <h1 className="mt-1 text-xl font-semibold">
              {enlace.tipo === "invitacion" ? "Active su cuenta" : "Elija una clave nueva"}
            </h1>
            <p className="mt-1 text-sm text-[var(--arm-muted)]">Cuenta: {enlace.email}</p>
            <FormEnlaceUnUso token={token} />
          </div>
        )}
      </main>
    </div>
  );
}
