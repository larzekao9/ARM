"use client";

import Link from "next/link";
import { useEffect } from "react";

function extraerDigest(err: unknown): string | null {
  if (err && typeof err === "object" && "digest" in err) {
    const d = (err as { digest?: unknown }).digest;
    if (typeof d === "string" && d.trim()) return d.trim();
  }
  return null;
}

export default function PanelError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest = extraerDigest(error);

  useEffect(() => {
    console.error("[panel/error]", digest ?? "sin-codigo");
  }, [digest]);

  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center px-4 py-12 text-center">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--arm-border)] bg-white p-6">
        <p className="text-sm font-semibold text-[var(--arm-danger)]">Ocurrió un problema</p>
        <h1 className="text-xl font-bold text-[var(--arm-ink)]">No se pudo cargar esta pantalla</h1>
        <p className="text-sm text-[var(--arm-muted)]">
          Sus datos siguen seguros. Puede volver a intentar ahora o regresar a la pantalla principal.
        </p>
        {digest && (
          <p className="rounded-lg bg-[var(--arm-bg)] px-3 py-2 font-mono text-xs text-[var(--arm-muted)]">
            Código de ayuda: {digest}
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => retry()}
            className="min-h-11 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-5 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Volver a intentar
          </button>
          <Link
            href="/panel"
            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Ir a Hoy
          </Link>
        </div>
      </div>
    </div>
  );
}
