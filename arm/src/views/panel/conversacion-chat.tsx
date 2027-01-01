"use client";

import { useLocal } from "@/views/panel/moneda";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import {
  devolverConversacionPanel,
  olvidarConversacionPanel,
  responderConversacionPanel,
  tomarConversacionPanel,
} from "@/controllers/conversaciones";
import { useAvisos } from "@/views/panel/avisos";
import { DialogoRevision } from "@/views/panel/revisar";

type MensajeVista = {
  id: string;
  autor: "cliente" | "agente" | "persona" | "sistema";
  autorNombre: string | null;
  tipo: string;
  texto: string;
  fecha: string;
  estado: string;
  mediaId: string | null;
};

const ESTILO_BURBUJA: Record<MensajeVista["autor"], string> = {
  cliente: "mr-auto bg-white border border-[var(--arm-border)] text-[var(--arm-ink)]",
  agente: "ml-auto bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]",
  persona: "ml-auto bg-[var(--arm-brand)] text-white",
  sistema: "mx-auto bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)] border border-[var(--arm-pend)] text-xs",
};

const ETIQUETA_AUTOR: Record<MensajeVista["autor"], string> = {
  cliente: "Cliente",
  agente: "Agente",
  persona: "Usted",
  sistema: "Aviso",
};

export function ConversacionChat({
  conversacionId,
  estado,
  tomadaPor,
  ventana24hAbierta,
  mensajes,
  motivo = null,
}: {
  conversacionId: string;
  estado: "agente" | "pide_persona" | "tomada";
  tomadaPor: string | null;
  motivo?: string | null;
  ventana24hAbierta: boolean;
  mensajes: MensajeVista[];
}) {
  const { zona } = useLocal();
  const { avisar } = useAvisos();
  const cortada = estado === "pide_persona" && Boolean(motivo?.startsWith("molestia"));
  const [borrador, setBorrador] = useState("");
  const [confirmarOlvidar, setConfirmarOlvidar] = useState(false);
  const [pendiente, startTransition] = useTransition();
  const lista = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const pegadoAbajo = useRef(true);

  useLayoutEffect(() => {
    const el = lista.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const ultimo = mensajes.length ? mensajes[mensajes.length - 1].id : "";
  useEffect(() => {
    const el = lista.current;
    if (el && pegadoAbajo.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [ultimo, mensajes.length]);

  // Crece de 1 hasta 5 líneas según el texto
  useEffect(() => {
    const ta = areaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 132)}px`;
  }, [borrador]);

  function enviar() {
    const limpio = borrador.trim();
    if (!limpio || pendiente) return;
    const fd = new FormData();
    fd.set("texto", limpio);
    startTransition(async () => {
      try {
        const res = await responderConversacionPanel(conversacionId, null, fd);
        if (res?.ok) {
          setBorrador("");
          avisar({ ok: true, mensaje: res.ok });
        } else if (res?.error) {
          avisar({ ok: false, mensaje: res.error });
        }
      } catch (err) {
        unstable_rethrow(err);
        avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se envió antes de repetir." });
      }
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 lg:gap-3">
      {/* Barra de control compacta */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arm-border)] bg-white px-3.5 py-2.5 text-sm">
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
            cortada
              ? "bg-[var(--arm-danger-soft)] text-[var(--arm-danger-ink)]"
              : estado === "pide_persona"
                ? "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]"
                : estado === "tomada"
                  ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                  : "bg-[var(--arm-surface-muted)] text-[var(--arm-ink)]"
          }`}
        >
          {cortada
            ? "Pausada por 24 h"
            : estado === "pide_persona"
              ? "Pide persona"
              : estado === "tomada"
                ? `Tomada${tomadaPor ? ` por ${tomadaPor}` : ""}`
                : "Atiende el agente"}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {estado !== "tomada" && (
            <button
              type="button"
              disabled={pendiente}
              onClick={() =>
                startTransition(async () => {
                  try {
                    const r = await tomarConversacionPanel(conversacionId);
                    if (r?.ok) avisar({ ok: true, mensaje: r.ok });
                    else if (r?.error) avisar({ ok: false, mensaje: r.error });
                  } catch (err) {
                    unstable_rethrow(err);
                    avisar({ ok: false, mensaje: "No se pudo confirmar. Revise antes de repetir." });
                  }
                })
              }
              className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-3.5 text-sm lg:text-xs font-semibold text-white hover:bg-[var(--arm-brand-hover)] disabled:opacity-50"
            >
              Tomar chat
            </button>
          )}
          {estado !== "agente" && (
            <button
              type="button"
              disabled={pendiente}
              onClick={() =>
                startTransition(async () => {
                  try {
                    const r = await devolverConversacionPanel(conversacionId);
                    if (r?.ok) avisar({ ok: true, mensaje: r.ok });
                    else if (r?.error) avisar({ ok: false, mensaje: r.error });
                  } catch (err) {
                    unstable_rethrow(err);
                    avisar({ ok: false, mensaje: "No se pudo confirmar. Revise antes de repetir." });
                  }
                })
              }
              className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm lg:text-xs font-semibold text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] disabled:opacity-50"
            >
              Devolver al agente
            </button>
          )}

          <details className="relative">
            <summary className="flex min-h-11 lg:min-h-9 cursor-pointer list-none items-center rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm lg:text-xs font-medium text-[var(--arm-muted)] hover:bg-[var(--arm-bg)]">
              Más opciones
            </summary>
            <div className="absolute right-0 z-20 mt-1.5 w-60 rounded-xl border border-[var(--arm-border)] bg-white p-2 shadow-lg">
              <button
                type="button"
                disabled={pendiente}
                onClick={() => setConfirmarOlvidar(true)}
                className="flex min-h-11 w-full cursor-pointer items-center rounded-lg px-3 text-left text-sm font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] disabled:opacity-50"
              >
                Borrar memoria del cliente
              </button>
            </div>
          </details>
        </div>
      </div>

      <DialogoRevision
        revision={
          confirmarOlvidar
            ? {
                titulo: "¿Borrar la memoria de este cliente?",
                filas: [],
                consecuencia:
                  "El agente lo atenderá de cero: olvida lo conversado, sus datos guardados y el carrito pendiente. Los mensajes siguen visibles aquí y los pedidos del ARM no se tocan.",
                confirmar: "Borrar memoria",
                peligroso: true,
              }
            : null
        }
        pendiente={pendiente}
        alVolver={() => setConfirmarOlvidar(false)}
        alConfirmar={() => {
          startTransition(async () => {
            try {
              const r = await olvidarConversacionPanel(conversacionId);
              setConfirmarOlvidar(false);
              if (r?.ok) avisar({ ok: true, mensaje: r.ok });
              else if (r?.error) avisar({ ok: false, mensaje: r.error });
            } catch (err) {
              unstable_rethrow(err);
              setConfirmarOlvidar(false);
              avisar({ ok: false, mensaje: "No se pudo confirmar. Revise antes de repetir." });
            }
          });
        }}
      />

      {/* Historial de mensajes con desplazamiento propio */}
      <div
        ref={lista}
        onScroll={(e) => {
          const el = e.currentTarget;
          pegadoAbajo.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto rounded-2xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3.5 lg:max-h-[60vh]"
      >
        {mensajes.length === 0 && (
          <p className="text-center text-sm text-[var(--arm-muted)]">Sin mensajes registrados.</p>
        )}
        {mensajes.map((m) => (
          <div key={m.id} className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-base lg:text-sm ${ESTILO_BURBUJA[m.autor]}`}>
            <p className="mb-0.5 text-xs font-semibold opacity-80">
              {m.autorNombre ? `${ETIQUETA_AUTOR[m.autor]} (${m.autorNombre})` : ETIQUETA_AUTOR[m.autor]}
            </p>
            {m.mediaId && (
              <a
                href={`/api/panel/bandeja/media/${encodeURIComponent(m.mediaId)}`}
                target="_blank"
                rel="noreferrer"
                className="mb-1.5 block overflow-hidden rounded-lg border border-[var(--arm-border)]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/panel/bandeja/media/${encodeURIComponent(m.mediaId)}`}
                  alt="Foto enviada"
                  className="max-h-56 w-auto object-contain"
                />
              </a>
            )}
            <p className="whitespace-pre-wrap break-words">{m.texto}</p>
            <p className="mt-1 text-right text-xs opacity-70">
              {new Date(m.fecha).toLocaleString("es-BO", {
                dateStyle: "short",
                timeStyle: "short",
                timeZone: zona,
              })}
            </p>
          </div>
        ))}
      </div>

      {/* Caja de respuesta fija abajo, 1 línea hasta 5 */}
      {!ventana24hAbierta ? (
        <p className="rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] px-4 py-3 text-sm text-[var(--arm-pend-soft-ink)]">
          Pasaron más de 24 horas desde el último mensaje del cliente. Espere a que vuelva a escribir para responder.
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            enviar();
          }}
          className="flex shrink-0 items-end gap-2 rounded-xl border border-[var(--arm-border)] bg-white p-2.5"
          style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}
        >
          <textarea
            ref={areaRef}
            name="texto"
            rows={1}
            value={borrador}
            onChange={(e) => setBorrador(e.target.value)}
            onKeyDown={(e) => {
              const esTactil =
                typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
              if (e.key === "Enter" && !e.shiftKey && !esTactil) {
                e.preventDefault();
                enviar();
              }
            }}
            aria-label="Responder al cliente"
            placeholder="Escriba su respuesta…"
            className="min-h-11 max-h-32 flex-1 resize-none rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2.5 text-base leading-snug text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          />
          <button
            type="submit"
            disabled={pendiente || !borrador.trim()}
            className="min-h-11 shrink-0 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pendiente ? "Enviando…" : "Enviar"}
          </button>
        </form>
      )}
    </div>
  );
}
