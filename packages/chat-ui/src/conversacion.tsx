"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { CAPAS, type PasoTraza } from "@nova/comun/traza";
import { textoDeUbicacion } from "@nova/comun/ubicacion";

/** «¿Cómo decidió?»: las capas por las que pasó el mensaje, cuál respondió y qué hizo cada una (RF = requerimiento). */
function Traza({ pasos }: { pasos: PasoTraza[] }) {
  const quien = pasos.find((p) => p.estado === "respondio");
  const capaQuien = CAPAS.find((c) => c.id === quien?.capa);
  return (
    <details className="mt-1 max-w-[92%] rounded-lg bg-white/80 text-[11px] text-neutral-700 shadow-sm">
      <summary className="cursor-pointer select-none px-2 py-1 font-medium text-[#075e54]">
        🧭 ¿Cómo decidió? {capaQuien ? `· respondió: ${capaQuien.nombre}` : ""}
      </summary>
      <ol className="space-y-1 px-2 pb-2 pt-1">
        {CAPAS.map((c) => {
          const mios = pasos.filter((p) => p.capa === c.id);
          const resp = mios.some((p) => p.estado === "respondio");
          return (
            <li key={c.id} className={`rounded px-1.5 py-1 ${resp ? "bg-emerald-100" : mios.length ? "bg-neutral-100" : "opacity-45"}`}>
              <p className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  {resp ? "✅" : mios.length ? "●" : "○"} {c.nombre}
                </span>
                <span className="shrink-0 rounded bg-neutral-200 px-1 text-[10px] text-neutral-600">{c.rf}</span>
              </p>
              <p className="text-neutral-600">{mios.length ? mios.map((p) => p.detalle).join(" ") : `No intervino. ${c.que}`}</p>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

function nuevoId() {
  return crypto.randomUUID();
}

/** **negrita** → <strong>; el resto, texto plano (los mensajes de WhatsApp no son markdown completo). */
const MARCA_QR = "[[QR_PAGO]]";

function Texto({ texto, qrSrc }: { texto: string; qrSrc?: string }) {
  const trozos = texto.split(MARCA_QR);
  return (
    <>
      {trozos.map((trozo, k) => (
        <span key={k}>
          {trozo.split(/(\*\*[^*]+\*\*)/g).map((t, i) =>
            t.startsWith("**") && t.endsWith("**") ? <strong key={i}>{t.slice(2, -2)}</strong> : <span key={i}>{t}</span>,
          )}
          {k < trozos.length - 1 && qrSrc && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qrSrc} alt="QR para pagar" className="my-2 block h-52 w-52 rounded-lg bg-white object-contain p-1" onError={(e) => { e.currentTarget.style.display = "none"; }} />
          )}
        </span>
      ))}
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

/** Cliente ya identificado (registrado con teléfono): la sesión la fija quien lo registró, `extra` viaja en cada petición y el botón de la cabecera cambia de cliente. */
export type IdentidadChat = {
  sessionId: string;
  extra: Record<string, string>;
  textoBoton: string;
  onCambiar: () => void;
  /** Datos para el botón «Comprobante de prueba» (solo en el chat de pruebas): quién paga y a quién. */
  comprobante?: { remitente: string; destinatario: string; cuenta?: string };
};

/** Dibuja un comprobante de pago de PRUEBA (imagen PNG) con el nombre del cliente y el monto que él elige. */
async function generarComprobantePrueba(d: { remitente: string; destinatario: string; cuenta?: string; monto: number }): Promise<File> {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 900;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#075e54";
  g.fillRect(0, 0, c.width, 110);
  g.fillStyle = "#ffffff";
  g.font = "bold 30px sans-serif";
  g.fillText("Comprobante de pago", 32, 52);
  g.font = "18px sans-serif";
  g.fillText("COMPROBANTE DE PRUEBA · sin valor real", 32, 84);
  const ahora = new Date();
  const fecha = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, "0")}-${String(ahora.getDate()).padStart(2, "0")}`;
  const hora = `${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}`;
  const operacion = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  g.fillStyle = "#075e54";
  g.font = "bold 46px sans-serif";
  g.fillText(`Bs ${d.monto.toFixed(2)}`, 32, 200);
  g.fillStyle = "#111";
  const filas: Array<[string, string]> = [
    ["Estado", "Transferencia exitosa"],
    ["Fecha", `${fecha} ${hora}`],
    ["Nº de operación", operacion],
    ["Monto", `Bs ${d.monto.toFixed(2)}`],
    ["Remitente", d.remitente],
    ["Destinatario", d.destinatario],
    ...(d.cuenta ? ([["Cuenta destino", d.cuenta]] as Array<[string, string]>) : []),
  ];
  let y = 270;
  for (const [k, v] of filas) {
    g.fillStyle = "#6b7280";
    g.font = "18px sans-serif";
    g.fillText(k, 32, y);
    g.fillStyle = "#111";
    g.font = "bold 22px sans-serif";
    g.fillText(v.slice(0, 40), 32, y + 30);
    g.strokeStyle = "#e5e7eb";
    g.beginPath();
    g.moveTo(32, y + 48);
    g.lineTo(608, y + 48);
    g.stroke();
    y += 90;
  }
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b as Blob), "image/png"));
  return new File([blob], `comprobante-prueba-${operacion}.png`, { type: "image/png" });
}

type OpcionesVista = { verTraza?: boolean; enlaceNegocio?: string; /** Cada visita nueva (pestaña nueva) empieza una conversación nueva; al recargar se conserva. */ conversacionPorVisita?: boolean };

function Chat({ sessionId, onNueva, endpoint, titulo, subtitulo, ejemplo, verTraza, enlaceNegocio, extra, comprobante, textoBoton = "Nueva conversación" }: { sessionId: string; onNueva: () => void; endpoint: string; titulo: string; subtitulo: string; ejemplo: string; extra?: Record<string, string>; comprobante?: IdentidadChat["comprobante"]; textoBoton?: string } & OpcionesVista) {
  const [entrada, setEntrada] = useState("");
  const [ultimoTexto, setUltimoTexto] = useState("");
  const archivoRef = useRef<HTMLInputElement>(null);
  const galeriaRef = useRef<HTMLInputElement>(null);
  const [menuAdjuntos, setMenuAdjuntos] = useState(false);
  const [menuComprobante, setMenuComprobante] = useState(false);
  const [montoComprobante, setMontoComprobante] = useState("");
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
          body: { id, trigger, messages: messages.slice(-1), sessionId, ...extra },
        }),
      }),
    [sessionId, endpoint, extra],
  );

  const { messages, sendMessage, setMessages, status, error } = useChat({ transport });
  const ocupado = status === "submitted" || status === "streaming";

  useEffect(() => {
    fetch(`${endpoint}?${new URLSearchParams({ sessionId, ...extra })}`)
      .then((r) => r.json())
      .then((m) => Array.isArray(m) && m.length && setMessages(m))
      .catch(() => {});
  }, [sessionId, endpoint, extra, setMessages]);

  useEffect(() => {
    fin.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  function adjuntar(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0 || ocupado) return;
    sendMessage({ files });
    e.target.value = "";
  }

  async function enviarComprobantePrueba(e: React.FormEvent) {
    e.preventDefault();
    const monto = Number(montoComprobante.replace(",", "."));
    if (!comprobante || !Number.isFinite(monto) || monto <= 0 || monto > 1_000_000 || ocupado) return setAviso("Escriba un monto válido (ej. 493.50).");
    const archivo = await generarComprobantePrueba({ ...comprobante, monto });
    const dt = new DataTransfer();
    dt.items.add(archivo);
    sendMessage({ files: dt.files });
    setMenuComprobante(false);
    setMontoComprobante("");
  }

  // Pegar (Ctrl/Cmd+V) o arrastrar una imagen, PDF o audio al chat: se envía igual que con el clip.
  const TIPOS = /^(application\/pdf|image\/(png|jpeg|webp)|audio\/(ogg|mpeg|mp4|wav|webm))$/;
  function enviarArchivos(lista: FileList | null | undefined): boolean {
    if (!lista || lista.length === 0 || ocupado) return false;
    const validos = Array.from(lista).filter((f) => TIPOS.test(f.type));
    if (validos.length === 0) { setAviso("Ese tipo de archivo no se puede enviar (use imagen PNG/JPG/WebP, PDF o audio)."); return true; }
    const dt = new DataTransfer();
    validos.forEach((f) => dt.items.add(f));
    sendMessage({ files: dt.files });
    return true;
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
    setUltimoTexto(texto);
    sendMessage({ text: texto });
    setEntrada("");
  }

  // Ubicación GPS: igual que en WhatsApp, se comparte con un toque. Llega como un enlace de mapa que Nova entiende como cualquier otro.
  function compartirUbicacion() {
    if (ocupado) return;
    setAviso("");
    if (!navigator.geolocation) return setAviso("Este navegador no permite compartir la ubicación. Pegue un enlace de Google Maps o escriba su dirección.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const t = textoDeUbicacion(pos.coords.latitude, pos.coords.longitude);
        if (!t) return setAviso("No pude leer su ubicación. Pegue un enlace de Google Maps o escriba su dirección.");
        setUltimoTexto(t);
        sendMessage({ text: t });
      },
      () => setAviso("No pude obtener su ubicación: permita el acceso en el navegador, o pegue un enlace de Google Maps."),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function reintentar() {
    if (ocupado) return;
    const texto = ultimoTexto.trim() || entrada.trim();
    if (!texto) return;
    sendMessage({ text: texto });
    setEntrada("");
  }

  return (
    <div
      className="mx-auto flex h-dvh max-w-xl flex-col bg-[#efeae2] shadow-lg"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { if (e.dataTransfer.files.length > 0) { e.preventDefault(); enviarArchivos(e.dataTransfer.files); } }}
    >
      <header className="flex items-center justify-between bg-[#075e54] px-4 py-3 text-white">
        <div>
          <p className="font-semibold">{titulo}</p>
          <p className="text-xs text-emerald-100">{ocupado ? "escribiendo…" : subtitulo}</p>
        </div>
        <div className="flex items-center gap-2">
          {enlaceNegocio && (
            <a href={enlaceNegocio} target="_blank" rel="noreferrer" className="rounded bg-white/15 px-3 py-1 text-xs hover:bg-white/25">
              ⚙ Ver negocio
            </a>
          )}
          <button onClick={onNueva} className="rounded bg-white/15 px-3 py-1 text-xs hover:bg-white/25">
            {textoBoton}
          </button>
        </div>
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
          const traza = verTraza && !mio ? ((m.parts.find((p) => p.type === "data-traza") as { data?: PasoTraza[] } | undefined)?.data ?? null) : null;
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
                  <Texto texto={texto} qrSrc={extra?.tenantId ? `${endpoint}/qr?${new URLSearchParams({ tenantId: extra.tenantId })}` : undefined} />
                </div>
              )}
              {traza && traza.length > 0 && <Traza pasos={traza} />}
            </div>
          );
        })}
        {ocupado && (
          <div className="flex items-start">
            <div className="rounded-lg bg-white px-3 py-2 text-xs text-neutral-500 shadow-sm animate-pulse">
              Escribiendo…
            </div>
          </div>
        )}
        {error && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900 shadow-sm">
            <span>Estamos con mucha demanda en este momento. ¿Puede repetir en unos segundos?</span>
            {ultimoTexto && (
              <button
                type="button"
                onClick={reintentar}
                disabled={ocupado}
                className="shrink-0 rounded bg-[#075e54] px-2.5 py-1 font-medium text-white hover:bg-[#064e46] disabled:opacity-40"
              >
                Reintentar
              </button>
            )}
          </div>
        )}
        <div ref={fin} />
      </main>

      <form onSubmit={enviar} className="flex gap-2 bg-[#f0f2f5] p-2">
        <input ref={archivoRef} type="file" accept="application/pdf,audio/ogg,audio/mpeg,audio/mp4,audio/wav,audio/webm" onChange={(e) => { setMenuAdjuntos(false); adjuntar(e); }} className="hidden" />
        <input ref={galeriaRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { setMenuAdjuntos(false); adjuntar(e); }} className="hidden" />
        <div className="relative">
          <button type="button" onClick={() => setMenuAdjuntos((v) => !v)} disabled={ocupado} aria-expanded={menuAdjuntos} title="Adjuntar una foto, un PDF o un audio" className="rounded-full bg-white px-3 py-2 text-lg disabled:opacity-40">
            📎
          </button>
          {menuAdjuntos && (
            <div className="absolute bottom-12 left-0 z-10 w-52 overflow-hidden rounded-xl bg-white text-sm text-neutral-800 shadow-lg ring-1 ring-black/5">
              <button type="button" onClick={() => galeriaRef.current?.click()} className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-neutral-100">
                🖼️ Foto o galería
              </button>
              <button type="button" onClick={() => archivoRef.current?.click()} className="flex w-full items-center gap-2 border-t border-neutral-100 px-4 py-3 text-left hover:bg-neutral-100">
                📄 Archivo (PDF o audio)
              </button>
            </div>
          )}
        </div>
        {comprobante && (
          <div className="relative">
            <button type="button" onClick={() => setMenuComprobante((v) => !v)} disabled={ocupado} aria-expanded={menuComprobante} title="Generar un comprobante de pago de prueba" className="rounded-full bg-white px-3 py-2 text-lg disabled:opacity-40">
              🧾
            </button>
            {menuComprobante && (
              <div className="absolute bottom-12 left-0 z-10 w-64 space-y-2 rounded-xl bg-white p-3 text-sm text-neutral-800 shadow-lg ring-1 ring-black/5">
                <p className="font-medium">Comprobante de prueba</p>
                <p className="text-xs text-neutral-500">A nombre de <b>{comprobante.remitente}</b>. Escriba el monto y se envía al chat como una captura de pago.</p>
                <input value={montoComprobante} onChange={(e) => setMontoComprobante(e.target.value)} inputMode="decimal" placeholder="Monto en Bs (ej. 493)" className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
                <button type="button" onClick={enviarComprobantePrueba} className="w-full rounded-lg bg-[#075e54] px-3 py-2 font-medium text-white">Generar y enviar</button>
              </div>
            )}
          </div>
        )}
        <button type="button" onClick={compartirUbicacion} disabled={ocupado} title="Compartir mi ubicación (GPS)" className="rounded-full bg-white px-3 py-2 text-lg disabled:opacity-40">
          📍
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
          onPaste={(e) => { if (e.clipboardData.files.length > 0 && enviarArchivos(e.clipboardData.files)) e.preventDefault(); }}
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

export default function Conversacion({ endpoint, titulo, subtitulo, claveSesion, ejemplo = "¿Qué productos tienen?", verTraza, enlaceNegocio, conversacionPorVisita, identidad }: { endpoint: string; titulo: string; subtitulo: string; claveSesion: string; ejemplo?: string; identidad?: IdentidadChat } & OpcionesVista) {
  const almacen = () => (conversacionPorVisita ? sessionStorage : localStorage);
  const [sessionId, setSessionId] = useState<string | null>(null);

  useEffect(() => {
    const guardado = almacen().getItem(claveSesion);
    const id = guardado ?? nuevoId();
    if (!guardado) almacen().setItem(claveSesion, id);
    setSessionId(id);
  }, [claveSesion]);

  if (identidad) {
    return <Chat key={identidad.sessionId} sessionId={identidad.sessionId} extra={identidad.extra} comprobante={identidad.comprobante} textoBoton={identidad.textoBoton} onNueva={identidad.onCambiar} endpoint={endpoint} titulo={titulo} subtitulo={subtitulo} ejemplo={ejemplo} verTraza={verTraza} enlaceNegocio={enlaceNegocio} />;
  }
  if (!sessionId) return null;
  return (
    <Chat
      key={sessionId}
      sessionId={sessionId}
      endpoint={endpoint}
      titulo={titulo}
      subtitulo={subtitulo}
      ejemplo={ejemplo}
      verTraza={verTraza}
      enlaceNegocio={enlaceNegocio}
      onNueva={() => {
        const id = nuevoId();
        almacen().setItem(claveSesion, id);
        setSessionId(id);
      }}
    />
  );
}
