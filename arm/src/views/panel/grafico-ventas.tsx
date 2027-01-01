"use client";

import { useBs } from "@/views/panel/moneda";
import { useMemo, useState } from "react";
import { agruparSerieGrafico, type PuntoDia } from "@/views/panel/grafico-ventas-datos";

export function GraficoVentas({ porDia, dias }: { porDia: PuntoDia[]; dias: number }) {
  const bs = useBs();
  const barras = useMemo(() => agruparSerieGrafico(porDia, dias), [porDia, dias]);
  const [activo, setActivo] = useState(() => Math.max(0, barras.length - 1));
  const idx = Math.min(activo, Math.max(0, barras.length - 1));
  const seleccionada = barras[idx];
  const max = Math.max(1, ...barras.map((b) => b.total));

  // Espaciado de etiquetas para evitar encimamientos
  const pasoEtiqueta = barras.length <= 8 ? 1 : barras.length <= 16 ? 2 : 5;

  const mover = (delta: number) => {
    setActivo((prev) => Math.max(0, Math.min(barras.length - 1, prev + delta)));
  };

  return (
    <div className="space-y-4">
      {seleccionada && (
        <div
          aria-live="polite"
          className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[var(--arm-bg)] px-4 py-2.5 text-sm"
        >
          <span className="font-semibold text-[var(--arm-ink)]">{seleccionada.etiquetaDetalle}</span>
          <span className="tabular-nums text-lg font-bold text-[var(--arm-brand)]">
            {bs(seleccionada.total)}{" "}
            <span className="text-sm font-medium text-[var(--arm-muted)]">
              ({seleccionada.pedidos} {seleccionada.pedidos === 1 ? "venta" : "ventas"})
            </span>
          </span>
        </div>
      )}

      <div
        role="listbox"
        aria-label={`Ventas de los últimos ${dias} días`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            mover(-1);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            mover(1);
          }
        }}
        className="flex h-44 items-end gap-1 pt-2 focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-[var(--arm-pend)]"
      >
        {barras.map((b, i) => {
          const pct = Math.max(b.total > 0 ? 8 : 3, (b.total / max) * 100);
          const esSel = i === idx;
          const mostrarEtiqueta = i % pasoEtiqueta === 0 || i === barras.length - 1;
          return (
            <button
              key={b.clave}
              type="button"
              role="option"
              aria-selected={esSel}
              aria-label={`${b.etiquetaDetalle}: ${bs(b.total)}, ${b.pedidos} ventas`}
              onClick={() => setActivo(i)}
              className="flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end focus:outline-none"
            >
              <div
                className={`w-full rounded-t transition-colors ${
                  esSel
                    ? "bg-[var(--arm-pend)]"
                    : b.total > 0
                      ? "bg-[var(--arm-brand)] hover:bg-[var(--arm-brand-hover)]"
                      : "bg-[var(--arm-border)]"
                }`}
                style={{ height: `${pct}%` }}
              />
              <span className="tabular-nums mt-1.5 h-4 text-[11px] text-[var(--arm-muted)]">
                {mostrarEtiqueta ? b.etiquetaCorta : ""}
              </span>
            </button>
          );
        })}
      </div>

      <details className="rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)]/50">
        <summary className="min-h-11 cursor-pointer px-4 py-2.5 text-sm font-medium text-[var(--arm-ink)]">
          Ver como tabla
        </summary>
        <div className="max-h-64 overflow-y-auto border-t border-[var(--arm-border)] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]">
              <tr>
                <th className="px-4 py-2">Período</th>
                <th className="px-4 py-2 text-right">Ventas</th>
                <th className="px-4 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--arm-border)]">
              {barras.map((b) => (
                <tr key={b.clave}>
                  <td className="px-4 py-2 text-[var(--arm-ink)]">{b.etiquetaDetalle}</td>
                  <td className="tabular-nums px-4 py-2 text-right text-[var(--arm-muted)]">{b.pedidos}</td>
                  <td className="tabular-nums px-4 py-2 text-right font-semibold text-[var(--arm-ink)]">
                    {bs(b.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
