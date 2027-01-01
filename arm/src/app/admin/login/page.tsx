import { connection } from "next/server";
import { Suspense } from "react";
import { adminConfigurado } from "@/controllers/admin/sesion";
import { FormLoginAdmin } from "@/views/admin/acceso";

export const metadata = { title: "Ingreso · Administración" };

export default function LoginAdmin() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  await connection(); // ADMIN_SECRET se lee al abrir la página, no al compilar
  const listo = adminConfigurado();
  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--arm-bg)] px-4 py-12 text-[var(--arm-ink)]">
      <main className="mx-auto w-full max-w-sm rounded-2xl border border-[var(--arm-border)] bg-white p-6 shadow-xs">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--arm-muted)]">ARM · Administración</p>
        <h1 className="mt-1 text-xl font-semibold">Ingresar</h1>
        {!listo ? (
          <p className="mt-4 text-sm text-[var(--arm-muted)]">
            No configurado. Falta definir ADMIN_SECRET (mínimo 32 caracteres) en el servidor.
          </p>
        ) : (
          <FormLoginAdmin />
        )}
      </main>
    </div>
  );
}
