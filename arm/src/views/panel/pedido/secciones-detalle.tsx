"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Bloque `<details>` que se abre automáticamente si la URL contiene el ancla `#postventa`. */
export function DetallesPostventa({
  titulo,
  abiertoPorDefecto = false,
  children,
}: {
  titulo: string;
  abiertoPorDefecto?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const abrirSiAncla = () => {
      if (window.location.hash === "#postventa" && ref.current) {
        ref.current.open = true;
        ref.current.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    abrirSiAncla();
    window.addEventListener("hashchange", abrirSiAncla);
    return () => window.removeEventListener("hashchange", abrirSiAncla);
  }, []);

  return (
    <details
      ref={ref}
      id="postventa"
      open={abiertoPorDefecto}
      className="scroll-mt-6 rounded-2xl border border-[var(--arm-border)] bg-white"
    >
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
        <span>{titulo}</span>
      </summary>
      <div className="space-y-4 border-t border-[var(--arm-border)] p-4">{children}</div>
    </details>
  );
}
