"use client";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { unstable_rethrow, useSearchParams } from "next/navigation";
import { deshacerPanel } from "@/controllers/panel";
import type { Deshacer, ResultadoPanel } from "@/controllers/resultado";

type EstadoAviso = {
  id: number;
  tipo: "ok" | "error";
  mensaje: string;
  deshacer?: Deshacer;
};

type ContextoAvisos = {
  avisar: (r: ResultadoPanel) => void;
  cerrar: () => void;
};

const Ctx = createContext<ContextoAvisos | null>(null);

export function useAvisos(): ContextoAvisos {
  const v = useContext(Ctx);
  if (!v) {
    return {
      avisar: () => {},
      cerrar: () => {},
    };
  }
  return v;
}

function LectorQueryAvisos({ onLeer }: { onLeer: (r: ResultadoPanel) => void }) {
  const params = useSearchParams();
  const procesadoRef = useRef<string | null>(null);

  useEffect(() => {
    const ok = params.get("ok");
    const aviso = params.get("aviso");
    const error = params.get("error");
    const clave = `${ok ?? ""}|${aviso ?? ""}|${error ?? ""}`;
    if ((!ok && !aviso && !error) || procesadoRef.current === clave) return;
    procesadoRef.current = clave;

    if (error) {
      onLeer({ ok: false, mensaje: error });
    } else if (aviso) {
      onLeer({ ok: false, mensaje: aviso });
    } else if (ok) {
      onLeer({ ok: true, mensaje: ok });
    }

    const url = new URL(window.location.href);
    url.searchParams.delete("ok");
    url.searchParams.delete("aviso");
    url.searchParams.delete("error");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [params, onLeer]);

  return null;
}

export function ProveedorAvisos({ children }: { children: ReactNode }) {
  const [actual, setActual] = useState<EstadoAviso | null>(null);
  const [pausado, setPausado] = useState(false);
  const [deshaciendo, startDeshacer] = useTransition();
  const seqRef = useRef(0);

  const avisar = useCallback((r: ResultadoPanel) => {
    seqRef.current += 1;
    setPausado(false);
    setActual({
      id: seqRef.current,
      tipo: r.ok ? "ok" : "error",
      mensaje: r.mensaje,
      deshacer: r.ok ? r.deshacer : undefined,
    });
  }, []);

  const cerrar = useCallback(() => {
    setActual(null);
  }, []);

  useEffect(() => {
    if (!actual || actual.tipo === "error" || pausado || deshaciendo) return;
    const ms = actual.deshacer ? 12_000 : 8_000;
    const timer = window.setTimeout(() => {
      setActual((prev) => (prev?.id === actual.id ? null : prev));
    }, ms);
    return () => window.clearTimeout(timer);
  }, [actual, pausado, deshaciendo]);

  const ejecutarDeshacer = () => {
    if (!actual?.deshacer || deshaciendo) return;
    const payload = actual.deshacer;
    startDeshacer(async () => {
      try {
        const res = await deshacerPanel(payload);
        avisar(res);
      } catch (e) {
        unstable_rethrow(e);
        avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se guardó antes de repetir." });
      }
    });
  };

  return (
    <Ctx.Provider value={{ avisar, cerrar }}>
      <Suspense fallback={null}>
        <LectorQueryAvisos onLeer={avisar} />
      </Suspense>
      {children}

      {/* Región de estado siempre presente para lectores de pantalla */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed inset-x-3 bottom-20 z-50 mx-auto max-w-xl lg:bottom-5"
      >
        {actual && actual.tipo === "ok" && (
          <div
            onMouseEnter={() => setPausado(true)}
            onMouseLeave={() => setPausado(false)}
            onFocus={() => setPausado(true)}
            onBlur={() => setPausado(false)}
            className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--arm-ink)] px-4 py-2.5 text-sm text-white shadow-lg"
          >
            <p className="min-w-0 flex-1 font-medium">{actual.mensaje}</p>
            <div className="flex shrink-0 items-center gap-2">
              {actual.deshacer && (
                <button
                  type="button"
                  disabled={deshaciendo}
                  onClick={ejecutarDeshacer}
                  className="min-h-11 cursor-pointer rounded-lg bg-[var(--arm-pend)] px-3.5 text-sm font-semibold text-[var(--arm-pend-ink)] transition-colors hover:brightness-95 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50"
                >
                  {deshaciendo ? "Deshaciendo…" : "Deshacer"}
                </button>
              )}
              <button
                type="button"
                onClick={cerrar}
                aria-label="Cerrar aviso"
                className="min-h-11 min-w-11 cursor-pointer rounded-lg px-2.5 text-sm font-medium text-white/85 hover:bg-white/10 hover:text-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Región de alerta para errores (permanece hasta cerrarla) */}
      {actual && actual.tipo === "error" && (
        <div
          role="alert"
          aria-live="assertive"
          className="pointer-events-none fixed inset-x-3 bottom-20 z-50 mx-auto max-w-xl lg:bottom-5"
        >
          <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-4 py-2.5 text-sm text-[var(--arm-danger-ink)] shadow-lg">
            <p className="min-w-0 flex-1 font-medium">{actual.mensaje}</p>
            <button
              type="button"
              onClick={cerrar}
              aria-label="Cerrar error"
              className="min-h-11 min-w-11 shrink-0 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-3 text-sm font-semibold text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
