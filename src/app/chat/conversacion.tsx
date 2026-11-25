"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";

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

function aDataUrl(blob: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => mal(r.error);
    r.readAsDataURL(blob);
  });
}

function Chat({ sessionId, onNueva, endpoint, titulo, subtitulo, ejemplo }: { sessionId: string; onNueva: () => void; endpoint: string; titulo: string; subtitulo: string; ejemplo: string }) {
  const [entrada, setEntrada] = useState("");
  const archivoRef = useRef<HTMLInputElement>(null);
  const fin = useRef<HTMLDivElement>(null);
  const [grabando, setGrabando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [aviso, setAviso] = useState("");
  const grabadora = useRef<MediaRecorder | null>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: endpoint,
        // La memoria de Mastra ya guarda el historial: solo se envía el mensaje nuevo.
        prepareSendMessagesRequest: ({ messages, id, trigger }) => ({
          body: { id, trigger, messages: messages.slice(-1), sessionId },
        }),
      }),
    [sessionId, endpoint],
  );

  const { messages, sendMessage, setMessages, status, error } = useChat({ transport });
  const ocupado = status === "submitted" || status === "streaming";

  useEffect(() => {
    fetch(`${endpoint}?sessionId=${sessionId}`)
      .then((r) => r.json())
      .then((m) => Array.isArray(m) && m.length && setMessages(m))
      .catch(() => {});
  }, [sessionId, endpoint, setMessages]);

  useEffect(() => {
    fin.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  function adjuntar(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0 || ocupado) return;
    sendMessage({ files });
    e.target.value = "";
  }

  // Nota de voz: se graba con el micrófono del navegador y se envía igual que un audio de WhatsApp.
  useEffect(() => {
    if (!grabando) return;
    const t = setInterval(() => setSegundos((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [grabando]);

  async function alternarGrabacion(cancelar = false) {
    if (grabando) {
      if (cancelar) grabadora.current?.stream.getTracks().forEach((t) => t.stop());
      grabadora.current && ((grabadora.current as MediaRecorder & { cancelada?: boolean }).cancelada = cancelar);
      grabadora.current?.stop();
      return;
    }
    setAviso("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream) as MediaRecorder & { cancelada?: boolean };
      const trozos: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && trozos.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setGrabando(false);
        const blob = new Blob(trozos, { type: mr.mimeType || "audio/webm" });
        if (mr.cancelada || blob.size < 1500) return;
        sendMessage({ files: [{ type: "file", mediaType: blob.type.split(";")[0], url: await aDataUrl(blob), filename: "nota-de-voz" }] });
      };
      mr.start();
      grabadora.current = mr;
      setSegundos(0);
      setGrabando(true);
    } catch {
      setAviso("No pude usar el micrófono: permita el acceso en el navegador.");
    }
  }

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
          <p className="font-semibold">{titulo}</p>
          <p className="text-xs text-emerald-100">{ocupado ? "escribiendo…" : subtitulo}</p>
        </div>
        <button onClick={onNueva} className="rounded bg-white/15 px-3 py-1 text-xs hover:bg-white/25">
          Nueva conversación
        </button>
      </header>

      <main className="flex-1 space-y-2 overflow-y-auto p-3">
        {messages.length === 0 && (
          <p className="mx-auto mt-8 max-w-xs rounded-lg bg-white/70 p-3 text-center text-sm text-neutral-600">
            Escriba como si fuera un cliente. Ej.: «{ejemplo}»
          </p>
        )}
        {messages.map((m) => {
          const mio = m.role === "user";
          const herramientas = m.parts.filter((p) => p.type.startsWith("tool-")).map((p) => p.type.replace("tool-", ""));
          const imagenes = m.parts.filter((p) => p.type === "file" && "url" in p && p.mediaType?.startsWith("image/"));
          const audios = m.parts.filter((p) => p.type === "file" && "url" in p && p.mediaType?.startsWith("audio/"));
          const documentos = m.parts.filter((p) => p.type === "file" && p.mediaType === "application/pdf");
          const texto = m.parts.filter((p) => p.type === "text").map((p) => ("text" in p ? p.text : "")).join("");
          return (
            <div key={m.id} className={`flex flex-col ${mio ? "items-end" : "items-start"}`}>
              {!mio && herramientas.length > 0 && (
                <p className="mb-0.5 px-1 text-[10px] text-neutral-500">🔧 {[...new Set(herramientas)].join(" · ")}</p>
              )}
              {imagenes.map((p, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={(p as { url: string }).url} alt="Imagen enviada" className="mb-1 max-h-56 max-w-[70%] rounded-lg shadow-sm" />
              ))}
              {audios.map((p, i) => (
                <audio key={i} controls src={(p as { url: string }).url} className="mb-1 max-w-[80%]" />
              ))}
              {documentos.map((p, i) => (
                <div key={i} className="mb-1 max-w-[80%] rounded-lg bg-[#d9fdd3] px-3 py-2 text-sm text-neutral-900 shadow-sm">
                  📄 {(p as { filename?: string }).filename ?? "documento.pdf"}
                </div>
              ))}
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
        <input ref={archivoRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp,audio/ogg,audio/mpeg,audio/mp4,audio/wav,audio/webm" onChange={adjuntar} className="hidden" />
        <button type="button" onClick={() => archivoRef.current?.click()} disabled={ocupado} title="Adjuntar una imagen (comprobante o foto de un producto), un PDF o un audio" className="rounded-full bg-white px-3 py-2 text-lg disabled:opacity-40">
          📎
        </button>
        {grabando ? (
          <>
            <button type="button" onClick={() => alternarGrabacion(true)} title="Cancelar la grabación" className="rounded-full bg-white px-3 py-2 text-lg">🗑️</button>
            <p className="flex-1 animate-pulse rounded-full bg-white px-4 py-2 text-sm text-red-600">● Grabando… {Math.floor(segundos / 60)}:{String(segundos % 60).padStart(2, "0")}</p>
            <button type="button" onClick={() => alternarGrabacion()} className="rounded-full bg-[#075e54] px-5 py-2 text-sm font-medium text-white">Enviar nota</button>
          </>
        ) : (
          <>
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
        <button type="button" onClick={() => alternarGrabacion()} disabled={ocupado} title="Grabar una nota de voz" className="rounded-full bg-white px-3 py-2 text-lg disabled:opacity-40">🎤</button>
          </>
        )}
      </form>
      {aviso && <p className="bg-red-100 px-3 py-1 text-xs text-red-700">{aviso}</p>}
    </div>
  );
}

export default function Conversacion({ endpoint, titulo, subtitulo, claveSesion, ejemplo = "¿Qué productos tienen?" }: { endpoint: string; titulo: string; subtitulo: string; claveSesion: string; ejemplo?: string }) {
  const [sessionId, setSessionId] = useState<string | null>(null);

  useEffect(() => {
    const guardado = localStorage.getItem(claveSesion);
    const id = guardado ?? nuevoId();
    if (!guardado) localStorage.setItem(claveSesion, id);
    setSessionId(id);
  }, [claveSesion]);

  if (!sessionId) return null;
  return (
    <Chat
      key={sessionId}
      sessionId={sessionId}
      endpoint={endpoint}
      titulo={titulo}
      subtitulo={subtitulo}
      ejemplo={ejemplo}
      onNueva={() => {
        const id = nuevoId();
        localStorage.setItem(claveSesion, id);
        setSessionId(id);
      }}
    />
  );
}
