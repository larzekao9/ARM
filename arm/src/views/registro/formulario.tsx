"use client";

import { useActionState, useState } from "react";
import { registrar } from "../../controllers/registro";

const PLANES = [
  ["prueba", "Prueba — Gratis"],
  ["basico", "Básico — Bs 199/mes (simulado)"],
  ["pro", "Pro — Bs 499/mes (simulado)"],
];

const campo =
  "mt-1 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-2 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none";

export default function Formulario({ planInicial }: { planInicial: string }) {
  const [estado, accion, enviando] = useActionState(registrar, null);
  const [plan, setPlan] = useState(planInicial);
  return (
    <form action={accion} className="space-y-3.5">
      <label className="block text-xs font-medium text-[#2c3834]">
        Nombre comercial de su negocio
        <input name="negocio" placeholder="Ej. Ferretería El Clavo" required className={campo} />
      </label>

      <label className="block text-xs font-medium text-[#2c3834]">
        Rubro o especialidad
        <input name="rubro" placeholder="Ej. Electrodomésticos, ferretería, farmacia…" required className={campo} />
      </label>

      <label className="block text-xs font-medium text-[#2c3834]">
        Su nombre
        <input name="nombre" placeholder="Nombre y apellido" autoComplete="name" required className={campo} />
      </label>

      <label className="block text-xs font-medium text-[#2c3834]">
        Correo de acceso
        <input name="email" type="email" placeholder="usted@negocio.com" autoComplete="email" required className={campo} />
      </label>

      <label className="block text-xs font-medium text-[#2c3834]">
        Clave (mínimo 10 caracteres)
        <input
          name="clave"
          type="password"
          placeholder="Mínimo 10 caracteres"
          autoComplete="new-password"
          minLength={10}
          required
          className={campo}
        />
      </label>

      <label className="block text-xs font-medium text-[#2c3834]">
        Plan inicial
        <select name="plan" value={plan} onChange={(e) => setPlan(e.target.value)} className={campo}>
          {PLANES.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </label>

      {plan !== "prueba" && (
        <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          <input type="checkbox" name="simulacion" className="mt-0.5" />
          <span>
            Entiendo que el cobro es una <strong>simulación</strong> de entorno de pruebas y no genera cargos reales.
          </span>
        </label>
      )}

      {/* Campo trampa anti-bots: oculto para las personas. */}
      <input name="sitio_web" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />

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
        {enviando ? "Creando su negocio…" : "Crear mi negocio y continuar"}
      </button>
    </form>
  );
}
