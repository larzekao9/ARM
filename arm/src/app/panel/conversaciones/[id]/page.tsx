import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { cargarDetalleConversacion } from "@/controllers/conversaciones";
import { ConversacionChat } from "@/views/panel/conversacion-chat";
import {
  ETIQUETA_ENTREGA_PANEL,
  ETIQUETA_MOTIVO_TAREA,
  ETIQUETA_PAGO,
  contacto,
  etiqueta,
} from "@/views/panel/textos";
import { AvisoBanner, MarcoPanel, bs, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Chat · ARM" };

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
      modo="chat"
      titulo={conversacion?.nombre || contacto(conversacion?.resourceId) || `Chat #${id}`}
      subtitulo={conversacion ? contacto(conversacion.resourceId) : undefined}
      acciones={
        <Link
          href="/panel/conversaciones"
          className="inline-flex min-h-11 lg:min-h-9 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm lg:text-xs font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
        >
          ← Chats
        </Link>
      }
    >
      {errorAgente && <AvisoBanner tipo="aviso" texto={errorAgente} />}

      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:grid grid-cols-1 lg:grid-cols-3">
        <div className="flex min-h-0 flex-1 flex-col lg:col-span-2">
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

        <aside className="hidden space-y-4 lg:block">
          <section className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
            <h2 className="font-semibold text-[var(--arm-ink)]">Pedidos del cliente ({pedidos.length})</h2>
            {pedidos.length === 0 ? (
              <p className="text-sm text-[var(--arm-muted)]">Sin pedidos registrados.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {pedidos.map((p) => (
                  <li key={p.codigo} className="flex items-center justify-between gap-2">
                    <Link
                      href={`/panel/pedidos/${p.codigo}`}
                      className="font-mono font-semibold text-[var(--arm-brand)] hover:underline"
                    >
                      {p.codigo}
                    </Link>
                    <span className="text-xs text-[var(--arm-muted)]">
                      {etiqueta(ETIQUETA_PAGO, p.pagoEstado)} · {etiqueta(ETIQUETA_ENTREGA_PANEL, p.entregaEstado)}
                    </span>
                    <span className="tabular-nums font-semibold text-[var(--arm-ink)]">{bs(p.totalBs)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
            <h2 className="font-semibold text-[var(--arm-ink)]">Pendientes ({tareas.length})</h2>
            {tareas.length === 0 ? (
              <p className="text-sm text-[var(--arm-muted)]">Sin pendientes abiertos.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {tareas.map((t) => (
                  <li key={t.id} className="rounded-lg bg-[var(--arm-bg)] p-2.5">
                    <p className="font-semibold text-[var(--arm-ink)]">{etiqueta(ETIQUETA_MOTIVO_TAREA, t.motivo)}</p>
                    <p className="text-xs text-[var(--arm-muted)]">{t.resumen}</p>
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
