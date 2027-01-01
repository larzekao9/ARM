"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import {
  apagarAgentePanel,
  consultarEstadoAgentePanel,
  encenderAgentePanel,
  guardarConfigAgentePanel,
  iniciarConexionWhatsappPanel,
  probarAgentePanel,
  type ResultadoMiAgente,
} from "@/controllers/mi-agente";
import type { EstadoPantallaAgente } from "@/casos-de-uso/mi-agente";

const campo =
  "mt-1 min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";
const btnPrim =
  "min-h-11 cursor-pointer rounded-xl bg-[var(--arm-brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] disabled:opacity-50";
const btnSec =
  "min-h-11 cursor-pointer rounded-xl border border-[var(--arm-control)] bg-white px-4 py-2 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] disabled:opacity-50";

type MsgPrueba = { role: "user" | "assistant"; content: string; botones?: string[]; imagenUrl?: string | null };

const EJEMPLOS_PRUEBA = [
  "Hola, ¿qué productos tienen?",
  "¿Cuánto cuesta y tienen en stock?",
  "¿Cuál es su horario de atención?",
];

export function VistaMiAgente({
  estadoInicial,
  agenteInicial,
  probado,
  tieneHorario,
  conversacionesMes,
  maxConversaciones,
  soporteWhatsapp,
  regresoMeta,
  soloLectura,
  ultimaHoraEstado,
}: {
  estadoInicial: EstadoPantallaAgente;
  agenteInicial: {
    nombre: string;
    trato: "usted" | "tu";
    atiende: "siempre" | "fuera_de_horario";
    indicaciones: string;
  };
  probado: boolean;
  tieneHorario: boolean;
  conversacionesMes: number | null;
  maxConversaciones: number;
  soporteWhatsapp: string;
  regresoMeta: boolean;
  soloLectura: boolean;
  ultimaHoraEstado: string | null;
}) {
  const [estadoForm, accionGuardar, guardando] = useActionState(guardarConfigAgentePanel, null);
  const [nombre, setNombre] = useState(agenteInicial.nombre);
  const [trato, setTrato] = useState<"usted" | "tu">(agenteInicial.trato);
  const [atiende, setAtiende] = useState<"siempre" | "fuera_de_horario">(agenteInicial.atiende);
  const [indicaciones, setIndicaciones] = useState(agenteInicial.indicaciones);

  const [avisoAccion, setAvisoAccion] = useState<ResultadoMiAgente>(null);
  const [modalMeta, setModalMeta] = useState(false);
  const [confirmarEncender, setConfirmarEncender] = useState(false);
  const [confirmarApagar, setConfirmarApagar] = useState(false);
  const [yaProbado, setYaProbado] = useState(probado);
  const router = useRouter();
  const [estadoVivo, setEstadoVivo] = useState(estadoInicial);
  // Al encender, apagar o revisar, el servidor manda el estado nuevo: la frase y el botón lo siguen.
  const [estadoServidor, setEstadoServidor] = useState(estadoInicial);
  if (estadoServidor.tipo !== estadoInicial.tipo || estadoServidor.frase !== estadoInicial.frase) {
    setEstadoServidor(estadoInicial);
    setEstadoVivo(estadoInicial);
  }
  const [horaEstado, setHoraEstado] = useState<string | null>(ultimaHoraEstado);
  const [revisando, setRevisando] = useState(false);

  // Chat de prueba
  const [msgs, setMsgs] = useState<MsgPrueba[]>([]);
  const [estadoChat, setEstadoChat] = useState<Record<string, unknown>>({});
  const [entrada, setEntrada] = useState("");
  const [escribiendo, setEscribiendo] = useState(false);
  const [errorPrueba, setErrorPrueba] = useState<string | null>(null);

  // Si volvió de Meta (?whatsapp=listo), consultar cada 5 s por hasta 2 minutos (ignorar phone_number_id de la URL)
  useEffect(() => {
    if (!regresoMeta || estadoVivo.tipo === "listo" || estadoVivo.tipo === "encendido") return;
    let activos = true;
    let vueltas = 0;
    const id = setInterval(async () => {
      vueltas++;
      if (!activos || vueltas > 24) {
        clearInterval(id);
        return;
      }
      const r = await consultarEstadoAgentePanel();
      if (r.ok && activos) {
        setHoraEstado(r.hora);
        if (r.datos.canal.estado === "conectado") {
          router.refresh();
          clearInterval(id);
        }
      }
    }, 5_000);
    return () => {
      activos = false;
      clearInterval(id);
    };
  }, [regresoMeta, estadoVivo.tipo, router]);

  async function revisarAhora() {
    setRevisando(true);
    const r = await consultarEstadoAgentePanel();
    setRevisando(false);
    if (!r.ok) {
      setAvisoAccion({ error: r.error });
      return;
    }
    setHoraEstado(r.hora);
    router.refresh();
    if (r.datos.canal.estado === "conectado") {
      setAvisoAccion({ ok: "WhatsApp conectado." });
    } else {
      setAvisoAccion({ ok: `Estado actual: ${r.datos.canal.estado}.` });
    }
  }

  async function continuarAMeta() {
    const r = await iniciarConexionWhatsappPanel();
    if (!r) return;
    if (r.enlace) {
      window.location.href = r.enlace;
    } else {
      setAvisoAccion(r);
      setModalMeta(false);
    }
  }

  async function confirmarYEncender() {
    setConfirmarEncender(false);
    const r = await encenderAgentePanel();
    setAvisoAccion(r);
  }

  async function confirmarYApagar() {
    setConfirmarApagar(false);
    const r = await apagarAgentePanel();
    setAvisoAccion(r);
  }

  async function enviarPrueba(textoDirecto?: string) {
    const txt = (textoDirecto ?? entrada).trim();
    if (!txt || escribiendo) return;
    setEntrada("");
    setErrorPrueba(null);
    const historial = msgs.map((m) => ({ role: m.role, content: m.content }));
    setMsgs((prev) => [...prev, { role: "user", content: txt }]);
    setEscribiendo(true);
    const res = await probarAgentePanel({
      texto: txt,
      historial,
      estado: estadoChat,
      agente: { nombre, trato, atiende, indicaciones },
    });
    setEscribiendo(false);
    if (!res.ok) {
      setErrorPrueba(res.error);
      return;
    }
    setYaProbado(true);
    setEstadoChat(res.estado);
    setMsgs((prev) => [
      ...prev,
      { role: "assistant", content: res.texto, botones: res.botones, imagenUrl: res.imagenUrl },
    ]);
  }

  const porcentajeUso =
    conversacionesMes !== null && maxConversaciones > 0
      ? Math.round((conversacionesMes / maxConversaciones) * 100)
      : null;

  return (
    <div className="space-y-5">
      {/* 1. Estado arriba: una frase y una acción principal */}
      <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-base font-semibold text-[var(--arm-ink)]">{estadoVivo.frase}</p>
            {horaEstado && (
              <p className="text-xs text-[var(--arm-muted)]">
                Última comprobación: {new Date(horaEstado).toLocaleTimeString("es-BO", { hour: "2-digit", minute: "2-digit" })}
              </p>
            )}
          </div>
          <div>
            {estadoVivo.tipo === "faltan_productos" && (
              <Link href="/panel/catalogo" className={`inline-flex items-center ${btnPrim}`}>
                {estadoVivo.boton}
              </Link>
            )}
            {(estadoVivo.tipo === "sin_whatsapp" || estadoVivo.tipo === "con_falla") && (
              <button type="button" disabled={soloLectura} onClick={() => setModalMeta(true)} className={btnPrim}>
                {estadoVivo.boton}
              </button>
            )}
            {(estadoVivo.tipo === "conectando" || estadoVivo.tipo === "sin_datos") && (
              <button type="button" disabled={revisando} onClick={revisarAhora} className={btnPrim}>
                {revisando ? "Revisando…" : estadoVivo.boton}
              </button>
            )}
            {estadoVivo.tipo === "listo" && (
              <button
                type="button"
                disabled={soloLectura}
                onClick={() => (yaProbado ? confirmarYEncender() : setConfirmarEncender(true))}
                className={btnPrim}
              >
                {yaProbado ? "Encender" : "Encender sin probar"}
              </button>
            )}
            {estadoVivo.tipo === "encendido" && (
              <button type="button" disabled={soloLectura} onClick={() => setConfirmarApagar(true)} className={btnSec}>
                Apagar
              </button>
            )}
            {estadoVivo.tipo === "suspendido" && soporteWhatsapp && (
              <a
                href={`https://wa.me/${soporteWhatsapp}?text=${encodeURIComponent("Hola, necesito ayuda con mi servicio suspendido.")}`}
                target="_blank"
                rel="noreferrer"
                className={`inline-flex items-center ${btnPrim}`}
              >
                {estadoVivo.boton}
              </a>
            )}
          </div>
        </div>

        {confirmarEncender && (
          <div className="mt-4 rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] p-4 text-sm space-y-2">
            <p>Todavía no probó cómo responde su agente. ¿Desea encenderlo igual?</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={confirmarYEncender} className={btnPrim}>
                Sí, encender
              </button>
              <button type="button" onClick={() => setConfirmarEncender(false)} className={btnSec}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {confirmarApagar && (
          <div className="mt-4 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-4 text-sm space-y-2">
            <p>Si apaga el agente, dejará de responder automáticamente. Los mensajes seguirán llegando a Chats.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={confirmarYApagar} className={btnPrim}>
                Sí, apagar
              </button>
              <button type="button" onClick={() => setConfirmarApagar(false)} className={btnSec}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {modalMeta && (
          <div className="mt-4 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-4 text-sm space-y-3">
            <p className="font-semibold">Antes de conectar su WhatsApp</p>
            <p className="text-[var(--arm-muted)]">
              Se abrirá una página de WhatsApp. Necesita su cuenta de Facebook. Puede seguir usando la aplicación en su celular. No leemos sus chats anteriores. WhatsApp le puede cobrar por mensajes: ese pago es directo entre usted y Meta.
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={continuarAMeta} className={btnPrim}>
                Continuar
              </button>
              {soporteWhatsapp ? (
                <a
                  href={`https://wa.me/${soporteWhatsapp}?text=${encodeURIComponent("Hola, prefiero que me ayuden a conectar mi WhatsApp.")}`}
                  target="_blank"
                  rel="noreferrer"
                  className={`inline-flex items-center ${btnSec}`}
                >
                  Prefiero que me ayuden
                </a>
              ) : (
                <button type="button" onClick={() => setModalMeta(false)} className={btnSec}>
                  Cerrar
                </button>
              )}
            </div>
          </div>
        )}

        {avisoAccion?.error && (
          <p role="alert" className="mt-3 rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm text-[var(--arm-danger-ink)]">
            {avisoAccion.error}
          </p>
        )}
        {avisoAccion?.ok && (
          <p role="status" className="mt-3 rounded-lg border border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] px-3 py-2 text-sm text-[var(--arm-brand-soft-ink)]">
            {avisoAccion.ok}
          </p>
        )}

        {conversacionesMes !== null && maxConversaciones > 0 && (
          <div className="mt-4 border-t border-[var(--arm-border)] pt-3 text-sm">
            <p>
              <strong>{conversacionesMes}</strong> de <strong>{maxConversaciones}</strong> conversaciones este mes
              {porcentajeUso !== null ? ` (${porcentajeUso}%)` : ""}.
            </p>
            {porcentajeUso !== null && porcentajeUso >= 100 && (
              <p className="mt-1 text-xs text-[var(--arm-danger-ink)]">
                Llegó al límite de su plan. Desde el 110% los clientes nuevos pasan a una persona.
              </p>
            )}
            {porcentajeUso !== null && porcentajeUso >= 80 && porcentajeUso < 100 && (
              <p className="mt-1 text-xs text-[var(--arm-pend-soft-ink)]">
                Está cerca del límite mensual de conversaciones de su plan.
              </p>
            )}
          </div>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* 2 y 3. Tres decisiones + Lo que nunca cambia */}
        <div className="space-y-5">
          <form action={accionGuardar} className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-4">
            <h2 className="text-base font-semibold">Cómo atiende su agente</h2>

            <label className="block text-sm font-medium">
              Nombre del agente (2 a 30 letras)
              <input
                name="nombre"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                required
                minLength={2}
                maxLength={30}
                className={campo}
              />
            </label>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Cómo trata a sus clientes</legend>
              <div className="flex gap-4">
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="trato" value="usted" checked={trato === "usted"} onChange={() => setTrato("usted")} className="h-5 w-5" />
                  De usted
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="trato" value="tu" checked={trato === "tu"} onChange={() => setTrato("tu")} className="h-5 w-5" />
                  De tú
                </label>
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Cuándo atiende</legend>
              <div className="space-y-1">
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="atiende" value="siempre" checked={atiende === "siempre"} onChange={() => setAtiende("siempre")} className="h-5 w-5" />
                  Siempre
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="atiende"
                    value="fuera_de_horario"
                    checked={atiende === "fuera_de_horario"}
                    onChange={() => setAtiende("fuera_de_horario")}
                    className="h-5 w-5"
                  />
                  Solo fuera de mi horario
                </label>
                {atiende === "fuera_de_horario" && !tieneHorario && (
                  <p className="text-xs text-[var(--arm-pend-soft-ink)]">
                    Aún no tiene horario cargado.{" "}
                    <Link href="/panel/configuracion#horario" className="underline">
                      Cargar horario ahora
                    </Link>
                  </p>
                )}
              </div>
            </fieldset>

            <label className="block text-sm font-medium">
              ¿Algo que deba saber? ({indicaciones.length}/600)
              <textarea
                name="indicaciones"
                value={indicaciones}
                onChange={(e) => setIndicaciones(e.target.value)}
                maxLength={600}
                rows={4}
                placeholder="Ej. Los lunes no hacemos delivery. · Todos los productos tienen garantía de 6 meses."
                className={campo}
              />
            </label>

            {estadoForm?.error && (
              <p role="alert" className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm text-[var(--arm-danger-ink)]">
                {estadoForm.error}
              </p>
            )}
            {estadoForm?.ok && (
              <p role="status" className="rounded-lg border border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] px-3 py-2 text-sm text-[var(--arm-brand-soft-ink)]">
                {estadoForm.ok}
              </p>
            )}

            <button type="submit" disabled={guardando || soloLectura} className={btnPrim}>
              {guardando ? "Guardando…" : "Guardar cambios"}
            </button>
          </form>

          <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-2 text-sm text-[var(--arm-muted)]">
            <h2 className="text-base font-semibold text-[var(--arm-ink)]">Lo que nunca cambia</h2>
            <ul className="list-disc space-y-1 pl-5">
              <li>Los precios y el stock salen siempre de su catálogo.</li>
              <li>No da descuentos por su cuenta.</li>
              <li>Los pagos siempre los confirma usted.</li>
              <li>Le avisa en reclamos, compras por mayor y cuando piden una persona.</li>
              <li>Si usted contesta desde su celular, el agente se calla 4 horas en ese chat.</li>
            </ul>
          </section>
        </div>

        {/* 4. Prueba como cliente */}
        <section className="flex flex-col rounded-2xl border border-[var(--arm-border)] bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Probar como cliente</h2>
              <p className="text-xs text-[var(--arm-muted)]">
                Es una prueba: no crea pedidos ni escribe a nadie.
              </p>
            </div>
            {msgs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMsgs([]);
                  setEstadoChat({});
                  setErrorPrueba(null);
                }}
                className={btnSec}
              >
                Empezar de nuevo
              </button>
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {EJEMPLOS_PRUEBA.map((ej) => (
              <button
                key={ej}
                type="button"
                disabled={escribiendo || soloLectura}
                onClick={() => enviarPrueba(ej)}
                className="min-h-11 cursor-pointer rounded-full border border-[var(--arm-border)] bg-[var(--arm-bg)] px-3 py-1.5 text-xs text-[var(--arm-ink)] hover:border-[var(--arm-brand)]"
              >
                {ej}
              </button>
            ))}
          </div>

          <div className="mt-4 flex-1 space-y-3 overflow-y-auto rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3 min-h-64 max-h-96">
            {msgs.length === 0 && (
              <p className="text-center text-sm text-[var(--arm-muted)] py-8">
                Escriba un mensaje o toque un ejemplo arriba para probar cómo responde {nombre || "su agente"}.
              </p>
            )}
            {msgs.map((m, idx) => (
              <div key={idx} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-line ${
                    m.role === "user"
                      ? "bg-[var(--arm-brand)] text-white"
                      : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)]"
                  }`}
                >
                  {m.content}
                  {m.imagenUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.imagenUrl} alt="Foto del producto" className="mt-2 max-h-56 rounded-lg" />
                  )}
                  {m.botones && m.botones.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.botones.map((b) => (
                        <button
                          key={b}
                          type="button"
                          onClick={() => enviarPrueba(b)}
                          className="min-h-9 cursor-pointer rounded-lg border border-[var(--arm-brand)] px-2.5 py-1 text-xs font-medium text-[var(--arm-brand)]"
                        >
                          {b}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {escribiendo && <p className="text-xs text-[var(--arm-muted)]">escribiendo…</p>}
          </div>

          {errorPrueba && (
            <p role="alert" className="mt-2 text-xs text-[var(--arm-danger-ink)]">
              {errorPrueba}
            </p>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              enviarPrueba();
            }}
            className="mt-3 flex gap-2"
          >
            <label className="sr-only" htmlFor="prueba-texto">
              Mensaje de prueba
            </label>
            <input
              id="prueba-texto"
              value={entrada}
              onChange={(e) => setEntrada(e.target.value)}
              maxLength={500}
              disabled={escribiendo || soloLectura}
              placeholder="Escriba como si fuera un cliente…"
              className="min-h-11 flex-1 rounded-xl border border-[var(--arm-control)] bg-white px-3 text-base"
            />
            <button type="submit" disabled={escribiendo || soloLectura || !entrada.trim()} className={btnPrim}>
              Enviar
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
