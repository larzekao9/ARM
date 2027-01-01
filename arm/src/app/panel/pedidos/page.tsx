import Link from "next/link";
import { Suspense } from "react";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { fotosDeProductos } from "@/models/catalogo";
import { hayControlDeStock } from "@/models/datos";
import { listarClientes, listarPedidos } from "@/models/gestion";
import { FormPedidoManual } from "@/views/panel/formularios/pedido-manual";
import { ETIQUETA_ENTREGA_PANEL, ETIQUETA_PAGO, contacto, etiqueta } from "@/views/panel/textos";
import { MarcoPanel, bs, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Pedidos · ARM" };
type Props = { searchParams: Promise<{ q?: string; estado?: string }> };

export default function Pedidos(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando pedidos…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ESTADOS_FILTRO: Record<string, string> = {
  pendiente: "Sin pagar",
  por_validar: "Por revisar",
  pagado: "Pagados",
  rechazado: "Rechazados",
  reembolsado: "Reembolsados",
  cancelado: "Cancelados",
};

const ESTILO_ESTADO: Record<string, string> = {
  pendiente: "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]",
  por_validar: "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]",
  pagado: "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]",
  rechazado: "bg-[var(--arm-danger-soft)] text-[var(--arm-danger-ink)]",
  reembolsado: "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]",
  cancelado: "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]",
};

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("pedidos");
  const { q = "", estado = "" } = await searchParams;
  const estadoValido = estado in ESTADOS_FILTRO ? estado : "";
  const [filas, productos, clientes] = await Promise.all([
    listarPedidos(s.tenantId, { q, estado: estadoValido || undefined, limite: 100 }),
    productosActivosCatalogo(s.tenantId),
    listarClientes(s.tenantId, { limite: 100 }),
  ]);

  const fotos = await fotosDeProductos(
    s.tenantId,
    productos.map((p) => p.id),
  );
  const urlFoto = (ref: string) => `/api/publico/fotos/${s.tenantId}/${ref.split("/").pop()}`;

  const opcionesProd = productos.map((p) => {
    const primera = fotos.get(p.id)?.[0];
    return {
      id: p.id,
      nombre: p.nombre,
      precioBs: p.precioBs,
      stock: p.stock,
      controlado: hayControlDeStock(p.stock),
      fotoUrl: primera ? urlFoto(primera.imagenRef) : null,
    };
  });

  const opcionesClientes = clientes
    .filter((c) => c.resourceId !== "mostrador")
    .map((c) => ({
      resourceId: c.resourceId,
      etiqueta: c.nombre ? `${c.nombre} (${contacto(c.resourceId)})` : contacto(c.resourceId),
      direccion: c.direccion ?? null,
    }));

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
      subtitulo="Abra cualquier pedido para ver su siguiente paso, pagos, envíos e historial."
    >
      {/* Nuevo pedido manual */}
      <details className="rounded-xl border border-[var(--arm-border)] bg-white">
        <summary className="flex min-h-12 cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
          <span>+ Nuevo pedido</span>
          <span className="text-sm font-normal text-[var(--arm-muted)]">Reserva stock y calcula montos desde el catálogo</span>
        </summary>
        <div className="border-t border-[var(--arm-border)] bg-[var(--arm-bg)]/50 p-4">
          <FormPedidoManual productos={opcionesProd} clientes={opcionesClientes} />
        </div>
      </details>

      {/* Filtros y buscador */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filtrar por estado">
          <Link
            href={urlEstado("")}
            className={`inline-flex min-h-11 lg:min-h-9 items-center rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
              !estadoValido
                ? "bg-[var(--arm-brand)] text-white"
                : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            }`}
          >
            Todos
          </Link>
          {Object.entries(ESTADOS_FILTRO).map(([k, v]) => (
            <Link
              key={k}
              href={urlEstado(k)}
              className={`inline-flex min-h-11 lg:min-h-9 items-center rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
                estadoValido === k
                  ? "bg-[var(--arm-brand)] text-white"
                  : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
              }`}
            >
              {v}
            </Link>
          ))}
        </div>

        <form method="get" className="flex gap-2">
          {estadoValido && <input type="hidden" name="estado" value={estadoValido} />}
          <input
            name="q"
            type="search"
            defaultValue={q}
            aria-label="Buscar pedidos"
            placeholder="Código P-0001, cliente o teléfono"
            className="min-h-11 lg:min-h-9 flex-1 sm:w-64 rounded-lg border border-[var(--arm-control)] bg-white px-3 py-1.5 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          />
          <button
            type="submit"
            className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-medium text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Buscar
          </button>
          {(q || estadoValido) && (
            <Link href="/panel/pedidos" className="inline-flex min-h-11 lg:min-h-9 items-center px-2 text-sm text-[var(--arm-muted)] hover:underline">
              Limpiar
            </Link>
          )}
        </form>
      </div>

      {/* Tarjetas en celular (< lg) */}
      <div className="space-y-2.5 lg:hidden">
        {filas.length === 0 ? (
          <p className="rounded-xl border border-[var(--arm-border)] bg-white p-6 text-center text-sm text-[var(--arm-muted)]">
            No se encontraron pedidos con ese criterio.
          </p>
        ) : (
          filas.map((p) => (
            <Link
              key={p.codigo}
              href={`/panel/pedidos/${p.codigo}`}
              className="block rounded-xl border border-[var(--arm-border)] bg-white p-4 transition-colors hover:border-[var(--arm-brand)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[var(--arm-brand)]">{p.codigo}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ESTILO_ESTADO[p.estado] ?? "bg-[var(--arm-surface-muted)]"}`}>
                      {etiqueta(ETIQUETA_PAGO, p.estado, ESTADOS_FILTRO[p.estado] ?? p.estado)}
                    </span>
                  </div>
                  <p className="mt-1 text-base font-semibold text-[var(--arm-ink)]">{p.cliente}</p>
                  <p className="text-sm text-[var(--arm-muted)]">
                    {p.tipoEntrega === "delivery" ? "Delivery" : "Recojo"} · {etiqueta(ETIQUETA_ENTREGA_PANEL, p.entregaEstado)}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--arm-muted)]">
                    {p.unidades} u. · {fechaCorta(p.creado)}
                  </p>
                </div>
                <p className="shrink-0 text-right text-xl font-bold tabular-nums text-[var(--arm-ink)]">
                  {p.entregaEstado === "por_cotizar" ? `${bs(p.totalBs)} + envío` : bs(p.totalBs)}
                </p>
              </div>
            </Link>
          ))
        )}
      </div>

      {/* Tabla en escritorio (>= lg) */}
      <div className="hidden overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white lg:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]">
            <tr>
              <th className="px-4 py-3">Pedido</th>
              <th className="px-4 py-3">Cliente</th>
              <th className="px-4 py-3">Pago</th>
              <th className="px-4 py-3">Entrega</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3">Fecha</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--arm-border)]">
            {filas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                  No se encontraron pedidos con ese criterio.
                </td>
              </tr>
            )}
            {filas.map((p) => (
              <tr key={p.codigo} className="hover:bg-[var(--arm-bg)]/50">
                <td className="px-4 py-3">
                  <Link className="font-mono font-semibold text-[var(--arm-brand)] hover:underline" href={`/panel/pedidos/${p.codigo}`}>
                    {p.codigo}
                  </Link>
                  <span className="tabular-nums ml-2 text-xs text-[var(--arm-muted)]">{p.unidades} u.</span>
                </td>
                <td className="px-4 py-3">
                  <p className="font-medium text-[var(--arm-ink)]">{p.cliente}</p>
                  {p.resourceId && <p className="text-xs text-[var(--arm-muted)]">{contacto(p.resourceId)}</p>}
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ESTILO_ESTADO[p.estado] ?? "bg-[var(--arm-surface-muted)]"}`}>
                    {etiqueta(ETIQUETA_PAGO, p.estado, ESTADOS_FILTRO[p.estado] ?? p.estado)}
                  </span>
                </td>
                <td className="px-4 py-3 text-sm text-[var(--arm-muted)]">
                  <span>{p.tipoEntrega === "delivery" ? "Delivery" : "Recojo en tienda"}</span>
                  <span className="ml-1.5 rounded-full bg-[var(--arm-bg)] px-2 py-0.5 text-xs font-medium text-[var(--arm-ink)]">
                    {etiqueta(ETIQUETA_ENTREGA_PANEL, p.entregaEstado)}
                  </span>
                </td>
                <td className="tabular-nums px-4 py-3 text-right font-semibold text-[var(--arm-ink)]">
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
