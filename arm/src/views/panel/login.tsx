"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { entrar } from "@/controllers/panel";

const campo =
  "mt-1 min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3.5 py-2.5 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

export function FormLogin({ soporte }: { soporte: string }) {
  const [estado, accion, enviando] = useActionState(entrar, null);
  const [usuario, setUsuario] = useState("");
  const [recordar, setRecordar] = useState(false);

  useEffect(() => {
    const g = localStorage.getItem("arm-usuario-recordado");
    if (g) {
      setUsuario(g);
      setRecordar(true);
    }
  }, []);

  function alEnviar() {
    if (recordar && usuario.trim()) localStorage.setItem("arm-usuario-recordado", usuario.trim());
    else localStorage.removeItem("arm-usuario-recordado");
  }

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--arm-bg)] px-4 py-12 text-[var(--arm-ink)]">
      <div className="mx-auto w-full max-w-sm">
        <div className="mb-6 text-center">
          <Link href="/" className="inline-flex items-center gap-2">
            <span className="rounded-md bg-[var(--arm-nav)] px-2.5 py-1 font-mono text-xs font-semibold tracking-tight text-white">
              ARM
            </span>
            <span className="text-lg font-semibold tracking-tight text-[var(--arm-ink)]">Panel del negocio</span>
          </Link>
          <p className="mt-2 text-sm text-[var(--arm-muted)]">
            Ingrese para revisar pagos, despachar pedidos y gestionar su catálogo.
          </p>
        </div>

        <main className="rounded-2xl border border-[var(--arm-border)] bg-white p-6 shadow-xs">
          <h1 className="text-lg font-semibold text-[var(--arm-ink)]">Iniciar sesión</h1>
          <form action={accion} onSubmit={alEnviar} className="mt-4 space-y-4">
            <label className="block text-sm font-medium text-[var(--arm-ink)]">
              Correo electrónico o usuario
              <input
                name="usuario"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
                placeholder="usted@negocio.com"
                autoComplete="username"
                required
                className={campo}
              />
            </label>

            <label className="block text-sm font-medium text-[var(--arm-ink)]">
              Clave de acceso
              <input
                name="clave"
                type="password"
                placeholder="••••••••••"
                autoComplete="current-password"
                required
                className={campo}
              />
            </label>

            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-[var(--arm-ink)]">
              <input
                type="checkbox"
                checked={recordar}
                onChange={(e) => setRecordar(e.target.checked)}
                className="h-5 w-5"
              />
              Recordar mi correo en este equipo
            </label>

            {estado?.error && (
              <p
                role="alert"
                className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm font-medium text-[var(--arm-danger-ink)]"
              >
                {estado.error}
              </p>
            )}

            <button
              type="submit"
              disabled={enviando}
              className="min-h-11 w-full cursor-pointer rounded-xl bg-[var(--arm-brand)] py-2.5 text-base font-semibold text-white transition-colors hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {enviando ? "Verificando…" : "Entrar al panel"}
            </button>
            <p className="text-center text-xs text-[var(--arm-muted)]">
              ¿Olvidó su clave? Soporte le envía un enlace para crear una nueva.{" "}
              {soporte && (
                <a href={`https://wa.me/${soporte}?text=${encodeURIComponent("Hola, olvidé la clave de mi panel.")}`} className="font-medium text-[var(--arm-brand)] underline">
                  Escribir a soporte
                </a>
              )}
            </p>
          </form>
        </main>

        <p className="mt-5 text-center text-sm text-[var(--arm-muted)]">
          ¿Aún no tiene cuenta?{" "}
          <Link href="/registro" className="font-medium text-[var(--arm-brand)] underline">
            Registrar mi negocio
          </Link>
        </p>
      </div>
    </div>
  );
}
