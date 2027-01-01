import Link from "next/link";
import { Suspense } from "react";
import { resumenDeGestion } from "@/models/gestion";
import { GraficoVentas } from "@/views/panel/grafico-ventas";
import { ETIQUETA_PAGO, etiqueta } from "@/views/panel/textos";
import { MarcoPanel, Tarjeta, bs, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Resumen de ventas · ARM" };
type Props = { searchParams: Promise<{ dias?: string }> };

export default function Resumen(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Calculando indicadores…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("ver_panel");
  const pedido = Number((await searchParams).dias);
  const dias = [7, 30, 90].includes(pedido) ? pedido : 30;
  const r = await resumenDeGestion(s.tenantId, dias);
  const totalPedidosEstado = Math.max(1, Object.values(r.pedidosPorEstado).reduce((a, b) => a + b, 0));

  return (
    <MarcoPanel
      activa="resumen"
      sesion={s}
      titulo="Resumen de ventas"
      subtitulo="Una venta suma recién cuando usted cobra en mostrador o aprueba el comprobante; lo demás queda en «Por cobrar»."
      acciones={
        <div className="inline-flex rounded-xl border border-[var(--arm-border)] bg-white p-1 text-sm">
          {[7, 30, 90].map((d) => (
            <Link
              key={d}
              href={`/panel/resumen?dias=${d}`}
              className={`inline-flex min-h-11 lg:min-h-10 items-center rounded-lg px-3.5 font-medium transition-colors ${
                d === dias
                  ? "bg-[var(--arm-brand)] text-white"
                  : "text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
              }`}
            >
              {d} días
            </Link>
          ))}
        </div>
      }
    >
      {/* KPIs comerciales */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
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
        <Tarjeta titulo="Promedio por venta" valor={bs(r.ventas.ticketPromedio)} nota="Sobre ventas cobradas" />
        <Tarjeta
          titulo="Por cobrar"
          valor={bs(r.porCobrar.total)}
          nota={`${r.porCobrar.pedidos} ${r.porCobrar.pedidos === 1 ? "pedido pendiente" : "pedidos pendientes"}`}
          tono={r.porCobrar.pedidos ? "aviso" : "ok"}
          href="/panel/pedidos?estado=por_validar"
        />
      </section>

      {r.enviosCobrados.cantidad > 0 && (
        <p className="rounded-xl border border-[var(--arm-border)] bg-white px-4 py-2.5 text-sm text-[var(--arm-muted)] tabular-nums">
          Envíos cobrados: <strong className="font-semibold text-[var(--arm-ink)]">{bs(r.enviosCobrados.total)}</strong> · no incluidos en las ventas
        </p>
      )}

      {/* Evolución */}
      <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--arm-ink)]">
              {dias >= 90 ? `Ventas por semana (últimos ${dias} días)` : `Ventas por día (últimos ${r.porDia.length} días)`}
            </h2>
            <p className="text-sm text-[var(--arm-muted)]">
              Toque una barra o use las flechas del teclado para ver el detalle.
            </p>
          </div>
          <Link href="/panel/asistente" className="text-sm font-medium text-[var(--arm-brand)] underline">
            Consultar datos →
          </Link>
        </div>

        <GraficoVentas porDia={r.porDia} dias={dias} />

        {r.ventas.total === 0 && (
          <p className="mt-3 text-sm text-[var(--arm-muted)]">Aún no se registran ventas en este período.</p>
        )}
      </section>

      {/* Top productos + Pedidos por estado */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
          <h2 className="mb-3 text-base font-semibold text-[var(--arm-ink)]">Productos más vendidos</h2>
          {r.topProductos.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Sin ventas cobradas en estos {dias} días.</p>
          ) : (
            <ul className="divide-y divide-[var(--arm-border)] text-sm">
              {r.topProductos.map((t, idx) => (
                <li key={t.productoId} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <span className="mr-2 font-mono text-xs text-[var(--arm-muted)]">#{idx + 1}</span>
                    <span className="font-medium text-[var(--arm-ink)]">{t.nombre}</span>
                    <span className="tabular-nums ml-2 text-xs text-[var(--arm-muted)]">× {t.unidades} u.</span>
                  </div>
                  <span className="tabular-nums shrink-0 font-semibold text-[var(--arm-ink)]">{bs(t.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
          <h2 className="mb-3 text-base font-semibold text-[var(--arm-ink)]">Pedidos por estado</h2>
          {Object.keys(r.pedidosPorEstado).length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Aún no se crearon pedidos.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {Object.entries(r.pedidosPorEstado).map(([e, n]) => {
                const ancho = Math.max(4, Math.round((n / totalPedidosEstado) * 100));
                return (
                  <li key={e}>
                    <div className="mb-1 flex items-center justify-between">
                      <Link className="font-medium text-[var(--arm-brand)] hover:underline" href={`/panel/pedidos?estado=${e}`}>
                        {etiqueta(ETIQUETA_PAGO, e)}
                      </Link>
                      <span className="tabular-nums font-semibold text-[var(--arm-ink)]">{n}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--arm-bg)]">
                      <div className="h-full rounded-full bg-[var(--arm-brand)]" style={{ width: `${ancho}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Salud operativa */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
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
        <span className="text-[var(--arm-muted)]">
          Clientes compradores: <strong className="tabular-nums text-[var(--arm-ink)]">{r.clientes.total}</strong> · Frecuentes:{" "}
          <strong className="tabular-nums text-[var(--arm-ink)]">{r.clientes.recurrentes}</strong>
        </span>
        <Link href="/panel/clientes" className="font-medium text-[var(--arm-brand)] underline">
          Ver clientes →
        </Link>
      </div>
    </MarcoPanel>
  );
}
