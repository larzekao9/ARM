import Link from "next/link";
import { Suspense } from "react";
import { ETIQUETA_ENTREGA, type EntregaEstado } from "@/models/entregas";
import { listarPedidos } from "@/models/gestion";
import { MarcoPanel, bs, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Pedidos · ARM" };
type Props = { searchParams: Promise<{ q?: string; estado?: string }> };

export default function Pedidos(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando pedidos…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ESTADOS: Record<string, string> = {
  pendiente_pago: "Sin pagar",
  por_validar: "Por validar",
  pagado: "Pagados",
  rechazado: "Rechazados",
  cancelado: "Cancelados",
};

const COLOR: Record<string, string> = {
  pendiente_pago: "bg-amber-50 text-amber-900 ring-1 ring-amber-200",
  por_validar: "bg-sky-50 text-sky-900 ring-1 ring-sky-200",
  pagado: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
  rechazado: "bg-red-50 text-red-800 ring-1 ring-red-200",
  cancelado: "bg-neutral-100 text-neutral-600 ring-1 ring-neutral-200",
};

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("pedidos");
  const { q = "", estado = "" } = await searchParams;
  const estadoValido = estado in ESTADOS ? estado : "";
  const filas = await listarPedidos(s.tenantId, { q, estado: estadoValido || undefined, limite: 100 });

  const urlEstado = (e: string) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (e) params.set("estado", e);
    const qs = params.toString();
    return `/panel/pedidos${qs ? `?${qs}` : ""}`;
  };

  return (
    <MarcoPanel
      activa="pedidos"
      sesion={s}
      titulo="Pedidos"
      subtitulo="Abra cualquier pedido para ver sus tres carriles, comprobantes, despachos con guía, devoluciones e historial."
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Píldoras rápidas de estado */}
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filtrar por estado">
          <Link
            href={urlEstado("")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              !estadoValido ? "bg-[#0b5d4b] text-white" : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
            }`}
          >
            Todos
          </Link>
          {Object.entries(ESTADOS).map(([k, v]) => (
            <Link
              key={k}
              href={urlEstado(k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                estadoValido === k ? "bg-[#0b5d4b] text-white" : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
              }`}
            >
              {v}
            </Link>
          ))}
        </div>

        {/* Buscador */}
        <form method="get" className="flex gap-2">
          {estadoValido && <input type="hidden" name="estado" value={estadoValido} />}
          <input
            name="q"
            defaultValue={q}
            aria-label="Buscar pedidos"
            placeholder="Código P-0001, cliente o teléfono"
            className="w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-sm sm:w-64 focus:border-[#0b5d4b] focus:outline-none"
          />
          <button type="submit" className="cursor-pointer rounded-lg bg-[#111917] px-3.5 py-1.5 text-sm font-medium text-white hover:bg-neutral-800">
            Buscar
          </button>
          {(q || estadoValido) && (
            <Link href="/panel/pedidos" className="self-center text-xs text-[var(--arm-muted)] hover:underline">
              Limpiar
            </Link>
          )}
        </form>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-surface-muted)] text-xs font-medium text-[var(--arm-muted)]">
            <tr>
              <th className="px-4 py-3">Pedido</th>
              <th className="px-4 py-3">Cliente</th>
              <th className="px-4 py-3">Pago / Estado</th>
              <th className="px-4 py-3">Logística</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3">Fecha</th>
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                  No se encontraron pedidos con ese criterio.
                </td>
              </tr>
            )}
            {filas.map((p) => (
              <tr key={p.codigo} className="border-b border-[var(--arm-border)] last:border-0 hover:bg-neutral-50/80">
                <td className="px-4 py-3">
                  <Link className="font-mono font-semibold text-[#0b5d4b] hover:underline" href={`/panel/pedidos/${p.codigo}`}>
                    {p.codigo}
                  </Link>
                  <span className="tabular-nums ml-2 text-xs text-[var(--arm-muted)]">{p.unidades} u.</span>
                </td>
                <td className="px-4 py-3">
                  <p className="font-medium text-[#111917]">{p.cliente}</p>
                  {p.resourceId && <p className="font-mono text-xs text-[var(--arm-muted)]">{p.resourceId}</p>}
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${COLOR[p.estado] ?? "bg-neutral-100"}`}>
                    {ESTADOS[p.estado] ?? p.estado}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">
                  <span>{p.tipoEntrega === "delivery" ? `Delivery${p.zona ? ` · ${p.zona}` : ""}` : "Recojo en tienda"}</span>
                  {(p.estado === "pagado" || p.entregaEstado === "por_cotizar" || p.entregaEstado === "cotizado") && (
                    <span className="ml-1.5 rounded bg-sky-50 px-1.5 py-0.5 font-medium text-sky-900 ring-1 ring-sky-200">
                      {ETIQUETA_ENTREGA[p.entregaEstado as EntregaEstado] ?? p.entregaEstado}
                    </span>
                  )}
                </td>
                <td className="tabular-nums px-4 py-3 text-right font-medium">
                  {p.entregaEstado === "por_cotizar" ? `${bs(p.totalBs)} + envío` : bs(p.totalBs)}
                </td>
                <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">{fechaCorta(p.creado)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </MarcoPanel>
  );
}
