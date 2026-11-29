import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ETIQUETA_ENTREGA, type EntregaEstado } from "@/mastra/entregas";
import { detalleDePedido } from "@/mastra/gestion";
import { MenuPanel, bs, fechaCorta, sesionConPermiso } from "../../ui";

export const metadata = { title: "Pedido · Nova" };

export default function Detalle(props: { params: Promise<{ codigo: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ params }: { params: Promise<{ codigo: string }> }) {
  const s = await sesionConPermiso("pedidos");
  const { codigo } = await params;
  const d = await detalleDePedido(s.tenantId, decodeURIComponent(codigo).toUpperCase());
  if (!d) notFound();
  const { pedido: p, items, comprobantes, cliente } = d;
  return (
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-3xl space-y-6 p-6 text-neutral-900">
        <header className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Pedido {p.codigo}</h1>
          <a href="/panel/pedidos" className="rounded bg-neutral-200 px-3 py-1 text-sm">
            ← Pedidos
          </a>
        </header>
        <MenuPanel activa="pedidos" rol={s.rol} />
        <section className="space-y-1 rounded-lg bg-white p-4 text-sm shadow-sm">
          <p>
            Estado: <strong>{p.estado}</strong>
            {p.estado === "pagado" && <> · entrega: <strong>{ETIQUETA_ENTREGA[p.entregaEstado as EntregaEstado] ?? p.entregaEstado}</strong></>}
          </p>
          <p>Cliente: {cliente?.nombre ?? "sin nombre"} · {p.resourceId ?? "—"}</p>
          <p>
            {p.tipoEntrega === "delivery" ? `Delivery a ${p.zona ?? "—"} · ${p.direccion ?? "falta la dirección"}` : "Recojo en tienda"}
          </p>
          <p className="text-neutral-500">
            Creado {fechaCorta(p.creado)}
            {p.pagadoEn && ` · pagado ${fechaCorta(p.pagadoEn)}`}
            {p.entregadoEn && ` · entregado ${fechaCorta(p.entregadoEn)}`}
          </p>
        </section>
        <section className="overflow-x-auto rounded-lg bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <tbody>
              {items.map((i) => (
                <tr key={i.productoId} className="border-b">
                  <td className="p-3">{i.nombre}</td>
                  <td className="p-3 text-neutral-500">
                    {i.cantidad} × {bs(i.precioUnitarioBs)}
                  </td>
                  <td className="p-3 text-right">{bs(i.subtotalBs)}</td>
                </tr>
              ))}
              <tr>
                <td className="p-3 text-neutral-500" colSpan={2}>
                  Envío
                </td>
                <td className="p-3 text-right">{bs(p.envioBs)}</td>
              </tr>
              <tr className="font-semibold">
                <td className="p-3" colSpan={2}>
                  Total
                </td>
                <td className="p-3 text-right">{bs(p.totalBs)}</td>
              </tr>
            </tbody>
          </table>
        </section>
        <section className="rounded-lg bg-white p-4 text-sm shadow-sm">
          <h2 className="mb-2 font-semibold">Comprobantes</h2>
          {comprobantes.length === 0 && <p className="text-neutral-500">Todavía no envió comprobante.</p>}
          <ul className="space-y-1">
            {comprobantes.map((c) => (
              <li key={c.id}>
                #{c.id} · {c.estado} · {bs(c.montoBs)} · operación {c.nroOperacion ?? "—"}
                {c.motivoRechazo && <span className="text-red-700"> · motivo: {c.motivoRechazo}</span>}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
