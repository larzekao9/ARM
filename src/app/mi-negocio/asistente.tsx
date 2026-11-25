"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { Cambio } from "@/mastra/configurador";
import { aplicarCambio, interpretarMensaje } from "./acciones";

type Mensaje =
  | { rol: "dueno"; texto: string }
  | { rol: "asistente"; texto?: string; cambios?: Cambio[]; problemas?: string[]; pendientes?: string[]; error?: string; resultados?: Record<number, { ok?: string; error?: string }> };

const ETIQUETA: Record<Cambio["tipo"], string> = { negocio: "Su negocio", horario: "Horario", ubicacion: "Ubicación", pagos: "Formas de pago", envios: "Entrega" };

export default function Asistente({ pendientesIniciales }: { pendientesIniciales: string[] }) {
  const router = useRouter();
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [ocupado, empezar] = useTransition();
  const fin = useRef<HTMLDivElement>(null);

  const bajar = () => setTimeout(() => fin.current?.scrollIntoView({ behavior: "smooth" }), 50);

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    const t = texto.trim();
    if (!t || ocupado) return;
    setTexto("");
    setMensajes((m) => [...m, { rol: "dueno", texto: t }]);
    bajar();
    empezar(async () => {
      const r = await interpretarMensaje(t);
      setMensajes((m) => [...m, { rol: "asistente", ...r, resultados: {} }]);
      bajar();
    });
  }

  function aplicar(indiceMensaje: number, indiceCambio: number, cambio: Cambio) {
    empezar(async () => {
      const r = await aplicarCambio(cambio);
      setMensajes((m) => m.map((x, i) => (i === indiceMensaje && x.rol === "asistente" ? { ...x, resultados: { ...x.resultados, [indiceCambio]: r ?? {} } } : x)));
      router.refresh(); // actualiza las tarjetas y el avance
    });
  }

  return (
    <section className="rounded-lg bg-white shadow-sm">
      <div className="border-b p-4">
        <h2 className="font-semibold">💬 Cuénteme de su negocio</h2>
        <p className="text-xs text-neutral-500">Escriba con sus palabras (horario, ubicación, pagos, delivery…). Yo entiendo, usted confirma con «Aplicar». Nada se guarda sin su confirmación.</p>
      </div>
      <div className="max-h-96 space-y-3 overflow-y-auto p-4">
        <div className="max-w-[90%] rounded-lg bg-neutral-100 p-3 text-sm text-neutral-800">
          Hola. Para empezar, cuénteme, por ejemplo: <em>«Somos Ferretería El Clavo en Santa Cruz. Atendemos de lunes a viernes de 8 a 18 y sábados de 8 a 13»</em>.
          {pendientesIniciales.length > 0 && (
            <p className="mt-2 text-xs text-neutral-600">Todavía me falta: {pendientesIniciales.join("; ")}.</p>
          )}
        </div>
        {mensajes.map((m, i) =>
          m.rol === "dueno" ? (
            <div key={i} className="ml-auto max-w-[85%] rounded-lg bg-[#d9fdd3] p-3 text-sm text-neutral-900">{m.texto}</div>
          ) : (
            <div key={i} className="max-w-[95%] space-y-2 rounded-lg bg-neutral-100 p-3 text-sm text-neutral-800">
              {m.error && <p className="text-red-700">{m.error}</p>}
              {(m.cambios ?? []).length > 0 && <p className="font-medium">Entendí esto, ¿lo aplico?</p>}
              {(m.cambios ?? []).map((c, j) => {
                const r = m.resultados?.[j];
                return (
                  <div key={j} className="rounded border border-neutral-300 bg-white p-2">
                    <p className="text-xs font-semibold text-[#075e54]">{ETIQUETA[c.tipo]}</p>
                    <p className="text-sm">{c.resumen}</p>
                    {r?.ok ? (
                      <p className="mt-1 text-xs text-emerald-700">✔ {r.ok}</p>
                    ) : (
                      <>
                        {r?.error && <p className="mt-1 text-xs text-red-700">{r.error}</p>}
                        <button disabled={ocupado} onClick={() => aplicar(i, j, c)} className="mt-1 rounded bg-[#075e54] px-3 py-1 text-xs font-medium text-white disabled:opacity-50">Aplicar</button>
                      </>
                    )}
                  </div>
                );
              })}
              {(m.problemas ?? []).map((p, j) => <p key={j} className="text-xs text-amber-800">⚠ {p}</p>)}
              {!m.error && (m.cambios ?? []).length === 0 && (m.problemas ?? []).length === 0 && (
                <p>No encontré datos para guardar en ese mensaje. Pruebe con algo como «Abrimos de lunes a viernes de 9 a 18» o «Hacemos delivery: zona centro 10 Bs».</p>
              )}
              {(m.pendientes ?? []).length > 0 && <p className="text-xs text-neutral-600">Me falta: {(m.pendientes ?? []).join("; ")}.</p>}
            </div>
          ),
        )}
        {ocupado && <p className="text-xs text-neutral-500">Pensando…</p>}
        <div ref={fin} />
      </div>
      <form onSubmit={enviar} className="flex gap-2 border-t p-3">
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escriba aquí…" maxLength={1500} className="flex-1 rounded border border-neutral-300 px-3 py-2 text-sm text-neutral-900" />
        <button disabled={ocupado || !texto.trim()} className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">Enviar</button>
      </form>
    </section>
  );
}
