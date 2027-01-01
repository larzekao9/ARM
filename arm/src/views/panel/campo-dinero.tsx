"use client";

import { useLocal } from "@/views/panel/moneda";
import { formatearBs, leerNumero, tieneMasDeDosDecimales } from "@nova/comun/numeros";

const CAMPO_BASE =
  "min-h-11 lg:min-h-10 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] tabular-nums focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

export function CampoDinero({
  name,
  value,
  onChange,
  id,
  required,
  permiteCero = false,
  etiquetaError = "precio",
  placeholder = "Ej. 250 o 1.250,50",
  disabled,
  className,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: {
  name: string;
  value: string;
  onChange: (valor: string) => void;
  id?: string;
  required?: boolean;
  permiteCero?: boolean;
  etiquetaError?: "precio" | "monto";
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const { moneda } = useLocal();
  const limpio = value.trim();
  const leido = limpio ? leerNumero(limpio) : null;
  const ayudaId = id ? `${id}-vista` : undefined;
  const describedBy = [ariaDescribedBy, ayudaId].filter(Boolean).join(" ") || undefined;

  let estado: { tipo: "vacio" } | { tipo: "error"; texto: string } | { tipo: "ok"; texto: string; dudoso: boolean };
  if (!limpio) {
    estado = { tipo: "vacio" };
  } else if (!leido) {
    estado = { tipo: "error", texto: "Formato no válido. Ejemplo: 250 o 1.250,50." };
  } else if (tieneMasDeDosDecimales(leido.valor)) {
    estado = { tipo: "error", texto: "Máximo 2 decimales." };
  } else if (!permiteCero && leido.valor <= 0) {
    estado = {
      tipo: "error",
      texto: etiquetaError === "monto" ? "Escriba un monto mayor que 0." : "El precio debe ser mayor que 0.",
    };
  } else {
    estado = { tipo: "ok", texto: formatearBs(leido.valor, moneda), dudoso: leido.dudoso };
  }

  return (
    <div className="space-y-1">
      <input
        id={id}
        name={name}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid || estado.tipo === "error" || undefined}
        aria-describedby={describedBy}
        className={className ? `${CAMPO_BASE} ${className}` : CAMPO_BASE}
      />
      {estado.tipo === "ok" && (
        <p id={ayudaId} className="tabular-nums text-xs text-[var(--arm-muted)]">
          Se guardará: <strong className="font-semibold text-[var(--arm-ink)]">{estado.texto}</strong>
        </p>
      )}
      {estado.tipo === "error" && (
        <p id={ayudaId} className="text-xs font-medium text-[var(--arm-danger)]">
          {estado.texto}
        </p>
      )}
    </div>
  );
}
