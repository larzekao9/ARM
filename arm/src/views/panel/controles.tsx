"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useFormStatus } from "react-dom";

export type VarianteBoton = "primario" | "secundario" | "peligro" | "peligro_lleno" | "fantasma";

const ESTILOS: Record<VarianteBoton, string> = {
  primario:
    "bg-[var(--arm-brand)] text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[var(--arm-pend)]",
  secundario:
    "border border-[var(--arm-control)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[var(--arm-pend)]",
  peligro:
    "border border-[var(--arm-danger)] bg-white text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[var(--arm-pend)]",
  peligro_lleno:
    "bg-[var(--arm-danger)] text-white hover:brightness-95 focus-visible:outline-[var(--arm-pend)]",
  fantasma:
    "text-[var(--arm-muted)] hover:bg-[var(--arm-bg)] hover:text-[var(--arm-ink)] focus-visible:outline-[var(--arm-pend)]",
};

export function BotonSubmit({
  children,
  cargandoTexto = "Procesando…",
  variante = "primario",
  chico = false,
  pendiente = false,
  disabled,
  onClick,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode;
  cargandoTexto?: string;
  variante?: VarianteBoton;
  chico?: boolean;
  pendiente?: boolean;
}) {
  const { pending } = useFormStatus();
  const ocupando = pending || pendiente;
  const desactivado = ocupando || Boolean(disabled);
  const talla = chico
    ? "min-h-11 lg:min-h-9 px-3.5 py-2 lg:py-1.5 text-sm lg:text-xs"
    : "min-h-11 px-4 py-2 text-base lg:text-sm";

  return (
    <button
      type="submit"
      {...rest}
      disabled={desactivado}
      onClick={(e) => {
        if (desactivado) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg font-medium transition-colors duration-150 focus-visible:outline-[3px] focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${talla} ${ESTILOS[variante]} ${className}`}
    >
      {ocupando && (
        <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" className="opacity-30" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
      <span>{ocupando ? cargandoTexto : children}</span>
    </button>
  );
}
