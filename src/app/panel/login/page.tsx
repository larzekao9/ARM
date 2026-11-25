"use client";

import { useActionState } from "react";
import { entrar } from "../acciones";

export default function Login() {
  const [estado, accion, enviando] = useActionState(entrar, null);
  return (
    <div className="min-h-screen bg-neutral-100 pt-24">
    <main className="mx-auto max-w-sm rounded-xl bg-white p-6 shadow">
      <h1 className="mb-1 text-xl font-semibold text-neutral-900">Panel de Nova</h1>
      <p className="mb-4 text-sm text-neutral-500">Entre con su correo y clave. ¿Aún no tiene cuenta? Cree su agente en la página de inicio.</p>
      <form action={accion} className="space-y-3">
        <input name="usuario" placeholder="Correo o usuario" autoComplete="username" required className="w-full rounded border border-neutral-300 px-3 py-2 text-sm text-neutral-900" />
        <input name="clave" type="password" placeholder="Clave" autoComplete="current-password" required className="w-full rounded border border-neutral-300 px-3 py-2 text-sm text-neutral-900" />
        {estado?.error && <p className="text-sm text-red-600">{estado.error}</p>}
        <button disabled={enviando} className="w-full rounded bg-[#075e54] py-2 text-sm font-medium text-white disabled:opacity-50">
          {enviando ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </main>
    </div>
  );
}
