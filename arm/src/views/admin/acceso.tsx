"use client";

import { useActionState } from "react";
import { entrarAdmin, cambiarClavePrimerAcceso, verificarSegundoPasoAdmin } from "@/controllers/admin/acceso";
import Link from "next/link";

const campo =
  "mt-1 min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3.5 py-2.5 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";
const btn =
  "min-h-11 w-full cursor-pointer rounded-xl bg-slate-900 py-2.5 text-base font-semibold text-white hover:bg-slate-800 disabled:opacity-50";

export function FormLoginAdmin() {
  const [estado, accion, env] = useActionState(entrarAdmin, null);
  return (
    <form action={accion} className="mt-4 space-y-4">
      <label className="block text-sm font-medium">
        Correo de administrador
        <input name="email" type="email" required autoComplete="username" className={campo} />
      </label>
      <label className="block text-sm font-medium">
        Clave
        <input name="clave" type="password" required autoComplete="current-password" className={campo} />
      </label>
      {estado?.error && (
        <p role="alert" className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm text-[var(--arm-danger-ink)]">
          {estado.error}
        </p>
      )}
      <button type="submit" disabled={env} className={btn}>
        {env ? "Verificando…" : "Continuar"}
      </button>
    </form>
  );
}

export function FormPrimerAccesoAdmin({ minimo }: { minimo: number }) {
  const [estado, accion, env] = useActionState(cambiarClavePrimerAcceso, null);
  return (
    <form action={accion} className="mt-4 space-y-4">
      <label className="block text-sm font-medium">
        Nueva clave (mínimo {minimo} caracteres)
        <input name="nueva" type="password" required minLength={minimo} autoComplete="new-password" className={campo} />
      </label>
      <label className="block text-sm font-medium">
        Repita la nueva clave
        <input name="repetir" type="password" required minLength={minimo} autoComplete="new-password" className={campo} />
      </label>
      {estado?.error && (
        <p role="alert" className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm text-[var(--arm-danger-ink)]">
          {estado.error}
        </p>
      )}
      <button type="submit" disabled={env} className={btn}>
        {env ? "Guardando…" : "Guardar clave y continuar"}
      </button>
    </form>
  );
}

export function FormSegundoPasoAdmin({
  adentro = false,
  configurando,
  claveFormateada,
  enlaceOtp,
}: {
  adentro?: boolean;
  configurando: boolean;
  claveFormateada?: string;
  enlaceOtp?: string;
}) {
  const [estado, accion, env] = useActionState(verificarSegundoPasoAdmin, null);

  if (estado?.respaldos) {
    return (
      <div className="mt-4 space-y-4">
        <p className="text-sm text-[var(--arm-ink)]">
          Guarde estos 8 códigos de respaldo en un lugar seguro: cada uno sirve una sola vez y no volverán a mostrarse.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3 font-mono text-sm">
          {estado.respaldos.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <Link href="/admin" className={`inline-flex items-center justify-center ${btn}`}>
          Ir a Administración
        </Link>
      </div>
    );
  }

  if (adentro) {
    return (
      <Link href="/admin" className={`mt-4 inline-flex items-center justify-center ${btn}`}>
        Ir a Administración
      </Link>
    );
  }

  return (
    <form action={accion} className="mt-4 space-y-4">
      {configurando && claveFormateada && (
        <div className="rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3 text-sm space-y-2">
          <p className="font-medium">Agregue esta clave en su aplicación de códigos (Google Authenticator, 1Password u otra):</p>
          <p className="font-mono text-base tracking-wider">{claveFormateada}</p>
          {enlaceOtp && (
            <a href={enlaceOtp} className="inline-block text-sm font-medium text-[var(--arm-brand)] underline">
              Abrir en la aplicación del celular
            </a>
          )}
        </div>
      )}
      <label className="block text-sm font-medium">
        {configurando ? "Código de 6 dígitos para confirmar" : "Código de 6 dígitos o código de respaldo"}
        <input name="codigo" required autoComplete="one-time-code" placeholder="123456" className={campo} />
      </label>
      {estado?.error && (
        <p role="alert" className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm text-[var(--arm-danger-ink)]">
          {estado.error}
        </p>
      )}
      <button type="submit" disabled={env} className={btn}>
        {env ? "Verificando…" : "Entrar"}
      </button>
    </form>
  );
}
