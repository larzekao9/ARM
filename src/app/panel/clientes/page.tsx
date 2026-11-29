import { Suspense } from "react";
import { listarClientes } from "@/mastra/gestion";
import { MenuPanel, bs, fechaCorta, sesionConPermiso } from "../ui";

export const metadata = { title: "Clientes · Nova" };
type Props = { searchParams: Promise<{ q?: string }> };

export default function Clientes(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("pedidos");
  const { q = "" } = await searchParams;
  const filas = await listarClientes(s.tenantId, { q });
  return (
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-5xl space-y-6 p-6 text-neutral-900">
        <header>
          <h1 className="text-xl font-semibold">Clientes</h1>
          <p className="text-sm text-neutral-500">Quienes ya hicieron un pedido, de los que más compraron a los que menos. «Comprado» cuenta solo pedidos con el pago aprobado.</p>
        </header>
        <MenuPanel activa="clientes" rol={s.rol} />
        <form method="get" className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Nombre, número o dirección" className="w-72 rounded border border-neutral-300 px-3 py-1.5 text-sm" />
          <button className="rounded bg-neutral-800 px-4 py-1.5 text-sm text-white">Buscar</button>
        </form>
        <div className="overflow-x-auto rounded-lg bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-neutral-50 text-xs uppercase text-neutral-500">
              <tr>
                <th className="p-3">Cliente</th>
                <th className="p-3">Dirección</th>
                <th className="p-3 text-right">Pedidos</th>
                <th className="p-3 text-right">Compras</th>
                <th className="p-3 text-right">Comprado</th>
                <th className="p-3">Último</th>
              </tr>
            </thead>
            <tbody>
              {filas.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-4 text-neutral-500">
                    Todavía no hay clientes.
                  </td>
                </tr>
              )}
              {filas.map((c) => (
                <tr key={c.resourceId} className="border-b last:border-0">
                  <td className="p-3">
                    <p className="font-medium">{c.nombre ?? "sin nombre"}</p>
                    <p className="text-xs text-neutral-500">{c.resourceId}</p>
                  </td>
                  <td className="p-3 text-xs text-neutral-600">{c.direccion ?? "—"}</td>
                  <td className="p-3 text-right">
                    <a className="underline" href={`/panel/pedidos?q=${encodeURIComponent(c.resourceId)}`}>
                      {c.pedidos}
                    </a>
                  </td>
                  <td className="p-3 text-right">{c.compras}</td>
                  <td className="p-3 text-right font-medium">{bs(c.totalComprado)}</td>
                  <td className="p-3 text-xs text-neutral-500">{fechaCorta(c.ultimo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
