import Link from "next/link";
import { Suspense } from "react";
import { cargarHoy, type TarjetaHoy } from "@/controllers/hoy";
import { cargarInicio } from "@/controllers/inicio";
import { puede } from "@/controllers/permisos";
import { listarPedidos } from "@/models/gestion";
import { FormAtencionCliente, FormResolverTareaDevolucion } from "@/views/panel/formularios/acciones-pedido";
import { BloqueSiguientePaso } from "@/views/panel/pedido/bloque-siguiente-paso";
import { ETIQUETA_ENTREGA_PANEL, ETIQUETA_PAGO, contacto, etiqueta } from "@/views/panel/textos";
import { MarcoPanel, bs, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Hoy · ARM" };

export default function Panel() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

const ESTILO_ESTADO: Record<string, string> = {
  pendiente: "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]",
  por_validar: "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]",
  pagado: "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]",
  rechazado: "bg-[var(--arm-danger-soft)] text-[var(--arm-danger-ink)]",
  reembolsado: "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]",
  cancelado: "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]",
};

function TarjetaPedidoHoy({
  t,
  costosRecientes,
  puedePagos,
}: {
  t: TarjetaHoy;
  costosRecientes: number[];
  puedePagos: boolean;
}) {
  const montoPrincipal = t.comprobante?.concepto === "envio" ? t.comprobante.esperadoBs : t.totalBs;
  const primeraFoto = t.items.find((i) => i.fotoUrl)?.fotoUrl ?? null;

  return (
    <article className="space-y-3 rounded-2xl border border-[var(--arm-border)] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {primeraFoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={primeraFoto}
              alt={t.items[0]?.nombre ?? t.codigo}
              className="size-12 shrink-0 rounded-xl border border-[var(--arm-border)] object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-[var(--arm-bg)] font-mono text-xs font-semibold text-[var(--arm-muted)]"
            >
              {t.codigo.slice(-4)}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[var(--arm-pend-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--arm-pend-soft-ink)]">
                {t.paso.titulo}
              </span>
              <Link
                href={`/panel/pedidos/${t.codigo}`}
                className="inline-flex min-h-11 items-center font-mono text-xs font-semibold text-[var(--arm-brand)] hover:underline"
              >
                {t.codigo}
              </Link>
            </div>
            <h3 className="mt-1 text-base font-semibold text-[var(--arm-ink)]">{t.cliente}</h3>
            <p className="text-sm text-[var(--arm-muted)]">
              {t.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(", ")}
            </p>
            <p className="mt-0.5 text-xs text-[var(--arm-muted)]">
              {t.tipoEntrega === "delivery" ? "Delivery" : "Recojo en tienda"} · {contacto(t.resourceId)} ·{" "}
              {fechaCorta(t.creado)}
            </p>
          </div>
        </div>
        <p className="shrink-0 text-right text-2xl font-bold tabular-nums text-[var(--arm-ink)]">
          {bs(montoPrincipal)}
        </p>
      </div>

      <div className="border-t border-[var(--arm-border)] pt-3">
        <BloqueSiguientePaso
          codigo={t.codigo}
          paso={t.paso}
          pagoEstado={t.pagoEstado}
          entregaEstado={t.entregaEstado}
          subtotalBs={t.subtotalBs}
          pendienteDevolverBs={t.pendienteDevolverBs}
          costosRecientes={costosRecientes}
          comprobante={t.comprobante}
          cotizacion={t.cotizacion}
          devolucion={t.devolucion}
          envioAbierto={t.envioAbierto}
          puedePagos={puedePagos}
          volver="/panel"
          mostrarEnlaceDetalle
        />
      </div>

      <div className="flex justify-end">
        <Link
          href={`/panel/pedidos/${t.codigo}`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--arm-brand)] hover:underline"
        >
          Ver ficha completa →
        </Link>
      </div>
    </article>
  );
}

async function Contenido() {
  const sesion = await sesionConPermiso("ver_panel");
  const TENANT = sesion.tenantId;
  const puedePagos = puede(sesion.rol, "pagos");

  const [hoy, recientes, inicio] = await Promise.all([
    cargarHoy(TENANT),
    listarPedidos(TENANT, { limite: 8 }),
    cargarInicio(TENANT),
  ]);

  const { atenciones, tareasDevolucion, leToca, esperaCliente, totalLeToca, costosRecientes, avisosFallidos } = hoy;
  const faltanNecesarios = inicio.pasos.filter((p) => p.necesario && !p.hecho).length;
  const tieneProductos = inicio.pasos.find((p) => p.clave === "productos")?.hecho ?? false;

  return (
    <MarcoPanel
      activa="pendientes"
      sesion={sesion}
      titulo="Hoy"
      subtitulo={
        totalLeToca > 0
          ? `${totalLeToca} ${totalLeToca === 1 ? "tarea le espera" : "tareas le esperan"}. Empiece por la primera.`
          : !inicio.listo
            ? "Complete estos pasos para empezar a vender."
            : "Todo está al día."
      }
      acciones={
        tieneProductos ? (
          <Link
            href="/panel/ventas?nueva=1"
            className="inline-flex min-h-11 items-center rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            + Vender en mostrador
          </Link>
        ) : (
          <Link
            href="/panel/catalogo?nuevo=1"
            className="inline-flex min-h-11 items-center rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Agregar su primer producto
          </Link>
        )
      }
    >
      {/* 0. Alarma de avisos a clientes (no suma al contador de tareas) */}
      {avisosFallidos > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] px-4 py-3 text-sm font-medium text-[var(--arm-pend-soft-ink)]"
        >
          <span>
            {avisosFallidos === 1
              ? "1 aviso no llegó a su cliente"
              : `${avisosFallidos} avisos no llegaron a sus clientes`}
          </span>
          <Link href="/panel/eventos" className="font-semibold text-[var(--arm-brand)] underline">
            Avisos a clientes →
          </Link>
        </div>
      )}

      {/* 1. Clientes que piden hablar con una persona (tarea aparte de los pedidos; siempre antes de la guía) */}
      {atenciones.length > 0 && (
        <section aria-label="Clientes esperando atención" className="space-y-3">
          <h2 className="text-base font-semibold text-[var(--arm-ink)]">
            Clientes esperando atención ({atenciones.length})
          </h2>
          <div className="space-y-2.5">
            {atenciones.map((a) => (
              <article
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--arm-pend)] bg-white p-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-base font-semibold text-[var(--arm-ink)]">
                    {a.resumen}
                    {a.pedidoCodigo && (
                      <>
                        {" · "}
                        <Link href={`/panel/pedidos/${a.pedidoCodigo}`} className="font-mono text-[var(--arm-brand)] hover:underline">
                          {a.pedidoCodigo}
                        </Link>
                      </>
                    )}
                  </p>
                  {a.detalle && <p className="text-sm text-[var(--arm-muted)]">{a.detalle}</p>}
                  <p className="text-xs text-[var(--arm-muted)]">
                    {contacto(a.resourceId)} · {fechaCorta(a.creado)}
                    {a.atendidoPor && (
                      <span className="ml-2 rounded-full bg-[var(--arm-brand-soft)] px-2 py-0.5 font-semibold text-[var(--arm-brand-soft-ink)]">
                        Atendiendo: {a.atendidoPor}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/panel/conversaciones?q=${encodeURIComponent(a.resourceId)}`}
                    className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                  >
                    Abrir chat
                  </Link>
                  {!a.atendidoPor && <FormAtencionCliente tareaId={a.id} modo="tomar" />}
                  <FormAtencionCliente tareaId={a.id} modo="atender" />
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 1b. Devoluciones de dinero pendientes (ej. pago duplicado o cancelado con comprobante por validar) */}
      {tareasDevolucion.length > 0 && (
        <section aria-label="Devoluciones por resolver" className="space-y-3">
          <h2 className="text-base font-semibold text-[var(--arm-ink)]">
            Devoluciones por resolver ({tareasDevolucion.length})
          </h2>
          <div className="space-y-2.5">
            {tareasDevolucion.map((t) => (
              <article
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--arm-pend)] bg-white p-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-base font-semibold text-[var(--arm-ink)]">{t.resumen}</p>
                  <p className="text-xs text-[var(--arm-muted)]">
                    {contacto(t.resourceId)} · {fechaCorta(t.creado)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {t.pedidoCodigo && (
                    <Link
                      href={`/panel/pedidos/${encodeURIComponent(t.pedidoCodigo)}`}
                      className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                    >
                      Ver pedido
                    </Link>
                  )}
                  <FormResolverTareaDevolucion tareaId={t.id} />
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 2. Le toca a usted (una tarjeta por pedido) */}
      {leToca.length > 0 && (
        <section aria-label="Le toca a usted" className="space-y-3">
          <h2 className="text-base font-semibold text-[var(--arm-ink)]">
            Le toca a usted ({leToca.length})
          </h2>
          <div className="space-y-3">
            {leToca.map((t) => (
              <TarjetaPedidoHoy key={t.codigo} t={t} costosRecientes={costosRecientes} puedePagos={puedePagos} />
            ))}
          </div>
        </section>
      )}

      {/* Guía de inicio (después de las tareas reales de clientes; visible mientras falte algún paso necesario) */}
      {!inicio.listo && (
        <section aria-label="Primeros pasos" className="space-y-3 rounded-2xl border border-[var(--arm-brand)] bg-white p-5">
          <div>
            <h2 className="text-base font-semibold text-[var(--arm-ink)]">
              {faltanNecesarios === 1
                ? "Le falta 1 paso para empezar a vender"
                : `Le faltan ${faltanNecesarios} pasos para empezar a vender`}
            </h2>
            <p className="mt-0.5 text-sm text-[var(--arm-muted)]">
              Complete lo necesario para recibir pedidos. Lo opcional puede hacerlo después.
            </p>
          </div>
          <ul className="divide-y divide-[var(--arm-border)] rounded-xl border border-[var(--arm-border)]">
            {inicio.pasos.map((paso) => (
              <li key={paso.clave}>
                <Link
                  href={paso.href}
                  className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors hover:bg-[var(--arm-bg)]"
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                        paso.hecho
                          ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                          : paso.necesario
                            ? "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]"
                            : "bg-[var(--arm-bg)] text-[var(--arm-muted)]"
                      }`}
                    >
                      {paso.hecho ? "✓" : "•"}
                    </span>
                    <span className={paso.hecho ? "text-[var(--arm-muted)] line-through" : "font-medium text-[var(--arm-ink)]"}>
                      {paso.titulo}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-[var(--arm-brand)]">
                    {paso.hecho ? "Listo" : "Completar →"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {totalLeToca === 0 && inicio.listo && tieneProductos && (
        <section className="rounded-2xl bg-[var(--arm-brand-soft)] p-5 text-[var(--arm-brand-soft-ink)]">
          <h2 className="text-base font-semibold">Todo está al día</h2>
          <p className="mt-1 text-sm">
            No hay clientes esperando respuesta, pagos por revisar, envíos por cotizar ni entregas pendientes.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              href="/panel/resumen"
              className="inline-flex min-h-11 items-center rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)]"
            >
              Ver resumen de ventas
            </Link>
            <Link
              href="/panel/inventario"
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            >
              Revisar inventario
            </Link>
          </div>
        </section>
      )}

      {/* 3. Esperando al cliente (plegado) */}
      {esperaCliente.length > 0 && (
        <details className="rounded-2xl border border-[var(--arm-border)] bg-white">
          <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
            <span>Esperando al cliente ({esperaCliente.length})</span>
            <span className="text-sm font-normal text-[var(--arm-muted)]">No requieren acción ahora</span>
          </summary>
          <div className="space-y-3 border-t border-[var(--arm-border)] bg-[var(--arm-bg)]/50 p-4">
            {esperaCliente.map((t) => (
              <TarjetaPedidoHoy key={t.codigo} t={t} costosRecientes={costosRecientes} puedePagos={puedePagos} />
            ))}
          </div>
        </details>
      )}

      {/* 4. Últimos pedidos (tarjetas en celular, tabla en escritorio) */}
      <section className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[var(--arm-ink)]">Últimos pedidos</h2>
          <Link href="/panel/pedidos" className="text-sm font-medium text-[var(--arm-brand)] hover:underline">
            Ver todos →
          </Link>
        </div>

        {/* Tarjetas celular */}
        <div className="space-y-2 lg:hidden">
          {recientes.length === 0 ? (
            <p className="rounded-xl border border-[var(--arm-border)] bg-white p-6 text-center text-sm text-[var(--arm-muted)]">
              Aún no se registraron pedidos.
            </p>
          ) : (
            recientes.map((p) => (
              <Link
                key={p.codigo}
                href={`/panel/pedidos/${p.codigo}`}
                className="block rounded-xl border border-[var(--arm-border)] bg-white p-3.5 transition-colors hover:border-[var(--arm-brand)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-[var(--arm-brand)]">{p.codigo}</span>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ESTILO_ESTADO[p.estado] ?? "bg-[var(--arm-surface-muted)]"}`}>
                        {etiqueta(ETIQUETA_PAGO, p.estado)}
                      </span>
                    </div>
                    <p className="mt-1 text-base font-medium text-[var(--arm-ink)]">{p.cliente}</p>
                    <p className="text-sm text-[var(--arm-muted)]">
                      {p.tipoEntrega === "delivery" ? "Delivery" : "Recojo"} · {etiqueta(ETIQUETA_ENTREGA_PANEL, p.entregaEstado)}
                    </p>
                    <p className="text-xs text-[var(--arm-muted)]">{fechaCorta(p.creado)}</p>
                  </div>
                  <p className="shrink-0 text-right text-lg font-bold tabular-nums text-[var(--arm-ink)]">
                    {p.entregaEstado === "por_cotizar" ? `${bs(p.totalBs)} + envío` : bs(p.totalBs)}
                  </p>
                </div>
              </Link>
            ))
          )}
        </div>

        {/* Tabla escritorio */}
        <div className="hidden overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white lg:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]">
              <tr>
                <th className="px-4 py-2.5">Pedido</th>
                <th className="px-4 py-2.5">Cliente</th>
                <th className="px-4 py-2.5">Pago</th>
                <th className="px-4 py-2.5">Entrega</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5">Fecha</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--arm-border)]">
              {recientes.map((p) => (
                <tr key={p.codigo} className="hover:bg-[var(--arm-bg)]/50">
                  <td className="px-4 py-3 font-mono font-semibold">
                    <Link href={`/panel/pedidos/${p.codigo}`} className="text-[var(--arm-brand)] hover:underline">
                      {p.codigo}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-medium text-[var(--arm-ink)]">{p.cliente}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ESTILO_ESTADO[p.estado] ?? "bg-[var(--arm-surface-muted)]"}`}>
                      {etiqueta(ETIQUETA_PAGO, p.estado)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-[var(--arm-muted)]">
                    {p.tipoEntrega === "delivery" ? "Delivery" : "Recojo en tienda"} · {etiqueta(ETIQUETA_ENTREGA_PANEL, p.entregaEstado)}
                  </td>
                  <td className="tabular-nums px-4 py-3 text-right font-semibold text-[var(--arm-ink)]">
                    {p.entregaEstado === "por_cotizar" ? `${bs(p.totalBs)} + envío` : bs(p.totalBs)}
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">{fechaCorta(p.creado)}</td>
                </tr>
              ))}
              {recientes.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                    Aún no se registraron pedidos.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </MarcoPanel>
  );
}
