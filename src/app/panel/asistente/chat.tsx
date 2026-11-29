"use client";

import { useRef, useState, useTransition } from "react";
import { preguntar } from "../acciones";

type Mensaje = { de: "yo" | "asistente"; texto: string; origen?: string };
const EJEMPLOS = ["¿Cuánto vendí hoy?", "¿Qué se vendió más este mes?", "¿Qué debo reponer?", "¿Cuánto me deben?", "¿Qué entregas tengo pendientes?", "Resumen"];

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
        setMensajes((m) => [...m, { de: "asistente", texto: "No pude responder ahora. Intente de nuevo." }]);
      }
      setTimeout(() => fin.current?.scrollIntoView({ behavior: "smooth" }), 50);
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {EJEMPLOS.map((e) => (
          <button key={e} type="button" onClick={() => enviar(e)} className="rounded-full bg-white px-3 py-1 text-xs shadow-sm hover:bg-neutral-50">
            {e}
          </button>
        ))}
      </div>
      <div className="min-h-64 space-y-3 rounded-lg bg-white p-4 shadow-sm">
        {mensajes.length === 0 && <p className="text-sm text-neutral-500">Pregúnteme por sus ventas, stock, pedidos, entregas o clientes. Solo leo sus datos: no cambio nada.</p>}
        {mensajes.map((m, i) => (
          <div key={i} className={m.de === "yo" ? "text-right" : ""}>
            <p className={`inline-block max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-left text-sm ${m.de === "yo" ? "bg-neutral-800 text-white" : "bg-neutral-100"}`}>{m.texto}</p>
            {m.origen === "modelo" && <p className="mt-1 text-[11px] text-amber-700">Redactado por IA con sus datos; las cifras fueron verificadas.</p>}
          </div>
        ))}
        {ocupado && <p className="text-sm text-neutral-500">Consultando…</p>}
        <div ref={fin} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); enviar(texto); }} className="flex gap-2">
        <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500} placeholder="Escriba su pregunta" className="flex-1 rounded border border-neutral-300 px-3 py-2 text-sm" />
        <button disabled={ocupado} className="rounded bg-neutral-800 px-4 py-2 text-sm text-white disabled:opacity-50">Preguntar</button>
      </form>
    </div>
  );
}
