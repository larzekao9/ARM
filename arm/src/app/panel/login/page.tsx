import { connection } from "next/server";
import { Suspense } from "react";
import { FormLogin } from "@/views/panel/login";

export const metadata = { title: "Ingresar · ARM" };

export default function Login() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  await connection(); // SOPORTE_WHATSAPP se lee al abrir la página, no al compilar
  return <FormLogin soporte={(process.env.SOPORTE_WHATSAPP ?? "").replace(/\D/g, "")} />;
}
