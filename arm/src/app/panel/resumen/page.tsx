import Link from "next/link";
import { Suspense } from "react";
import { resumenDeGestion } from "@/models/gestion";
import { MarcoPanel, Tarjeta, bs, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Resumen de ventas · ARM" };
type Props = { searchParams: Promise<{ dias?: string }> };

export default function Resumen(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Calculando indicadores…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ETIQUETA_ESTADO: Record<string, string> = {
  pendiente: "Sin pagar",
  por_validar: "Comprobante por validar",
  pagado: "Pagados",
  rechazado: "Pago rechazado",
  reembolsado: "Reembolsados",
  cancelado: "Cancelados",
};

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("ver_panel");
  const pedido = Number((await searchParams).dias);
  const dias = [7, 30, 90].includes(pedido) ? pedido : 30;
  const r = await resumenDeGestion(s.tenantId, dias);
  const max = Math.max(1, ...r.porDia.map((d) => d.total));
  const totalPedidosEstado = Math.max(1, Object.values(r.pedidosPorEstado).reduce((a, b) => a + b, 0));

  return (
    <MarcoPanel
      activa="resumen"
      sesion={s}
      titulo="Resumen financiero y operativo"
      subtitulo="Todas las cifras son calculadas en base de datos por el ARM. Una venta suma recién cuando usted aprueba el comprobante; el resto permanece en «Por cobrar»."
      acciones={
        <div className="inline-flex rounded-xl border border-[var(--arm-border)] bg-white p-1 text-xs">
          {[7, 30, 90].map((d) => (
            <Link
              key={d}
              href={`/panel/resumen?dias=${d}`}
              className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                d === dias ? "bg-[#0b5d4b] text-white" : "text-[#2c3834] hover:bg-[#f2f5f3]"
              }`}
            >
              {d} días
            </Link>
          ))}
        </div>
      }
    >
      {/* KPIs comerciales */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta
          titulo={`Ventas netas (${dias} d)`}
          valor={bs(r.ventas.neto)}
          nota={
            r.ventas.reembolsado > 0
              ? `Vendido ${bs(r.ventas.vendido)} − Reembolsado ${bs(r.ventas.reembolsado)} (${r.ventas.pedidos} ${r.ventas.pedidos === 1 ? "venta" : "ventas"})`
              : `${r.ventas.pedidos} ${r.ventas.pedidos === 1 ? "venta cobrada" : "ventas cobradas"}`
          }
          href="/panel/pedidos?estado=pagado"
        />
        <Tarjeta
          titulo="Vendido hoy (neto)"
          valor={bs(r.hoy.neto)}
          nota={
            r.hoy.reembolsado > 0
              ? `Vendido ${bs(r.hoy.vendido)} − Reembolsado ${bs(r.hoy.reembolsado)}`
              : `${r.hoy.pedidos} ${r.hoy.pedidos === 1 ? "venta hoy" : "ventas hoy"}`
          }
        />
        <Tarjeta titulo="Ticket promedio" valor={bs(r.ventas.ticketPromedio)} nota="Promedio por venta cobrada" />
        <Tarjeta
          titulo="Por cobrar"
          valor={bs(r.porCobrar.total)}
          nota={`${r.porCobrar.pedidos} ${r.porCobrar.pedidos === 1 ? "pedido pendiente/por validar" : "pedidos pendientes/por validar"}`}
          tono={r.porCobrar.pedidos ? "aviso" : "ok"}
          href="/panel/pedidos?estado=por_validar"
        />
      </section>

      {/* Evolución diaria */}
      <section className="rounded-xl border border-[var(--arm-border)] bg-white p-5">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#111917]">Evolución diaria (últimos {r.porDia.length} días)</h2>
            <p className="text-xs text-[var(--arm-muted)]">Pase el cursor sobre cada barra para ver fecha, monto y cantidad de pedidos.</p>
          </div>
          <Link href="/panel/asistente" className="text-xs font-medium text-[#0b5d4b] underline">
            Hacer una consulta específica →
          </Link>
        </div>

        <div className="flex h-40 items-end gap-1.5 pt-4">
          {r.porDia.map((d) => {
            const pct = Math.max(d.total > 0 ? 6 : 2, (d.total / max) * 100);
            return (
              <div
                key={d.dia}
                className="group flex h-full flex-1 flex-col items-center justify-end"
                title={`${d.dia}: ${bs(d.total)} (${d.pedidos} ${d.pedidos === 1 ? "pedido" : "pedidos"})`}
              >
                <div
                  className={`w-full rounded-t transition-colors ${
                    d.total > 0 ? "bg-[#0b5d4b] group-hover:bg-[#084739]" : "bg-[#e5eae7]"
                  }`}
                  style={{ height: `${pct}%` }}
                />
                <span className="tabular-nums mt-1.5 text-[10px] text-[var(--arm-muted)]">{d.dia.slice(5)}</span>
              </div>
            );
          })}
        </div>
        {r.ventas.total === 0 && (
          <p className="mt-3 text-xs text-[var(--arm-muted)]">Aún no se registran pagos aprobados en este período.</p>
        )}
      </section>

      {/* Top productos + Pedidos por estado */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-[var(--arm-border)] bg-white p-5">
          <h2 className="mb-3 text-base font-semibold text-[#111917]">Productos con mayor facturación</h2>
          {r.topProductos.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Sin ventas cobradas en estos {dias} días.</p>
          ) : (
            <ul className="divide-y divide-[var(--arm-border)] text-sm">
              {r.topProductos.map((t, idx) => (
                <li key={t.productoId} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <span className="mr-2 font-mono text-xs text-[var(--arm-muted)]">#{idx + 1}</span>
                    <span className="font-medium text-[#111917]">{t.nombre}</span>
                    <span className="tabular-nums ml-2 text-xs text-[var(--arm-muted)]">× {t.unidades} unid.</span>
                  </div>
                  <span className="tabular-nums shrink-0 font-semibold text-[#111917]">{bs(t.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-[var(--arm-border)] bg-white p-5">
          <h2 className="mb-3 text-base font-semibold text-[#111917]">Distribución histórica de pedidos</h2>
          {Object.keys(r.pedidosPorEstado).length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Aún no se crearon pedidos.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {Object.entries(r.pedidosPorEstado).map(([e, n]) => {
                const ancho = Math.max(4, Math.round((n / totalPedidosEstado) * 100));
                return (
                  <li key={e}>
                    <div className="mb-1 flex items-center justify-between">
                      <Link className="font-medium text-[#0b5d4b] hover:underline" href={`/panel/pedidos?estado=${e}`}>
                        {ETIQUETA_ESTADO[e] ?? e}
                      </Link>
                      <span className="tabular-nums font-semibold text-[#111917]">{n}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#eef1ef]">
                      <div className="h-full rounded-full bg-[#0b5d4b]" style={{ width: `${ancho}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Salud operativa */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta
          titulo="Catálogo activo"
          valor={String(r.catalogo.activos)}
          nota={`Valorizado en ${bs(r.catalogo.valorInventarioBs)}`}
          href="/panel/catalogo"
        />
        <Tarjeta
          titulo="Productos agotados"
          valor={String(r.catalogo.agotados)}
          tono={r.catalogo.agotados ? "alerta" : "ok"}
          nota="En 0 existencias"
          href="/panel/inventario?ver=agotados"
        />
        <Tarjeta
          titulo="Stock bajo"
          valor={String(r.catalogo.stockBajo)}
          tono={r.catalogo.stockBajo ? "aviso" : "ok"}
          nota="3 unidades o menos"
          href="/panel/inventario?ver=reponer"
        />
        <Tarjeta
          titulo="Entregas en curso"
          valor={String(r.entregasPendientes)}
          tono={r.entregasPendientes ? "aviso" : "ok"}
          nota="Pagados pendientes de entrega"
          href="/panel"
        />
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arm-border)] bg-white px-4 py-3 text-sm">
        <span className="text-[#2c3834]">
          Base de clientes compradores: <strong className="tabular-nums text-[#111917]">{r.clientes.total}</strong> · Recurrentes:{" "}
          <strong className="tabular-nums text-[#111917]">{r.clientes.recurrentes}</strong>
        </span>
        <Link href="/panel/clientes" className="text-xs font-medium text-[#0b5d4b] underline">
          Abrir directorio de clientes →
        </Link>
      </div>
    </MarcoPanel>
  );
}
