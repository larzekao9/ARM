import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { cargarDetalleConversacion } from "@/controllers/conversaciones";
import { ConversacionChat } from "../../../../views/panel/conversacion-chat";
import { AvisoBanner, MarcoPanel, bs, sesionConPermiso } from "../../../../views/panel/ui";

export const metadata = { title: "Conversación · ARM" };

type Props = { params: Promise<{ id: string }> };

export default function DetalleConversacionPage(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando chat…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ params }: Props) {
  const s = await sesionConPermiso("conversaciones");
  const { id } = await params;
  const { conversacion, mensajes, pedidos, tareas, errorAgente } = await cargarDetalleConversacion(
    s.tenantId,
    id,
  );
  if (!conversacion && !errorAgente) notFound();

  return (
    <MarcoPanel
      activa="conversaciones"
      sesion={s}
      titulo={conversacion?.nombre || conversacion?.resourceId || `Conversación #${id}`}
      subtitulo={conversacion?.resourceId}
      acciones={
        <Link
          href="/panel/conversaciones"
          className="rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-xs font-medium hover:bg-[#f2f5f3]"
        >
          ← Volver a la bandeja
        </Link>
      }
    >
      {errorAgente && <AvisoBanner tipo="aviso" texto={errorAgente} />}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {conversacion && (
            <ConversacionChat
              conversacionId={conversacion.id}
              estado={conversacion.estado}
              tomadaPor={conversacion.tomadaPor}
              motivo={conversacion.motivo}
              ventana24hAbierta={conversacion.ventana24hAbierta}
              mensajes={mensajes}
            />
          )}
        </div>

        <aside className="space-y-4">
          <section className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
            <h2 className="font-semibold">Pedidos del cliente ({pedidos.length})</h2>
            {pedidos.length === 0 ? (
              <p className="text-xs text-[var(--arm-muted)]">Sin pedidos registrados.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {pedidos.map((p) => (
                  <li key={p.codigo} className="flex items-center justify-between gap-2">
                    <Link
                      href={`/panel/pedidos/${p.codigo}`}
                      className="font-mono font-semibold text-[#0b5d4b] hover:underline"
                    >
                      {p.codigo}
                    </Link>
                    <span>
                      {p.pagoEstado} · {p.entregaEstado}
                    </span>
                    <span className="tabular-nums font-medium">{bs(p.totalBs)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
            <h2 className="font-semibold">Tareas abiertas ({tareas.length})</h2>
            {tareas.length === 0 ? (
              <p className="text-xs text-[var(--arm-muted)]">Sin tareas abiertas.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {tareas.map((t) => (
                  <li key={t.id} className="rounded-lg bg-[#f7f9f8] p-2">
                    <p className="font-medium">{t.motivo}</p>
                    <p className="text-[var(--arm-muted)]">{t.resumen}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </MarcoPanel>
  );
}
