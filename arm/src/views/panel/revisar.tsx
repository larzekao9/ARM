"use client";

import { useEffect, useRef } from "react";

export type Revision = {
  titulo: string;
  filas: Array<[string, string]>;
  alerta?: string;
  alertas?: string[];
  enlace?: { texto: string; href: string };
  consecuencia?: string;
  confirmar: string;
  peligroso?: boolean;
};

export function DialogoRevision({
  revision,
  pendiente = false,
  alVolver,
  alConfirmar,
}: {
  revision: Revision | null;
  pendiente?: boolean;
  alVolver: () => void;
  alConfirmar: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const volverRef = useRef<HTMLButtonElement>(null);
  const origenRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;

    if (revision) {
      if (!dlg.open) {
        origenRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dlg.showModal();
        volverRef.current?.focus();
      }
    } else if (dlg.open) {
      dlg.close();
      origenRef.current?.focus();
      origenRef.current = null;
    }
  }, [revision]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!pendiente) alVolver();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !pendiente) alVolver();
      }}
      aria-labelledby="titulo-revision"
      className="m-auto w-[min(92vw,460px)] rounded-2xl border border-[var(--arm-border)] bg-white p-0 text-[var(--arm-ink)] shadow-xl backdrop:bg-black/45"
    >
      {revision && (
        <div className="space-y-4 p-5">
          <h2 id="titulo-revision" className="text-lg font-semibold leading-snug text-[var(--arm-ink)]">
            {revision.titulo}
          </h2>

          {revision.filas.length > 0 && (
            <dl className="divide-y divide-[var(--arm-border)] rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] px-3.5 py-1 text-sm">
              {revision.filas.map(([etiqueta, valor], idx) => (
                <div key={`${etiqueta}-${idx}`} className="flex items-baseline justify-between gap-3 py-2">
                  <dt className="text-[var(--arm-muted)]">{etiqueta}</dt>
                  <dd className="text-right font-semibold text-[var(--arm-ink)]">{valor}</dd>
                </div>
              ))}
            </dl>
          )}

          {(revision.alerta || (revision.alertas && revision.alertas.length > 0)) && (
            <div
              role="alert"
              className="space-y-1.5 rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--arm-pend-soft-ink)]"
            >
              {revision.alertas && revision.alertas.length > 1 ? (
                <ul className="list-disc space-y-1 pl-5">
                  {revision.alertas.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              ) : (
                <p>{revision.alertas?.[0] ?? revision.alerta}</p>
              )}
              {revision.enlace && (
                <p>
                  <a
                    href={revision.enlace.href}
                    className="underline font-semibold hover:opacity-80"
                  >
                    {revision.enlace.texto}
                  </a>
                </p>
              )}
            </div>
          )}

          {revision.consecuencia && (
            <p className="text-sm text-[var(--arm-muted)]">{revision.consecuencia}</p>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              ref={volverRef}
              type="button"
              disabled={pendiente}
              onClick={alVolver}
              className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:opacity-50"
            >
              Volver y corregir
            </button>
            <button
              type="button"
              disabled={pendiente}
              onClick={alConfirmar}
              className={`min-h-11 cursor-pointer rounded-lg px-4 text-sm font-semibold text-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:opacity-50 ${
                revision.peligroso
                  ? "bg-[var(--arm-danger)] hover:brightness-95"
                  : "bg-[var(--arm-brand)] hover:bg-[var(--arm-brand-hover)]"
              }`}
            >
              {pendiente ? "Guardando…" : revision.confirmar}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
