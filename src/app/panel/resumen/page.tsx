import { Suspense } from "react";
import { resumenDeGestion } from "@/mastra/gestion";
import { MenuPanel, Tarjeta, bs, sesionConPermiso } from "../ui";

export const metadata = { title: "Resumen · Nova" };
type Props = { searchParams: Promise<{ dias?: string }> };

export default function Resumen(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ETIQUETA_ESTADO: Record<string, string> = { pendiente_pago: "Sin pagar", por_validar: "Por validar", pagado: "Pagados", rechazado: "Rechazados", cancelado: "Cancelados" };

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("ver_panel");
  const pedido = Number((await searchParams).dias);
  const dias = [7, 30, 90].includes(pedido) ? pedido : 30;
  const r = await resumenDeGestion(s.tenantId, dias);
  const max = Math.max(1, ...r.porDia.map((d) => d.total));

  return (
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-5xl space-y-6 p-6 text-neutral-900">
        <header>
          <h1 className="text-xl font-semibold">Resumen de mi negocio</h1>
          <p className="text-sm text-neutral-500">Una venta cuenta cuando usted aprueba el pago. Lo demás está «por cobrar».</p>
        </header>
        <MenuPanel activa="resumen" rol={s.rol} />

        <div className="flex gap-2 text-sm">
          {[7, 30, 90].map((d) => (
            <a key={d} href={`/panel/resumen?dias=${d}`} className={`rounded px-3 py-1 ${d === dias ? "bg-neutral-800 text-white" : "bg-white shadow-sm"}`}>
              Últimos {d} días
            </a>
          ))}
        </div>

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tarjeta titulo={`Ventas (${dias} días)`} valor={bs(r.ventas.total)} nota={`${r.ventas.pedidos} ${r.ventas.pedidos === 1 ? "pedido pagado" : "pedidos pagados"}`} />
          <Tarjeta titulo="Hoy" valor={bs(r.hoy.total)} nota={`${r.hoy.pedidos} ${r.hoy.pedidos === 1 ? "pedido pagado" : "pedidos pagados"} hoy`} />
          <Tarjeta titulo="Ticket promedio" valor={bs(r.ventas.ticketPromedio)} nota="por pedido pagado" />
          <Tarjeta titulo="Por cobrar" valor={bs(r.porCobrar.total)} nota={`${r.porCobrar.pedidos} ${r.porCobrar.pedidos === 1 ? "pedido" : "pedidos"} sin pagar o por validar`} tono={r.porCobrar.pedidos ? "aviso" : "ok"} />
        </section>

        <section className="rounded-lg bg-white p-4 shadow-sm">
          <h2 className="mb-3 font-semibold">Ventas por día (últimos {r.porDia.length})</h2>
          <div className="flex h-36 items-end gap-1">
            {r.porDia.map((d) => (
              <div key={d.dia} className="flex flex-1 flex-col items-center justify-end" title={`${d.dia}: ${bs(d.total)} · ${d.pedidos} pedidos`}>
                <div className="w-full rounded-t bg-sky-600" style={{ height: `${Math.max(d.total > 0 ? 4 : 1, (d.total / max) * 100)}%` }} />
                <span className="mt-1 text-[10px] text-neutral-500">{d.dia.slice(8)}</span>
              </div>
            ))}
          </div>
          {r.ventas.total === 0 && <p className="mt-2 text-sm text-neutral-500">Todavía no hay ventas pagadas en este período.</p>}
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-lg bg-white p-4 shadow-sm">
            <h2 className="mb-2 font-semibold">Lo que más se vendió</h2>
            {r.topProductos.length === 0 && <p className="text-sm text-neutral-500">Sin ventas todavía.</p>}
            <ul className="space-y-1 text-sm">
              {r.topProductos.map((t) => (
                <li key={t.productoId} className="flex justify-between gap-3">
                  <span>
                    {t.nombre} <span className="text-xs text-neutral-500">× {t.unidades}</span>
                  </span>
                  <span className="font-medium">{bs(t.total)}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-lg bg-white p-4 shadow-sm">
            <h2 className="mb-2 font-semibold">Pedidos por estado</h2>
            <ul className="space-y-1 text-sm">
              {Object.entries(r.pedidosPorEstado).map(([e, n]) => (
                <li key={e} className="flex justify-between">
                  <a className="underline" href={`/panel/pedidos?estado=${e}`}>
                    {ETIQUETA_ESTADO[e] ?? e}
                  </a>
                  <span className="font-medium">{n}</span>
                </li>
              ))}
              {Object.keys(r.pedidosPorEstado).length === 0 && <li className="text-neutral-500">Sin pedidos.</li>}
            </ul>
          </section>
        </div>

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tarjeta titulo="Productos activos" valor={String(r.catalogo.activos)} nota={`valor del stock: ${bs(r.catalogo.valorInventarioBs)}`} />
          <Tarjeta titulo="Agotados" valor={String(r.catalogo.agotados)} tono={r.catalogo.agotados ? "alerta" : "ok"} nota="stock en 0" />
          <Tarjeta titulo="Stock bajo" valor={String(r.catalogo.stockBajo)} tono={r.catalogo.stockBajo ? "aviso" : "ok"} nota="3 unidades o menos" />
          <Tarjeta titulo="Entregas pendientes" valor={String(r.entregasPendientes)} tono={r.entregasPendientes ? "aviso" : "ok"} nota="pagados sin entregar" />
        </section>
        <p className="text-sm text-neutral-600">
          Clientes que ya compraron: <strong>{r.clientes.total}</strong> · repiten compra: <strong>{r.clientes.recurrentes}</strong>
        </p>
      </main>
    </div>
  );
}
