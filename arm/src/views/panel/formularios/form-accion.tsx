"use client";

import { useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import type { ResultadoPanel } from "@/controllers/resultado";
import { useAvisos } from "@/views/panel/avisos";
import { DialogoRevision, type Revision } from "@/views/panel/revisar";

const ERROR_RED = "No se pudo confirmar. Revise si se guardó antes de repetir.";

export function FormAccion({
  accion,
  revision,
  ocultos,
  resetAlExito = false,
  alExito,
  className = "",
  children,
}: {
  accion: (datos: FormData) => Promise<ResultadoPanel>;
  revision?: Revision;
  ocultos?: Record<string, string>;
  resetAlExito?: boolean;
  alExito?: () => void;
  className?: string;
  children: ReactNode | ((estado: { pendiente: boolean }) => ReactNode);
}) {
  const { avisar } = useAvisos();
  const [pendiente, startTransition] = useTransition();
  const [revisionAbierta, setRevisionAbierta] = useState<Revision | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const datosPendientesRef = useRef<FormData | null>(null);

  const ejecutar = (fd: FormData, confirmado = false) => {
    if (confirmado) fd.set("confirmado", "si");
    startTransition(async () => {
      try {
        const res = await accion(fd);
        if (!res.ok && res.requiereConfirmacion) {
          datosPendientesRef.current = fd;
          setRevisionAbierta({
            titulo: revision?.titulo ?? "Revise antes de guardar",
            filas: revision?.filas ?? [],
            alerta: res.mensaje,
            consecuencia: revision?.consecuencia,
            confirmar: revision?.confirmar ?? "Confirmar y guardar",
            peligroso: revision?.peligroso,
          });
          return;
        }
        setRevisionAbierta(null);
        datosPendientesRef.current = null;
        avisar(res);
        if (res.ok) {
          if (resetAlExito) formRef.current?.reset();
          alExito?.();
        } else if (res.campo && formRef.current) {
          const el = formRef.current.querySelector<HTMLElement>(`[name="${CSS.escape(res.campo)}"]`);
          el?.focus();
        }
      } catch (e) {
        unstable_rethrow(e);
        setRevisionAbierta(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  const manejarSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pendiente) return;
    const fd = new FormData(e.currentTarget);
    if (revision) {
      datosPendientesRef.current = fd;
      setRevisionAbierta(revision);
      return;
    }
    ejecutar(fd);
  };

  return (
    <>
      <form ref={formRef} onSubmit={manejarSubmit} className={className}>
        {ocultos &&
          Object.entries(ocultos).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
        {typeof children === "function" ? children({ pendiente }) : children}
      </form>
      <DialogoRevision
        revision={revisionAbierta}
        pendiente={pendiente}
        alVolver={() => {
          setRevisionAbierta(null);
          datosPendientesRef.current = null;
        }}
        alConfirmar={() => {
          if (!datosPendientesRef.current) return;
          ejecutar(datosPendientesRef.current, true);
        }}
      />
    </>
  );
}
