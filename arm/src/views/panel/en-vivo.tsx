"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Mantiene el panel al día sin que la persona refresque: escucha `/api/panel/en-vivo` y, cuando algo cambia en la base
 * (un pedido, un comprobante, un cliente…), vuelve a cargar los datos de la pantalla. No toca lo que la persona esté escribiendo.
 */
export function EnVivo() {
  const router = useRouter();
  const [conectado, setConectado] = useState(true);

  useEffect(() => {
    let pendiente: ReturnType<typeof setTimeout> | undefined;

    const escribiendo = () => {
      const a = document.activeElement as HTMLInputElement | null;
      return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== "checkbox" && a.type !== "button" && a.type !== "submit" && !!a.value;
    };
    const refrescar = () => {
      if (document.hidden) return; // en segundo plano: se actualiza al volver
      if (escribiendo()) {
        pendiente = setTimeout(refrescar, 1500); // espera a que termine de escribir
        return;
      }
      router.refresh();
    };
    const programar = () => {
      if (pendiente) clearTimeout(pendiente);
      pendiente = setTimeout(refrescar, 300); // agrupa ráfagas de cambios
    };

    const es = new EventSource("/api/panel/en-vivo");
    es.addEventListener("listo", () => {
      setConectado(true);
      programar(); // por si hubo cambios mientras estaba desconectado
    });
    es.addEventListener("cambio", programar);
    es.onerror = () => setConectado(false);

    const alVolver = () => {
      if (!document.hidden) programar();
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      es.close();
      if (pendiente) clearTimeout(pendiente);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [router]);

  if (conectado) return null;
  return (
    <div
      className="fixed right-3 bottom-20 z-50 rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] px-3.5 py-2 text-sm font-medium text-[var(--arm-pend-soft-ink)] shadow lg:bottom-4"
      role="status"
    >
      Sin conexión en vivo: reconectando…
    </div>
  );
}
