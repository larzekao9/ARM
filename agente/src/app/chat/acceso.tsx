"use client";

import Conversacion, { type IdentidadChat } from "@nova/chat-ui";
import { useEffect, useMemo, useState } from "react";

type Negocio = { tenantId: string; nombre: string; rubro: string | null };
type Cliente = { tenantId: string; nombre: string; telefono: string; sessionId: string; destinatario?: string; cuenta?: string };
const CLAVE = "nova-chat-cliente";

/** Pantalla de entrada + chat. El cliente queda guardado en este navegador: al volver sigue su misma conversación; «Cambiar de cliente» vuelve al formulario. */
export default function AccesoChat({ negocios, errorInicial }: { negocios: Negocio[]; errorInicial: string }) {
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [listo, setListo] = useState(false);
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [tenantId, setTenantId] = useState(negocios[0]?.tenantId ?? "");
  const [error, setError] = useState(errorInicial);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    try {
      const g = JSON.parse(localStorage.getItem(CLAVE) ?? "null") as Cliente | null;
      if (g && negocios.some((n) => n.tenantId === g.tenantId)) setCliente(g);
    } catch {}
    setListo(true);
  }, [negocios]);

  const negocio = negocios.find((n) => n.tenantId === cliente?.tenantId);
  const identidad = useMemo<IdentidadChat | undefined>(
    () =>
      cliente
        ? {
            sessionId: cliente.sessionId,
            extra: { tenantId: cliente.tenantId },
            textoBoton: "Cambiar de cliente",
            comprobante: { remitente: cliente.nombre, destinatario: cliente.destinatario || negocio?.nombre || "Negocio", cuenta: cliente.cuenta },
            onCambiar: () => {
              localStorage.removeItem(CLAVE);
              setCliente(null);
            },
          }
        : undefined,
    [cliente, negocio],
  );

  // Clientes guardados antes de existir el comprobante de prueba: se vuelve a registrar (es idempotente) para traer a quién se paga.
  useEffect(() => {
    if (!cliente || cliente.destinatario !== undefined) return;
    fetch("/api/chat/registro", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nombre: cliente.nombre, telefono: cliente.telefono, tenantId: cliente.tenantId }) })
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) return;
        const c = { ...cliente, destinatario: j.destinatario ?? "", cuenta: j.cuenta };
        localStorage.setItem(CLAVE, JSON.stringify(c));
        setCliente(c);
      })
      .catch(() => {});
  }, [cliente]);

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setEnviando(true);
    try {
      const r = await fetch("/api/chat/registro", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nombre, telefono, tenantId }) });
      const j = await r.json();
      if (!r.ok) return setError(j.error ?? "No se pudo entrar.");
      const c: Cliente = { tenantId: j.tenantId, nombre: j.nombre, telefono: j.telefono, sessionId: j.sessionId, destinatario: j.destinatario, cuenta: j.cuenta };
      localStorage.setItem(CLAVE, JSON.stringify(c));
      setCliente(c);
    } catch {
      setError("No se pudo conectar. Intente de nuevo.");
    } finally {
      setEnviando(false);
    }
  }

  if (!listo) return null;
  if (cliente && identidad && negocio) {
    return <Conversacion endpoint="/api/chat" titulo={negocio.nombre} subtitulo={`${cliente.nombre} · +${cliente.telefono}`} claveSesion="nova-chat-identidad" ejemplo="¿Qué productos tienen?" identidad={identidad} />;
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <div>
        <h1 className="text-xl font-semibold text-neutral-900">Hablar con un negocio</h1>
        <p className="text-sm text-neutral-600">Escriba su nombre y su teléfono y elija el negocio. Con el mismo teléfono vuelve a su conversación; con otro número empieza una nueva.</p>
      </div>
      <form onSubmit={entrar} className="space-y-3 rounded-xl bg-white p-4 shadow">
        <label className="block text-sm font-medium text-neutral-800">
          Nombre
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={80} placeholder="Ej. Ana Rojas" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900" />
        </label>
        <label className="block text-sm font-medium text-neutral-800">
          Teléfono
          <input value={telefono} onChange={(e) => setTelefono(e.target.value)} required inputMode="tel" placeholder="Ej. 71234567" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900" />
        </label>
        <label className="block text-sm font-medium text-neutral-800">
          Negocio
          <select value={tenantId} onChange={(e) => setTenantId(e.target.value)} required className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900">
            {negocios.length === 0 && <option value="">No hay negocios disponibles</option>}
            {negocios.map((n) => (
              <option key={n.tenantId} value={n.tenantId}>
                {n.nombre}
                {n.rubro ? ` · ${n.rubro}` : ""}
              </option>
            ))}
          </select>
        </label>
        {error && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        <button disabled={enviando || negocios.length === 0} className="w-full rounded-lg bg-[#075e54] px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
          {enviando ? "Entrando…" : "Entrar al chat"}
        </button>
      </form>
    </div>
  );
}
