"use client";

import { useActionState } from "react";
import { usarEnlace } from "@/controllers/enlaces";

const campo =
  "mt-1 min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3.5 py-2.5 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

export function FormEnlaceUnUso({ token }: { token: string }) {
  const [estado, accion, env] = useActionState(usarEnlace, null);
  return (
    <form action={accion} className="mt-4 space-y-4">
      <input type="hidden" name="token" value={token} />
      <label className="block text-sm font-medium">
        Elija su clave (mínimo 10 caracteres)
        <input name="clave" type="password" required minLength={10} autoComplete="new-password" className={campo} />
      </label>
      <label className="block text-sm font-medium">
        Escriba su clave otra vez
        <input name="repetir" type="password" required minLength={10} autoComplete="new-password" className={campo} />
      </label>
      {estado?.error && (
        <p role="alert" className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm text-[var(--arm-danger-ink)]">
          {estado.error}
        </p>
      )}
      <button
        type="submit"
        disabled={env}
        className="min-h-11 w-full cursor-pointer rounded-xl bg-[var(--arm-brand)] py-2.5 text-base font-semibold text-white hover:bg-[var(--arm-brand-hover)] disabled:opacity-50"
      >
        {env ? "Guardando…" : "Guardar clave y entrar"}
      </button>
    </form>
  );
}
