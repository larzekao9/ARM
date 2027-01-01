import { Suspense } from "react";
import { redirect } from "next/navigation";
import { adminActual, ingresoSencillo } from "@/controllers/admin/sesion";
import { CLAVE_ADMIN_MIN, CLAVE_ADMIN_MIN_LOCAL } from "@/models/plataforma";
import { FormPrimerAccesoAdmin } from "@/views/admin/acceso";

export const metadata = { title: "Cambiar clave · Administración" };

export default function PrimerAccesoAdmin() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const s = await adminActual();
  if (!s) redirect("/admin/login");
  if (!s.debeCambiarClave && s.etapa !== "clave") redirect("/admin/segundo-paso");
  const sencillo = await ingresoSencillo();
  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--arm-bg)] px-4 py-12 text-[var(--arm-ink)]">
      <main className="mx-auto w-full max-w-sm rounded-2xl border border-[var(--arm-border)] bg-white p-6 shadow-xs">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--arm-muted)]">{sencillo ? "Administración" : "Paso 1 de 2"}</p>
        <h1 className="mt-1 text-xl font-semibold">Elija su clave nueva</h1>
        <p className="mt-1 text-sm text-[var(--arm-muted)]">Debe cambiar la clave temporal antes de entrar.</p>
        <FormPrimerAccesoAdmin minimo={sencillo ? CLAVE_ADMIN_MIN_LOCAL : CLAVE_ADMIN_MIN} />
      </main>
    </div>
  );
}
