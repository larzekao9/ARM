import Link from "next/link";
import { Suspense } from "react";
import { listarClientes } from "@/models/gestion";
import { MarcoPanel, Tarjeta, bs, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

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
      titulo="Directorio de clientes"
      subtitulo="Personas que se registraron o pidieron con Nova, ordenadas por monto efectivamente cobrado (solo pagos aprobados)."
    >
      <section className="grid gap-3 sm:grid-cols-3">
        <Tarjeta titulo="Clientes registrados" valor={String(filas.length)} nota={q ? "Filtrados por búsqueda" : "Total histórico"} />
        <Tarjeta titulo="Clientes con pago aprobado" valor={String(conCompraAprobada)} nota="Al menos 1 compra confirmada" />
        <Tarjeta titulo="Clientes recurrentes" valor={String(recurrentes)} nota="2 o más compras pagadas" />
      </section>

      <form method="get" className="flex flex-wrap items-center gap-2">
        <input
          name="q"
          defaultValue={q}
          aria-label="Buscar cliente"
          placeholder="Buscar por nombre, teléfono/ID o dirección…"
          className="min-h-10 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917] sm:w-80"
        />
        <button type="submit" className="min-h-10 cursor-pointer rounded-lg bg-[#0b5d4b] px-4 py-2 text-sm font-medium text-white hover:bg-[#084739]">
          Buscar
        </button>
        {q && (
          <Link href="/panel/clientes" className="min-h-10 inline-flex items-center rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[var(--arm-muted)] hover:text-[#111917]">
            Ver todos
          </Link>
        )}
      </form>

      <div className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[#f8faf9] text-xs font-medium text-[var(--arm-muted)]">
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
              <tr key={c.resourceId} className="hover:bg-[#fbfcfb]">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[#111917]">{c.nombre ?? "Sin nombre registrado"}</span>
                    {c.compras >= 2 && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">Frecuente</span>
                    )}
                  </div>
                  <p className="font-mono text-xs text-[var(--arm-muted)]">{c.telefono ? `+${c.telefono}` : c.resourceId}</p>
                </td>
                <td className="max-w-xs truncate px-3 py-3 text-xs text-[#2c3834]" title={c.direccion ?? ""}>
                  {c.direccion ?? "—"}
                </td>
                <td className="tabular-nums px-3 py-3 text-right text-[#2c3834]">{c.pedidos}</td>
                <td className="tabular-nums px-3 py-3 text-right text-[#2c3834]">{c.compras}</td>
                <td className="tabular-nums px-3 py-3 text-right font-semibold text-[#111917]">{bs(c.totalComprado)}</td>
                <td className="tabular-nums whitespace-nowrap px-4 py-3 text-xs text-[var(--arm-muted)]">{fechaCorta(c.ultimo)}</td>
                <td className="px-4 py-3 text-right">
                  <Link
                    href={`/panel/pedidos?q=${encodeURIComponent(c.resourceId)}`}
                    className="inline-flex min-h-8 items-center rounded-lg border border-[var(--arm-border)] px-2.5 py-1 text-xs font-medium text-[#0b5d4b] hover:bg-[#e6f3ef]"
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
