import { Suspense } from "react";
import { redirect } from "next/navigation";
import { adminActual, ingresoSencillo, secretoAdmin } from "@/controllers/admin/sesion";
import { descifrar, enlaceTotp } from "@/services/totp";
import { FormSegundoPasoAdmin } from "@/views/admin/acceso";

export const metadata = { title: "Segundo paso · Administración" };

export default function SegundoPasoAdmin() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const s = await adminActual();
  if (!s) redirect("/admin/login");
  if (s.debeCambiarClave) redirect("/admin/primer-acceso");
  // Sin redirigir: al activar el código, esta página se vuelve a dibujar y aquí se ven los de respaldo.
  const adentro = s.totpConfirmado && s.etapa === "ok";

  if (!adentro && (await ingresoSencillo())) redirect("/admin");

  let claveFormateada: string | undefined;
  let enlaceOtp: string | undefined;
  if (!s.totpConfirmado && s.totpCifrado) {
    const secreto = descifrar(s.totpCifrado, secretoAdmin());
    claveFormateada = secreto.replace(/(.{4})/g, "$1 ").trim();
    enlaceOtp = enlaceTotp(s.email, secreto);
  }

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--arm-bg)] px-4 py-12 text-[var(--arm-ink)]">
      <main className="mx-auto w-full max-w-sm rounded-2xl border border-[var(--arm-border)] bg-white p-6 shadow-xs">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--arm-muted)]">Segundo paso</p>
        <h1 className="mt-1 text-xl font-semibold">
          {adentro ? "Segundo paso activado" : s.totpConfirmado ? "Ingrese su código" : "Configure su aplicación de códigos"}
        </h1>
        <FormSegundoPasoAdmin
          adentro={adentro}
          configurando={!s.totpConfirmado}
          claveFormateada={claveFormateada}
          enlaceOtp={enlaceOtp}
        />
      </main>
    </div>
  );
}
