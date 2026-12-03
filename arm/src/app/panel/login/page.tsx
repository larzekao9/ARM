"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { entrar } from "../../../controllers/panel";

const campo =
  "mt-1 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-2.5 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none";

export default function Login() {
  const [estado, accion, enviando] = useActionState(entrar, null);
  // «Recordar mi correo»: solo se guarda el correo en este navegador. La clave NO se guarda aquí: la guarda el administrador de contraseñas del navegador.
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
    <div className="flex min-h-dvh flex-col justify-center bg-[var(--arm-bg)] px-4 py-12 text-[#111917]">
      <div className="mx-auto w-full max-w-sm">
        <div className="mb-6 text-center">
          <Link href="/" className="inline-flex items-center gap-2">
            <span className="rounded-md bg-[#0b5d4b] px-2.5 py-1 font-mono text-xs font-semibold tracking-tight text-white">
              ARM
            </span>
            <span className="text-lg font-semibold tracking-tight text-[#111917]">Centro de gestión</span>
          </Link>
          <p className="mt-2 text-sm text-[var(--arm-muted)]">
            Ingrese para validar comprobantes, despachar pedidos y gestionar su catálogo.
          </p>
        </div>

        <main className="rounded-2xl border border-[var(--arm-border)] bg-white p-6 shadow-xs">
          <h1 className="text-lg font-semibold text-[#111917]">Iniciar sesión</h1>
          <form action={accion} onSubmit={alEnviar} className="mt-4 space-y-4">
            <label className="block text-xs font-medium text-[#2c3834]">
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

            <label className="block text-xs font-medium text-[#2c3834]">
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

            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#2c3834]">
              <input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} className="h-4 w-4 accent-[#0b5d4b]" />
              Recordar mi correo en este equipo
            </label>

            {estado?.error && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {estado.error}
              </p>
            )}

            <button
              type="submit"
              disabled={enviando}
              className="min-h-11 w-full cursor-pointer rounded-xl bg-[#0b5d4b] py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084739] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {enviando ? "Verificando credenciales…" : "Entrar al panel"}
            </button>
          </form>
        </main>

        <p className="mt-5 text-center text-sm text-[var(--arm-muted)]">
          ¿Aún no tiene cuenta?{" "}
          <Link href="/registro" className="font-medium text-[#0b5d4b] underline">
            Registrar mi negocio
          </Link>
        </p>
      </div>
    </div>
  );
}
