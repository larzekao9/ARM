import Link from "next/link";
import { Suspense } from "react";
import { listarClientes } from "@/models/gestion";
import { contacto } from "@/views/panel/textos";
import { MarcoPanel, Tarjeta, bs, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Clientes · ARM" };
type Props = { searchParams: Promise<{ q?: string }> };

export default function Clientes(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando clientes…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("pedidos");
  const { q = "" } = await searchParams;
  const filas = await listarClientes(s.tenantId, { q });
  const conCompraAprobada = filas.filter((c) => c.compras > 0).length;
  const recurrentes = filas.filter((c) => c.compras >= 2).length;

  return (
    <MarcoPanel
      activa="clientes"
      sesion={s}
      titulo="Clientes"
      subtitulo="Personas que hicieron pedidos o se registraron, ordenadas por monto cobrado."
    >
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Tarjeta titulo="Clientes registrados" valor={String(filas.length)} nota={q ? "Filtrados por búsqueda" : "Total histórico"} />
        <Tarjeta titulo="Con compra pagada" valor={String(conCompraAprobada)} nota="Al menos 1 compra confirmada" />
        <Tarjeta titulo="Frecuentes" valor={String(recurrentes)} nota="2 o más compras pagadas" />
      </section>

      <form method="get" className="flex flex-wrap items-center gap-2">
        <input
          name="q"
          type="search"
          defaultValue={q}
          aria-label="Buscar cliente"
          placeholder="Buscar por nombre, teléfono o dirección…"
          className="min-h-11 lg:min-h-10 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] sm:w-80 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        />
        <button
          type="submit"
          className="min-h-11 lg:min-h-10 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-medium text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        >
          Buscar
        </button>
        {q && (
          <Link
            href="/panel/clientes"
            className="inline-flex min-h-11 lg:min-h-10 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm text-[var(--arm-muted)] hover:text-[var(--arm-ink)]"
          >
            Ver todos
          </Link>
        )}
      </form>

      {/* Tarjetas celular (< lg) */}
      <div className="space-y-2.5 lg:hidden">
        {filas.length === 0 ? (
          <p className="rounded-xl border border-[var(--arm-border)] bg-white p-6 text-center text-sm text-[var(--arm-muted)]">
            {q ? "Ningún cliente coincide con esa búsqueda." : "Todavía no hay clientes registrados."}
          </p>
        ) : (
          filas.map((c) => (
            <article key={c.resourceId} className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-base font-semibold text-[var(--arm-ink)]">{c.nombre ?? "Sin nombre"}</p>
                    {c.compras >= 2 && (
                      <span className="rounded-full bg-[var(--arm-brand-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--arm-brand-soft-ink)]">
                        Frecuente
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-[var(--arm-muted)]">
                    {c.telefono ? `WhatsApp +${c.telefono}` : contacto(c.resourceId)}
                  </p>
                  {c.direccion && <p className="mt-0.5 text-sm text-[var(--arm-muted)]">{c.direccion}</p>}
                  <p className="mt-1 text-xs text-[var(--arm-muted)]">
                    {c.pedidos} {c.pedidos === 1 ? "pedido" : "pedidos"} ({c.compras} pagados) · {fechaCorta(c.ultimo)}
                  </p>
                </div>
                <p className="shrink-0 text-right text-xl font-bold tabular-nums text-[var(--arm-ink)]">
                  {bs(c.totalComprado)}
                </p>
              </div>
              <div className="flex justify-end border-t border-[var(--arm-border)] pt-2.5">
                <Link
                  href={`/panel/pedidos?q=${encodeURIComponent(c.resourceId)}`}
                  className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-brand)] hover:bg-[var(--arm-brand-soft)]"
                >
                  Ver pedidos ({c.pedidos})
                </Link>
              </div>
            </article>
          ))
        )}
      </div>

      {/* Tabla escritorio (>= lg) */}
      <div className="hidden overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white lg:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]">
            <tr>
              <th className="px-4 py-3">Cliente</th>
              <th className="px-3 py-3">Última dirección</th>
              <th className="px-3 py-3 text-right">Pedidos</th>
              <th className="px-3 py-3 text-right">Pagados</th>
              <th className="px-3 py-3 text-right">Total comprado</th>
              <th className="px-4 py-3">Último movimiento</th>
              <th className="px-4 py-3 text-right">Historial</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--arm-border)]">
            {filas.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                  {q ? "Ningún cliente coincide con esa búsqueda." : "Todavía no hay clientes registrados."}
                </td>
              </tr>
            )}
            {filas.map((c) => (
              <tr key={c.resourceId} className="hover:bg-[var(--arm-bg)]/50">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[var(--arm-ink)]">{c.nombre ?? "Sin nombre"}</span>
                    {c.compras >= 2 && (
                      <span className="rounded-full bg-[var(--arm-brand-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--arm-brand-soft-ink)]">
                        Frecuente
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--arm-muted)]">
                    {c.telefono ? `WhatsApp +${c.telefono}` : contacto(c.resourceId)}
                  </p>
                </td>
                <td className="max-w-xs truncate px-3 py-3 text-sm text-[var(--arm-muted)]" title={c.direccion ?? ""}>
                  {c.direccion ?? "—"}
                </td>
                <td className="tabular-nums px-3 py-3 text-right text-[var(--arm-ink)]">{c.pedidos}</td>
                <td className="tabular-nums px-3 py-3 text-right text-[var(--arm-ink)]">{c.compras}</td>
                <td className="tabular-nums px-3 py-3 text-right font-semibold text-[var(--arm-ink)]">{bs(c.totalComprado)}</td>
                <td className="tabular-nums whitespace-nowrap px-4 py-3 text-xs text-[var(--arm-muted)]">{fechaCorta(c.ultimo)}</td>
                <td className="px-4 py-3 text-right">
                  <Link
                    href={`/panel/pedidos?q=${encodeURIComponent(c.resourceId)}`}
                    className="inline-flex min-h-9 items-center rounded-lg border border-[var(--arm-control)] px-3 text-xs font-medium text-[var(--arm-brand)] hover:bg-[var(--arm-brand-soft)]"
                  >
                    Ver pedidos ({c.pedidos})
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </MarcoPanel>
  );
}
