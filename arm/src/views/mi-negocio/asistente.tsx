"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { Cambio } from "@/services/ia/configurador";
import { aplicarCambio, interpretarMensaje } from "../../controllers/mi-negocio";

type Mensaje =
  | { rol: "dueno"; texto: string }
  | {
      rol: "asistente";
      texto?: string;
      cambios?: Cambio[];
      problemas?: string[];
      pendientes?: string[];
      error?: string;
      resultados?: Record<number, { ok?: string; error?: string }>;
    };

const ETIQUETA: Record<Cambio["tipo"], string> = {
  negocio: "Datos del negocio",
  horario: "Horario",
  ubicacion: "Ubicación",
  pagos: "Formas de pago",
  envios: "Entrega y zonas",
};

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
      setMensajes((m) =>
        m.map((x, i) =>
          i === indiceMensaje && x.rol === "asistente"
            ? { ...x, resultados: { ...x.resultados, [indiceCambio]: r ?? {} } }
            : x,
        ),
      );
      router.refresh();
    });
  }

  return (
    <section className="rounded-2xl border border-[var(--arm-border)] bg-white">
      <div className="border-b border-[var(--arm-border)] px-5 py-3.5">
        <h2 className="text-sm font-semibold text-[#111917]">Configuración asistida por texto</h2>
        <p className="text-xs text-[var(--arm-muted)]">
          Describa su horario, dirección, métodos de pago o tarifas de envío con sus palabras. Usted revisa y confirma cada cambio con «Aplicar».
        </p>
      </div>

      <div className="max-h-96 space-y-3 overflow-y-auto p-5">
        <div className="max-w-[92%] rounded-xl border border-[var(--arm-border)] bg-[#f8faf9] p-3.5 text-sm text-[#111917]">
          Puede escribir todo junto, por ejemplo:{" "}
          <em className="text-[#2c3834]">
            «Somos Ferretería El Clavo en Santa Cruz. Atendemos de lunes a viernes de 8 a 18 y sábados de 8 a 13. Delivery Equipetrol 15 Bs».
          </em>
          {pendientesIniciales.length > 0 && (
            <p className="mt-2 text-xs text-[var(--arm-muted)]">Pendiente por configurar: {pendientesIniciales.join("; ")}.</p>
          )}
        </div>

        {mensajes.map((m, i) =>
          m.rol === "dueno" ? (
            <div key={i} className="ml-auto max-w-[85%] rounded-2xl bg-[#0b5d4b] px-4 py-2.5 text-sm text-white">
              {m.texto}
            </div>
          ) : (
            <div key={i} className="max-w-[95%] space-y-2.5 rounded-xl border border-[var(--arm-border)] bg-[#f8faf9] p-3.5 text-sm text-[#111917]">
              {m.error && <p className="text-xs font-medium text-red-700">{m.error}</p>}
              {(m.cambios ?? []).length > 0 && <p className="text-xs font-semibold text-[#2c3834]">Propuesta detectada (confirme para guardar):</p>}
              {(m.cambios ?? []).map((c, j) => {
                const r = m.resultados?.[j];
                return (
                  <div key={j} className="rounded-lg border border-[var(--arm-border)] bg-white p-3">
                    <p className="text-xs font-semibold text-[#0b5d4b]">{ETIQUETA[c.tipo]}</p>
                    <p className="mt-0.5 text-sm text-[#111917]">{c.resumen}</p>
                    {r?.ok ? (
                      <p className="mt-1.5 text-xs font-medium text-emerald-700">Guardado: {r.ok}</p>
                    ) : (
                      <>
                        {r?.error && <p className="mt-1 text-xs text-red-700">{r.error}</p>}
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => aplicar(i, j, c)}
                          className="mt-2 cursor-pointer rounded-lg bg-[#0b5d4b] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#084739] disabled:opacity-50"
                        >
                          Aplicar cambio
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
              {(m.problemas ?? []).map((p, j) => (
                <p key={j} className="text-xs text-amber-800">
                  Aviso: {p}
                </p>
              ))}
              {!m.error && (m.cambios ?? []).length === 0 && (m.problemas ?? []).length === 0 && (
                <p className="text-xs text-[var(--arm-muted)]">
                  No detecté parámetros configurables en ese mensaje. Pruebe indicando horarios («lunes a viernes de 9 a 18») o tarifas («delivery zona norte 20 Bs»).
                </p>
              )}
              {(m.pendientes ?? []).length > 0 && (
                <p className="text-xs text-[var(--arm-muted)]">Todavía falta: {(m.pendientes ?? []).join("; ")}.</p>
              )}
            </div>
          ),
        )}
        {ocupado && <p className="text-xs text-[var(--arm-muted)]">Analizando mensaje…</p>}
        <div ref={fin} />
      </div>

      <form onSubmit={enviar} className="flex gap-2 border-t border-[var(--arm-border)] p-3.5">
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          aria-label="Describir datos del negocio"
          placeholder="Describa horarios, pagos o zonas de entrega…"
          maxLength={1500}
          className="min-h-10 flex-1 rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-2 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none"
        />
        <button
          type="submit"
          disabled={ocupado || !texto.trim()}
          className="min-h-10 cursor-pointer rounded-lg bg-[#0b5d4b] px-4 py-2 text-sm font-medium text-white hover:bg-[#084739] disabled:opacity-40"
        >
          Interpretar
        </button>
      </form>
    </section>
  );
}
