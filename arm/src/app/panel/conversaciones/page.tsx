import Link from "next/link";
import { Suspense } from "react";
import { cargarBandeja } from "@/controllers/conversaciones";
import { MarcoPanel, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Conversaciones · ARM" };

type Props = { searchParams: Promise<{ filtro?: string; q?: string }> };

export default function ConversacionesPage(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando conversaciones…</p>}>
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
      titulo="Bandeja de conversaciones"
      subtitulo="Vea los chats en vivo, tome una conversación, responda al cliente y devuélvala al agente."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 text-xs">
          {pestanas.map((p) => (
            <Link
              key={p.clave}
              href={`/panel/conversaciones?filtro=${p.clave}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              className={`rounded-lg px-3 py-1.5 font-medium ${
                filtro === p.clave
                  ? "bg-[#0b5d4b] text-white"
                  : "border border-[var(--arm-border)] bg-white text-[#111917] hover:bg-[#f2f5f3]"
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
            defaultValue={q}
            placeholder="Buscar cliente o mensaje…"
            className="rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-xs"
          />
          <button
            type="submit"
            className="rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-xs font-medium hover:bg-[#f2f5f3]"
          >
            Buscar
          </button>
        </form>
      </div>

      <div className="divide-y divide-[var(--arm-border)] rounded-2xl border border-[var(--arm-border)] bg-white">
        {lista.length === 0 ? (
          <p className="p-6 text-center text-sm text-[var(--arm-muted)]">
            No hay conversaciones en esta vista.
          </p>
        ) : (
          lista.map((c) => (
            <Link
              key={c.id}
              href={`/panel/conversaciones/${encodeURIComponent(c.id)}`}
              className={`flex flex-wrap items-center justify-between gap-3 p-4 transition-colors hover:bg-[#f7f9f8] ${
                c.pidePersona ? "bg-amber-50/60" : ""
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#111917]">{c.nombre || c.resourceId}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      c.motivo?.startsWith("molestia")
                        ? "bg-rose-100 text-rose-900"
                        : c.estado === "pide_persona"
                        ? "bg-amber-100 text-amber-900"
                        : c.estado === "tomada"
                          ? "bg-sky-100 text-sky-900"
                          : "bg-neutral-100 text-neutral-700"
                    }`}
                  >
                    {c.motivo?.startsWith("molestia")
                      ? "Cortada por molestar"
                      : c.estado === "pide_persona"
                      ? "Pide persona"
                      : c.estado === "tomada"
                        ? `Tomada${c.tomadaPor ? ` · ${c.tomadaPor}` : ""}`
                        : "Agente"}
                  </span>
                  {c.noLeidos > 0 && (
                    <span className="rounded-full bg-[#0b5d4b] px-2 py-0.5 text-[11px] font-semibold text-white">
                      {c.noLeidos}
                    </span>
                  )}
                </div>
                <p className="truncate text-xs text-[var(--arm-muted)]">{c.vistaPrevia || "Sin texto"}</p>
              </div>
              <span className="shrink-0 text-xs text-[var(--arm-muted)]">{fechaCorta(c.ultimoEn)}</span>
            </Link>
          ))
        )}
      </div>
    </MarcoPanel>
  );
}
