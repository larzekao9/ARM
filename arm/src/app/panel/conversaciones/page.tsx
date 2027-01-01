import Link from "next/link";
import { Suspense } from "react";
import { cargarBandeja } from "@/controllers/conversaciones";
import { contacto } from "@/views/panel/textos";
import { MarcoPanel, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Chats · ARM" };

type Props = { searchParams: Promise<{ filtro?: string; q?: string }> };

export default function ConversacionesPage(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando chats…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("conversaciones");
  const { filtro = "todas", q = "" } = await searchParams;
  const lista = await cargarBandeja(s.tenantId, { filtro, usuario: s.usuario, q });

  const pestanas = [
    { clave: "piden", texto: "Piden persona" },
    { clave: "mias", texto: "Tomadas por mí" },
    { clave: "todas", texto: "Todas" },
  ];

  return (
    <MarcoPanel
      activa="conversaciones"
      sesion={s}
      titulo="Chats"
      subtitulo="Vea las conversaciones con clientes, tome un chat para responder y devuélvalo al agente."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {pestanas.map((p) => (
            <Link
              key={p.clave}
              href={`/panel/conversaciones?filtro=${p.clave}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              className={`inline-flex min-h-11 lg:min-h-9 items-center rounded-lg px-3.5 text-sm lg:text-xs font-medium transition-colors ${
                filtro === p.clave
                  ? "bg-[var(--arm-brand)] text-white"
                  : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
              }`}
            >
              {p.texto}
            </Link>
          ))}
        </div>
        <form method="get" className="flex items-center gap-2">
          <input type="hidden" name="filtro" value={filtro} />
          <input
            name="q"
            type="search"
            defaultValue={q}
            aria-label="Buscar chats"
            placeholder="Buscar cliente o mensaje…"
            className="min-h-11 lg:min-h-9 rounded-lg border border-[var(--arm-control)] bg-white px-3 py-1.5 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          />
          <button
            type="submit"
            className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Buscar
          </button>
        </form>
      </div>

      <div className="divide-y divide-[var(--arm-border)] rounded-2xl border border-[var(--arm-border)] bg-white">
        {lista.length === 0 ? (
          <p className="p-6 text-center text-sm text-[var(--arm-muted)]">No hay chats en esta vista.</p>
        ) : (
          lista.map((c) => (
            <Link
              key={c.id}
              href={`/panel/conversaciones/${encodeURIComponent(c.id)}`}
              className={`flex flex-wrap items-center justify-between gap-3 p-4 transition-colors hover:bg-[var(--arm-bg)]/60 ${
                c.pidePersona ? "bg-[var(--arm-pend-soft)]/50" : ""
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold text-[var(--arm-ink)]">
                    {c.nombre || contacto(c.resourceId)}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      c.motivo?.startsWith("molestia")
                        ? "bg-[var(--arm-danger-soft)] text-[var(--arm-danger-ink)]"
                        : c.estado === "pide_persona"
                          ? "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]"
                          : c.estado === "tomada"
                            ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                            : "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]"
                    }`}
                  >
                    {c.motivo?.startsWith("molestia")
                      ? "Pausada 24 h"
                      : c.estado === "pide_persona"
                        ? "Pide persona"
                        : c.estado === "tomada"
                          ? `Tomada${c.tomadaPor ? ` · ${c.tomadaPor}` : ""}`
                          : "Agente"}
                  </span>
                  {c.noLeidos > 0 && (
                    <span className="tabular-nums rounded-full bg-[var(--arm-pend)] px-2 py-0.5 text-xs font-bold text-[var(--arm-pend-ink)]">
                      {c.noLeidos}
                    </span>
                  )}
                </div>
                <p className="truncate text-sm text-[var(--arm-muted)]">{c.vistaPrevia || "Sin texto"}</p>
              </div>
              <span className="shrink-0 text-xs text-[var(--arm-muted)]">{fechaCorta(c.ultimoEn)}</span>
            </Link>
          ))
        )}
      </div>
    </MarcoPanel>
  );
}
