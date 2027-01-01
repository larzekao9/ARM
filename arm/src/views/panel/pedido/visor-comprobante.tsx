"use client";

import { useRef, useState } from "react";

/** Abre la imagen del comprobante en un diálogo nativo sin salir de la pantalla. */
export function VisorComprobante({
  comprobanteId,
  etiqueta = "Ver comprobante",
  miniatura = false,
}: {
  comprobanteId: number;
  etiqueta?: string;
  miniatura?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const dlgRef = useRef<HTMLDialogElement>(null);
  const url = `/api/panel/comprobantes/${comprobanteId}/imagen`;

  const abrir = () => {
    setAbierto(true);
    dlgRef.current?.showModal();
  };

  const cerrar = () => {
    setAbierto(false);
    dlgRef.current?.close();
  };

  return (
    <>
      {miniatura ? (
        <button
          type="button"
          onClick={abrir}
          className="group relative shrink-0 cursor-pointer overflow-hidden rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] text-left focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={`Comprobante #${comprobanteId}`} className="h-28 w-28 object-cover" />
          <span className="block bg-[var(--arm-ink)]/80 py-1 text-center text-xs font-medium text-white">
            Ampliar
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={abrir}
          className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        >
          {etiqueta}
        </button>
      )}

      <dialog
        ref={dlgRef}
        onCancel={(e) => {
          e.preventDefault();
          cerrar();
        }}
        onClick={(e) => {
          if (e.target === dlgRef.current) cerrar();
        }}
        aria-label={`Comprobante #${comprobanteId}`}
        className="m-auto max-h-[92dvh] w-[min(94vw,680px)] overflow-auto rounded-2xl border border-[var(--arm-border)] bg-white p-0 shadow-2xl backdrop:bg-black/60"
      >
        {abierto && (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-base font-semibold text-[var(--arm-ink)]">Comprobante #{comprobanteId}</p>
              <button
                type="button"
                onClick={cerrar}
                className="min-h-11 min-w-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
              >
                Cerrar
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={`Comprobante #${comprobanteId}`}
              className="mx-auto max-h-[74dvh] w-auto rounded-xl border border-[var(--arm-border)] object-contain"
            />
          </div>
        )}
      </dialog>
    </>
  );
}
