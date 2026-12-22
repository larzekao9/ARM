"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import {
  devolverConversacionPanel,
  olvidarConversacionPanel,
  responderConversacionPanel,
  tomarConversacionPanel,
  type ResultadoAccionBandeja,
} from "@/controllers/conversaciones";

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
  cliente: "mr-auto bg-white border border-[var(--arm-border)] text-[#111917]",
  agente: "ml-auto bg-[#e6f3ef] text-[#0b5d4b]",
  persona: "ml-auto bg-sky-100 text-sky-950 border border-sky-200",
  sistema: "mx-auto bg-amber-50 text-amber-950 border border-amber-200 text-xs",
};

const ETIQUETA_AUTOR: Record<MensajeVista["autor"], string> = {
  cliente: "Cliente",
  agente: "Agente",
  persona: "Persona del equipo",
  sistema: "Aviso del sistema",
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
  // El agente cortó la charla por mensajes fuera de tema seguidos; «Devolver» la reabre.
  const cortada = estado === "pide_persona" && Boolean(motivo?.startsWith("molestia"));
  const [borrador, setBorrador] = useState("");
  const [aviso, setAviso] = useState<ResultadoAccionBandeja>(null);
  const [pendiente, startTransition] = useTransition();
  const lista = useRef<HTMLDivElement>(null);
  // ¿La persona está mirando el final? Si subió a leer algo viejo, un mensaje nuevo no la mueve.
  const pegadoAbajo = useRef(true);

  // Al abrir: el último mensaje a la vista, como en WhatsApp.
  useLayoutEffect(() => {
    const el = lista.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  // Al llegar mensajes nuevos (el panel se actualiza solo): baja si ya estaba abajo.
  const ultimo = mensajes.length ? mensajes[mensajes.length - 1].id : "";
  useEffect(() => {
    const el = lista.current;
    if (el && pegadoAbajo.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [ultimo, mensajes.length]);

  function enviar() {
    const limpio = borrador.trim();
    if (!limpio || pendiente) return;
    const fd = new FormData();
    fd.set("texto", limpio);
    startTransition(async () => {
      const res = await responderConversacionPanel(conversacionId, null, fd);
      setAviso(res);
      if (res?.ok) setBorrador("");
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Barra de control */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arm-border)] bg-white px-4 py-3 text-sm">
        <div className="flex items-center gap-2">
          <span className="font-medium">Estado:</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              cortada
                ? "bg-rose-100 text-rose-900"
                : estado === "pide_persona"
                ? "bg-amber-100 text-amber-900"
                : estado === "tomada"
                  ? "bg-sky-100 text-sky-900"
                  : "bg-emerald-100 text-emerald-900"
            }`}
          >
            {cortada
              ? "Cortada por molestar · el agente no responde por 24 h"
              : estado === "pide_persona"
              ? "Pide persona"
              : estado === "tomada"
                ? `Tomada${tomadaPor ? ` por ${tomadaPor}` : ""}`
                : "Atendida por el agente"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {estado !== "tomada" && (
            <button
              type="button"
              disabled={pendiente}
              onClick={() =>
                startTransition(async () => {
                  setAviso(await tomarConversacionPanel(conversacionId));
                })
              }
              className="rounded-lg bg-[#0b5d4b] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#094a3c] disabled:opacity-50"
            >
              Tomar conversación
            </button>
          )}
          {estado !== "agente" && (
            <button
              type="button"
              disabled={pendiente}
              onClick={() =>
                startTransition(async () => {
                  setAviso(await devolverConversacionPanel(conversacionId));
                })
              }
              className="rounded-lg border border-[var(--arm-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[#f2f5f3] disabled:opacity-50"
            >
              Devolver al agente
            </button>
          )}
          <button
            type="button"
            disabled={pendiente}
            onClick={() => {
              const ok = window.confirm(
                "¿Borrar la memoria de este cliente?\n\n" +
                  "El agente lo atenderá de cero: olvida lo conversado, sus datos guardados y el carrito pendiente. " +
                  "Los mensajes siguen visibles aquí y los pedidos del ARM no se tocan.",
              );
              if (!ok) return;
              startTransition(async () => {
                setAviso(await olvidarConversacionPanel(conversacionId));
              });
            }}
            className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            Borrar memoria del cliente
          </button>
        </div>
      </div>

      {aviso?.ok && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          {aviso.ok}
        </p>
      )}
      {aviso?.error && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
          {aviso.error}
        </p>
      )}

      {/* Historial de mensajes */}
      <div
        ref={lista}
        onScroll={(e) => {
          const el = e.currentTarget;
          pegadoAbajo.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex max-h-[58vh] flex-col gap-2.5 overflow-y-auto rounded-2xl border border-[var(--arm-border)] bg-[#f7f9f8] p-4"
      >
        {mensajes.length === 0 && (
          <p className="text-center text-xs text-[var(--arm-muted)]">Sin mensajes registrados.</p>
        )}
        {mensajes.map((m) => (
          <div key={m.id} className={`max-w-[82%] rounded-xl px-3.5 py-2.5 text-sm ${ESTILO_BURBUJA[m.autor]}`}>
            <p className="mb-0.5 text-[11px] font-semibold opacity-75">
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
            <p className="mt-1 text-right text-[10px] opacity-60">
              {new Date(m.fecha).toLocaleString("es-BO", {
                dateStyle: "short",
                timeStyle: "short",
                timeZone: "America/La_Paz",
              })}
            </p>
          </div>
        ))}
      </div>

      {/* Caja de respuesta (no se borra con router.refresh porque vive en estado local) */}
      {!ventana24hAbierta ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          Ventana de 24 h de WhatsApp cerrada: pasaron más de 24 horas desde el último mensaje del
          cliente. Espere a que vuelva a escribir para enviar texto libre.
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            enviar();
          }}
          className="flex flex-col gap-2 rounded-xl border border-[var(--arm-border)] bg-white p-3"
        >
          <textarea
            name="texto"
            rows={3}
            value={borrador}
            onChange={(e) => setBorrador(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                enviar();
              }
            }}
            placeholder="Escriba su respuesta para el cliente… (Enter envía, Shift+Enter salto de línea)"
            className="w-full resize-none rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm focus:border-[#0b5d4b] focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--arm-muted)]">
              Al responder se toma la conversación y el agente queda en silencio.
            </span>
            <button
              type="submit"
              disabled={pendiente || !borrador.trim()}
              className="rounded-lg bg-[#0b5d4b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094a3c] disabled:opacity-50"
            >
              {pendiente ? "Enviando…" : "Enviar"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
