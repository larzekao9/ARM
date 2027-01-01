"use client";

import { useRef, useState, useTransition } from "react";
import { preguntar } from "@/controllers/panel";

type Mensaje = { de: "yo" | "asistente"; texto: string; origen?: string };

const EJEMPLOS = [
  "¿Cuánto vendí hoy?",
  "¿Qué se vendió más este mes?",
  "¿Qué debo reponer urgente?",
  "¿Cuánto tengo por cobrar?",
  "¿Qué entregas siguen pendientes?",
  "Dame un resumen general",
];

export default function Chat() {
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [ocupado, empezar] = useTransition();
  const fin = useRef<HTMLDivElement>(null);

  function enviar(pregunta: string) {
    const t = pregunta.trim();
    if (!t || ocupado) return;
    setTexto("");
    setMensajes((m) => [...m, { de: "yo", texto: t }]);
    empezar(async () => {
      try {
        const r = await preguntar(t);
        setMensajes((m) => [...m, { de: "asistente", texto: r.texto, origen: r.origen }]);
      } catch {
        setMensajes((m) => [
          ...m,
          { de: "asistente", texto: "No pude consultar sus datos en este momento. Intente nuevamente." },
        ]);
      }
      setTimeout(() => fin.current?.scrollIntoView({ behavior: "smooth" }), 50);
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm font-medium text-[var(--arm-muted)]">Consultas rápidas:</p>
        <div className="flex flex-wrap gap-2">
          {EJEMPLOS.map((e) => (
            <button
              key={e}
              type="button"
              disabled={ocupado}
              onClick={() => enviar(e)}
              className="min-h-11 lg:min-h-9 cursor-pointer rounded-full border border-[var(--arm-control)] bg-white px-4 text-sm lg:text-xs font-medium text-[var(--arm-ink)] transition-colors hover:border-[var(--arm-brand)] hover:bg-[var(--arm-brand-soft)] hover:text-[var(--arm-brand-soft-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:opacity-50"
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-80 space-y-3 rounded-2xl border border-[var(--arm-border)] bg-white p-5">
        {mensajes.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-base font-medium text-[var(--arm-ink)]">Haga una pregunta o elija una sugerencia arriba</p>
            <p className="mt-1 text-sm text-[var(--arm-muted)]">
              Consulta sus pedidos, inventario, pagos y entregas reales sin modificar nada.
            </p>
          </div>
        )}

        {mensajes.map((m, i) => (
          <div key={i} className={`flex flex-col ${m.de === "yo" ? "items-end" : "items-start"}`}>
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-base lg:text-sm leading-relaxed ${
                m.de === "yo"
                  ? "bg-[var(--arm-brand)] text-white"
                  : "border border-[var(--arm-border)] bg-[var(--arm-bg)] text-[var(--arm-ink)]"
              }`}
            >
              {m.texto}
            </div>
            {m.de === "asistente" && (
              <span className="mt-1 px-1 text-xs text-[var(--arm-muted)]">Calculado con sus datos</span>
            )}
          </div>
        ))}

        {ocupado && (
          <div className="flex items-center gap-2 text-sm text-[var(--arm-muted)]">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[var(--arm-brand)]" />
            <span>Buscando en sus datos…</span>
          </div>
        )}
        <div ref={fin} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          enviar(texto);
        }}
        className="flex gap-2"
      >
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          maxLength={500}
          aria-label="Pregunta sobre sus datos"
          placeholder="Ej. ¿Cuánto vendí los últimos 7 días?"
          className="min-h-11 flex-1 rounded-xl border border-[var(--arm-control)] bg-white px-4 py-2.5 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        />
        <button
          type="submit"
          disabled={ocupado || !texto.trim()}
          className="min-h-11 cursor-pointer rounded-xl bg-[var(--arm-brand)] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Consultar
        </button>
      </form>
    </div>
  );
}
