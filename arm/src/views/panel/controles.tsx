"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useFormStatus } from "react-dom";

type Variante = "primario" | "exito" | "peligro" | "aviso" | "info" | "secundario" | "fantasma";

const ESTILOS: Record<Variante, string> = {
  primario: "bg-[#0b5d4b] text-white hover:bg-[#084739] focus-visible:outline-[#0b5d4b]",
  exito: "bg-emerald-700 text-white hover:bg-emerald-800 focus-visible:outline-emerald-700",
  peligro: "bg-red-700 text-white hover:bg-red-800 focus-visible:outline-red-700",
  aviso: "bg-amber-700 text-white hover:bg-amber-800 focus-visible:outline-amber-700",
  info: "bg-sky-700 text-white hover:bg-sky-800 focus-visible:outline-sky-700",
  secundario: "border border-[#cfd7d3] bg-white text-[#111917] hover:bg-[#f0f3f1] focus-visible:outline-[#0b5d4b]",
  fantasma: "text-[#53615d] hover:bg-[#e8ecea] hover:text-[#111917] focus-visible:outline-[#0b5d4b]",
};

export function BotonSubmit({
  children,
  cargandoTexto = "Procesando…",
  variante = "primario",
  chico = false,
  confirmar,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode;
  cargandoTexto?: string;
  variante?: Variante;
  chico?: boolean;
  confirmar?: string;
}) {
  const { pending } = useFormStatus();
  const talla = chico ? "min-h-8 px-3 py-1.5 text-xs" : "min-h-10 px-4 py-2 text-sm";
  return (
    <button
      type="submit"
      disabled={pending || rest.disabled}
      onClick={(e) => {
        if (confirmar && !window.confirm(confirmar)) {
          e.preventDefault();
          return;
        }
        rest.onClick?.(e);
      }}
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${talla} ${ESTILOS[variante]} ${className}`}
      {...rest}
    >
      {pending && (
        <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" className="opacity-30" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
      <span>{pending ? cargandoTexto : children}</span>
    </button>
  );
}
