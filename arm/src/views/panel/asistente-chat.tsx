"use client";

import { useRef, useState, useTransition } from "react";
import { preguntar } from "../../controllers/panel";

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
        setMensajes((m) => [...m, { de: "asistente", texto: "No pude consultar sus datos en este momento. Intente nuevamente." }]);
      }
      setTimeout(() => fin.current?.scrollIntoView({ behavior: "smooth" }), 50);
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-[var(--arm-muted)]">Consultas rápidas frecuentes:</p>
        <div className="flex flex-wrap gap-2">
          {EJEMPLOS.map((e) => (
            <button
              key={e}
              type="button"
              disabled={ocupado}
              onClick={() => enviar(e)}
              className="cursor-pointer rounded-full border border-[var(--arm-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[#2c3834] transition-colors hover:border-[#0b5d4b] hover:bg-[#e6f3ef] hover:text-[#0b5d4b] disabled:opacity-50"
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-80 space-y-3 rounded-xl border border-[var(--arm-border)] bg-white p-5">
        {mensajes.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-[#111917]">Haga una pregunta o elija una sugerencia arriba</p>
            <p className="mt-1 text-xs text-[var(--arm-muted)]">
              Modo seguro de solo lectura: consulta pedidos, inventario, pagos y entregas reales de su negocio.
            </p>
          </div>
        )}

        {mensajes.map((m, i) => (
          <div key={i} className={`flex flex-col ${m.de === "yo" ? "items-end" : "items-start"}`}>
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                m.de === "yo"
                  ? "bg-[#0b5d4b] text-white"
                  : "border border-[var(--arm-border)] bg-[#f8faf9] text-[#111917]"
              }`}
            >
              {m.texto}
            </div>
            {m.de === "asistente" && (
              <span className="mt-1 px-1 text-[11px] text-[var(--arm-muted)]">
                {m.origen === "modelo" ? "Redactado con cifras verificadas del ARM" : "Cálculo directo SQL · ARM"}
              </span>
            )}
          </div>
        ))}

        {ocupado && (
          <div className="flex items-center gap-2 text-xs text-[var(--arm-muted)]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#0b5d4b]" />
            <span>Consultando base de datos…</span>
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
          className="min-h-11 flex-1 rounded-xl border border-[var(--arm-border)] bg-white px-4 py-2.5 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none"
        />
        <button
          type="submit"
          disabled={ocupado || !texto.trim()}
          className="min-h-11 cursor-pointer rounded-xl bg-[#0b5d4b] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084739] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Consultar
        </button>
      </form>
    </div>
  );
}
