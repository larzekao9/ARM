import { Suspense } from "react";
import { ETIQUETA_ENTREGA, type EntregaEstado } from "@/mastra/entregas";
import { listarPedidos } from "@/mastra/gestion";
import { MenuPanel, bs, fechaCorta, sesionConPermiso } from "../ui";

export const metadata = { title: "Pedidos · Nova" };
type Props = { searchParams: Promise<{ q?: string; estado?: string }> };

export default function Pedidos(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ESTADOS: Record<string, string> = { pendiente_pago: "Sin pagar", por_validar: "Por validar", pagado: "Pagado", rechazado: "Rechazado", cancelado: "Cancelado" };
const COLOR: Record<string, string> = { pendiente_pago: "bg-amber-100 text-amber-900", por_validar: "bg-sky-100 text-sky-900", pagado: "bg-emerald-100 text-emerald-800", rechazado: "bg-red-100 text-red-800", cancelado: "bg-neutral-200 text-neutral-700" };

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("pedidos");
  const { q = "", estado = "" } = await searchParams;
  const filas = await listarPedidos(s.tenantId, { q, estado: estado in ESTADOS ? estado : undefined, limite: 100 });
  return (
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-5xl space-y-6 p-6 text-neutral-900">
        <header>
          <h1 className="text-xl font-semibold">Pedidos</h1>
        </header>
        <MenuPanel activa="pedidos" rol={s.rol} />
        <form method="get" className="flex flex-wrap gap-2">
          <input name="q" defaultValue={q} placeholder="Código, nombre o número del cliente" className="w-72 rounded border border-neutral-300 px-3 py-1.5 text-sm" />
          <select name="estado" defaultValue={estado} className="rounded border border-neutral-300 px-2 py-1.5 text-sm">
            <option value="">Todos los estados</option>
            {Object.entries(ESTADOS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button className="rounded bg-neutral-800 px-4 py-1.5 text-sm text-white">Buscar</button>
        </form>
        <div className="overflow-x-auto rounded-lg bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-neutral-50 text-xs uppercase text-neutral-500">
              <tr>
                <th className="p-3">Pedido</th>
                <th className="p-3">Cliente</th>
                <th className="p-3">Estado</th>
                <th className="p-3">Entrega</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3">Fecha</th>
              </tr>
            </thead>
            <tbody>
              {filas.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-4 text-neutral-500">
                    No hay pedidos con ese filtro.
                  </td>
                </tr>
              )}
              {filas.map((p) => (
                <tr key={p.codigo} className="border-b last:border-0">
                  <td className="p-3 font-medium">
                    <a className="underline" href={`/panel/pedidos/${p.codigo}`}>
                      {p.codigo}
                    </a>
                    <span className="ml-1 text-xs text-neutral-500">{p.unidades} u.</span>
                  </td>
                  <td className="p-3">{p.cliente}</td>
                  <td className="p-3">
                    <span className={`rounded px-2 py-0.5 text-xs ${COLOR[p.estado] ?? ""}`}>{ESTADOS[p.estado] ?? p.estado}</span>
                  </td>
                  <td className="p-3 text-xs text-neutral-600">
                    {p.tipoEntrega === "delivery" ? `Delivery · ${p.zona ?? "—"}` : "Recojo"}
                    {p.estado === "pagado" && <span className="ml-1 rounded bg-sky-100 px-1.5 py-0.5 text-sky-900">{ETIQUETA_ENTREGA[p.entregaEstado as EntregaEstado] ?? p.entregaEstado}</span>}
                  </td>
                  <td className="p-3 text-right">{bs(p.totalBs)}</td>
                  <td className="p-3 text-xs text-neutral-500">{fechaCorta(p.creado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
