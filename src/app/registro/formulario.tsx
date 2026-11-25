"use client";

import { useActionState, useState } from "react";
import { registrar } from "./acciones";

const PLANES = [
  ["prueba", "Prueba — gratis"],
  ["basico", "Básico — Bs 199/mes (simulado)"],
  ["pro", "Pro — Bs 499/mes (simulado)"],
];

const campo = "w-full rounded border border-neutral-300 px-3 py-2 text-sm text-neutral-900";

export default function Formulario({ planInicial }: { planInicial: string }) {
  const [estado, accion, enviando] = useActionState(registrar, null);
  const [plan, setPlan] = useState(planInicial);
  return (
    <form action={accion} className="space-y-3">
      <input name="negocio" placeholder="Nombre de su negocio" required className={campo} />
      <input name="rubro" placeholder="¿A qué se dedica? (ej. ferretería, barbería, farmacia)" required className={campo} />
      <input name="nombre" placeholder="Su nombre" autoComplete="name" required className={campo} />
      <input name="email" type="email" placeholder="Su correo" autoComplete="email" required className={campo} />
      <input name="clave" type="password" placeholder="Clave (mínimo 10 caracteres)" autoComplete="new-password" minLength={10} required className={campo} />
      <select name="plan" value={plan} onChange={(e) => setPlan(e.target.value)} className={campo}>
        {PLANES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      {plan !== "prueba" && (
        <label className="flex items-start gap-2 rounded bg-amber-50 p-3 text-sm text-amber-900">
          <input type="checkbox" name="simulacion" className="mt-1" />
          <span>Entiendo que el pago es una <strong>simulación</strong>: no se me cobra nada por ahora.</span>
        </label>
      )}
      {/* Campo trampa anti-bots: oculto para las personas. */}
      <input name="sitio_web" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
      {estado?.error && <p className="text-sm text-red-600">{estado.error}</p>}
      <button disabled={enviando} className="w-full rounded bg-[#075e54] py-2.5 text-sm font-medium text-white disabled:opacity-50">
        {enviando ? "Creando su cuenta…" : "Crear mi cuenta"}
      </button>
    </form>
  );
}
