"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";

const CLAVE = "nova-chat-session";

function nuevoId() {
  return crypto.randomUUID();
}

/** **negrita** → <strong>; el resto, texto plano (los mensajes de WhatsApp no son markdown completo). */
function Texto({ texto }: { texto: string }) {
  return (
    <>
      {texto.split(/(\*\*[^*]+\*\*)/g).map((t, i) =>
        t.startsWith("**") && t.endsWith("**") ? <strong key={i}>{t.slice(2, -2)}</strong> : <span key={i}>{t}</span>,
      )}
    </>
  );
}

function Chat({ sessionId, onNueva }: { sessionId: string; onNueva: () => void }) {
  const [entrada, setEntrada] = useState("");
  const fin = useRef<HTMLDivElement>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        // La memoria de Mastra ya guarda el historial: solo se envía el mensaje nuevo.
        prepareSendMessagesRequest: ({ messages, id, trigger }) => ({
          body: { id, trigger, messages: messages.slice(-1), sessionId },
        }),
      }),
    [sessionId],
  );

  const { messages, sendMessage, setMessages, status, error } = useChat({ transport });
  const ocupado = status === "submitted" || status === "streaming";

  useEffect(() => {
    fetch(`/api/chat?sessionId=${sessionId}`)
      .then((r) => r.json())
      .then((m) => Array.isArray(m) && m.length && setMessages(m))
      .catch(() => {});
  }, [sessionId, setMessages]);

  useEffect(() => {
    fin.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    const texto = entrada.trim();
    if (!texto || ocupado) return;
    sendMessage({ text: texto });
    setEntrada("");
  }

  return (
    <div className="mx-auto flex h-dvh max-w-xl flex-col bg-[#efeae2] shadow-lg">
      <header className="flex items-center justify-between bg-[#075e54] px-4 py-3 text-white">
        <div>
          <p className="font-semibold">Nova · Ferretería El Tornillo Feliz</p>
          <p className="text-xs text-emerald-100">{ocupado ? "escribiendo…" : "chat de prueba (datos de ejemplo)"}</p>
        </div>
        <button onClick={onNueva} className="rounded bg-white/15 px-3 py-1 text-xs hover:bg-white/25">
          Nueva conversación
        </button>
      </header>

      <main className="flex-1 space-y-2 overflow-y-auto p-3">
        {messages.length === 0 && (
          <p className="mx-auto mt-8 max-w-xs rounded-lg bg-white/70 p-3 text-center text-sm text-neutral-600">
            Escribe como si fueras un cliente. Ej.: «¿Tienen rotomartillos?»
          </p>
        )}
        {messages.map((m) => {
          const mio = m.role === "user";
          const herramientas = m.parts.filter((p) => p.type.startsWith("tool-")).map((p) => p.type.replace("tool-", ""));
          const texto = m.parts.filter((p) => p.type === "text").map((p) => ("text" in p ? p.text : "")).join("");
          return (
            <div key={m.id} className={`flex flex-col ${mio ? "items-end" : "items-start"}`}>
              {!mio && herramientas.length > 0 && (
                <p className="mb-0.5 px-1 text-[10px] text-neutral-500">🔧 {[...new Set(herramientas)].join(" · ")}</p>
              )}
              {texto && (
                <div className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm text-neutral-900 shadow-sm ${mio ? "bg-[#d9fdd3]" : "bg-white"}`}>
                  <Texto texto={texto} />
                </div>
              )}
            </div>
          );
        })}
        {error && <p className="rounded bg-red-100 p-2 text-xs text-red-700">Error: {error.message}. ¿Está corriendo Ollama?</p>}
        <div ref={fin} />
      </main>

      <form onSubmit={enviar} className="flex gap-2 bg-[#f0f2f5] p-2">
        <input
          value={entrada}
          onChange={(e) => setEntrada(e.target.value)}
          placeholder="Escribe un mensaje"
          className="flex-1 rounded-full bg-white px-4 py-2 text-sm text-neutral-900 outline-none"
          autoFocus
        />
        <button
          type="submit"
          disabled={ocupado || !entrada.trim()}
          className="rounded-full bg-[#075e54] px-5 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          Enviar
        </button>
      </form>
    </div>
  );
}

export default function PaginaChat() {
  const [sessionId, setSessionId] = useState<string | null>(null);

  useEffect(() => {
    const guardado = localStorage.getItem(CLAVE);
    const id = guardado ?? nuevoId();
    if (!guardado) localStorage.setItem(CLAVE, id);
    setSessionId(id);
  }, []);

  if (!sessionId) return null;
  return (
    <Chat
      key={sessionId}
      sessionId={sessionId}
      onNueva={() => {
        const id = nuevoId();
        localStorage.setItem(CLAVE, id);
        setSessionId(id);
      }}
    />
  );
}
