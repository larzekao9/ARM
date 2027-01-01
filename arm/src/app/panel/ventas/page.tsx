import Link from "next/link";
import { Suspense } from "react";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { fotosDeProductos } from "@/models/catalogo";
import { hayControlDeStock } from "@/models/datos";
import { listarClientes } from "@/models/gestion";
import { listarVentas, reporteVentas, type MetodoPagoVenta, type OrigenVenta } from "@/models/ventas";
import { FormAnularVenta } from "@/views/panel/formularios/acciones-pedido";
import { FormVentaMostrador } from "@/views/panel/formularios/venta-mostrador";
import { ETIQUETA_METODO_PAGO, ETIQUETA_ORIGEN_VENTA, ETIQUETA_VENTA_ESTADO, contacto, etiqueta } from "@/views/panel/textos";
import { MarcoPanel, Tarjeta, bs, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Ventas · ARM" };

type Props = {
  searchParams: Promise<{
    q?: string;
    origen?: string;
    metodo?: string;
    estado?: string;
    nueva?: string;
  }>;
};

export default function Ventas(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando ventas…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ROLES_DESCUENTO = new Set(["dueno", "admin", "administrador"]);

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("ventas");
  const { q = "", origen = "", metodo = "", estado = "", nueva } = await searchParams;

  const origenValido: OrigenVenta | undefined = origen === "mostrador" || origen === "pedido" ? origen : undefined;
  const metodoValido: MetodoPagoVenta | undefined =
    metodo === "efectivo" || metodo === "qr" || metodo === "transferencia" ? metodo : undefined;
  const estadoValido: "completada" | "anulada" | undefined =
    estado === "completada" || estado === "anulada" ? estado : undefined;

  const [filas, rep, productos, clientes] = await Promise.all([
    listarVentas(s.tenantId, { q, origen: origenValido, metodoPago: metodoValido, estado: estadoValido, limite: 100 }),
    reporteVentas(s.tenantId, 30),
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
    }));

  const urlFiltro = (patch: Partial<{ origen: string; metodo: string; estado: string }>) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    const o = patch.origen !== undefined ? patch.origen : origenValido ?? "";
    const m = patch.metodo !== undefined ? patch.metodo : metodoValido ?? "";
    const e = patch.estado !== undefined ? patch.estado : estadoValido ?? "";
    if (o) params.set("origen", o);
    if (m) params.set("metodo", m);
    if (e) params.set("estado", e);
    const qs = params.toString();
    return `/panel/ventas${qs ? `?${qs}` : ""}`;
  };

  const esVender = nueva === "1";

  const bloqueKpis = (
    <div className="space-y-2.5">
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tarjeta titulo="Vendido neto (30 d)" valor={bs(rep.neto)} nota={`${rep.ventas} ${rep.ventas === 1 ? "venta" : "ventas"}`} />
        <Tarjeta titulo="Vendido bruto (30 d)" valor={bs(rep.vendido)} nota={`Promedio ${bs(rep.ticketPromedio)}`} />
        <Tarjeta
          titulo="Reembolsado (30 d)"
          valor={bs(rep.reembolsado)}
          tono={rep.reembolsado > 0 ? "aviso" : "ok"}
          nota="Restado del total neto"
        />
        <Tarjeta titulo="Hoy (neto)" valor={bs(rep.hoy.neto)} nota={`${rep.hoy.ventas} ${rep.hoy.ventas === 1 ? "venta hoy" : "ventas hoy"}`} />
      </section>
      {rep.enviosCobrados.cantidad > 0 && (
        <p className="rounded-xl border border-[var(--arm-border)] bg-white px-4 py-2.5 text-sm text-[var(--arm-muted)] tabular-nums">
          Envíos cobrados: <strong className="font-semibold text-[var(--arm-ink)]">{bs(rep.enviosCobrados.total)}</strong> · no incluidos en las ventas
        </p>
      )}
    </div>
  );

  const bloqueFormulario = (
    <details open={esVender} className="rounded-xl border border-[var(--arm-border)] bg-white">
      <summary className="flex min-h-12 cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
        <span>+ Registrar venta de mostrador</span>
        <span className="text-sm font-normal text-[var(--arm-muted)]">Descuenta stock al instante</span>
      </summary>
      <div className="border-t border-[var(--arm-border)] bg-[var(--arm-bg)]/50 p-4">
        <FormVentaMostrador
          productos={opcionesProd}
          clientes={opcionesClientes}
          puedeDescuento={ROLES_DESCUENTO.has(s.rol)}
        />
      </div>
    </details>
  );

  return (
    <MarcoPanel
      activa="ventas"
      sesion={s}
      titulo={esVender ? "Vender" : "Ventas"}
      subtitulo="Ventas de mostrador y pedidos cobrados. Al cobrar se descuenta el stock y puede deshacerlo al instante."
    >
      {esVender ? (
        <>
          {bloqueFormulario}
          {bloqueKpis}
        </>
      ) : (
        <>
          {bloqueKpis}
          {bloqueFormulario}
        </>
      )}

      {/* Filtros y búsqueda */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          <Link
            href={urlFiltro({ origen: "", metodo: "", estado: "" })}
            className={`inline-flex min-h-11 lg:min-h-9 items-center rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
              !origenValido && !metodoValido && !estadoValido
                ? "bg-[var(--arm-brand)] text-white"
                : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            }`}
          >
            Todas
          </Link>
          {(Object.entries(ETIQUETA_ORIGEN_VENTA) as Array<[OrigenVenta, string]>).map(([k, v]) => (
            <Link
              key={k}
              href={urlFiltro({ origen: origenValido === k ? "" : k })}
              className={`inline-flex min-h-11 lg:min-h-9 items-center rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
                origenValido === k
                  ? "bg-[var(--arm-brand)] text-white"
                  : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
              }`}
            >
              {v}
            </Link>
          ))}
          {(Object.entries(ETIQUETA_METODO_PAGO) as Array<[MetodoPagoVenta, string]>).map(([k, v]) => (
            <Link
              key={k}
              href={urlFiltro({ metodo: metodoValido === k ? "" : k })}
              className={`inline-flex min-h-11 lg:min-h-9 items-center rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
                metodoValido === k
                  ? "bg-[var(--arm-brand)] text-white"
                  : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
              }`}
            >
              {v}
            </Link>
          ))}
          <Link
            href={urlFiltro({ estado: estadoValido === "anulada" ? "" : "anulada" })}
            className={`inline-flex min-h-11 lg:min-h-9 items-center rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
              estadoValido === "anulada"
                ? "bg-[var(--arm-brand)] text-white"
                : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            }`}
          >
            Anuladas
          </Link>
        </div>

        <form method="get" className="flex gap-2">
          {origenValido && <input type="hidden" name="origen" value={origenValido} />}
          {metodoValido && <input type="hidden" name="metodo" value={metodoValido} />}
          {estadoValido && <input type="hidden" name="estado" value={estadoValido} />}
          <input
            name="q"
            type="search"
            defaultValue={q}
            aria-label="Buscar ventas"
            placeholder="Código, pedido o cliente…"
            className="min-h-11 lg:min-h-9 flex-1 sm:w-56 rounded-lg border border-[var(--arm-control)] bg-white px-3 py-1.5 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          />
          <button
            type="submit"
            className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Buscar
          </button>
        </form>
      </div>

      {/* Tarjetas en celular (< lg) */}
      <div className="space-y-2.5 lg:hidden">
        {filas.length === 0 ? (
          <p className="rounded-xl border border-[var(--arm-border)] bg-white p-6 text-center text-sm text-[var(--arm-muted)]">
            No hay ventas que coincidan con el filtro.
          </p>
        ) : (
          filas.map((v) => (
            <article
              key={v.codigo}
              className={`rounded-xl border border-[var(--arm-border)] p-4 ${
                v.estado === "anulada" ? "bg-[var(--arm-bg)] text-[var(--arm-muted)]" : "bg-white"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[var(--arm-ink)]">{v.codigo}</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        v.estado === "anulada"
                          ? "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]"
                          : "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                      }`}
                    >
                      {etiqueta(ETIQUETA_VENTA_ESTADO, v.estado)}
                    </span>
                  </div>
                  <p className="mt-1 text-base font-medium text-[var(--arm-ink)]">{v.cliente}</p>
                  <p className="text-sm text-[var(--arm-muted)]">
                    {etiqueta(ETIQUETA_METODO_PAGO, v.metodoPago)} · {v.unidades} u. · {fechaCorta(v.fecha)}
                  </p>
                  {v.origen === "pedido" && v.pedidoCodigo && (
                    <Link
                      href={`/panel/pedidos/${encodeURIComponent(v.pedidoCodigo)}`}
                      className="mt-1 inline-block text-sm font-medium text-[var(--arm-brand)] underline"
                    >
                      Ver pedido {v.pedidoCodigo}
                    </Link>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xl font-bold tabular-nums text-[var(--arm-ink)]">{bs(v.totalBs)}</p>
                  {v.descuentoBs > 0 && (
                    <p className="text-xs text-[var(--arm-pend-soft-ink)]">Desc. −{bs(v.descuentoBs)}</p>
                  )}
                </div>
              </div>
              {v.estado === "completada" && (
                <div className="mt-3 flex justify-end border-t border-[var(--arm-border)] pt-3">
                  {v.origen === "pedido" && v.pedidoCodigo ? (
                    <Link
                      href={`/panel/pedidos/${encodeURIComponent(v.pedidoCodigo)}`}
                      className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-brand)] hover:bg-[var(--arm-bg)]"
                    >
                      Ver pedido
                    </Link>
                  ) : (
                    <FormAnularVenta codigo={v.codigo} totalTexto={bs(v.totalBs)} />
                  )}
                </div>
              )}
            </article>
          ))
        )}
      </div>

      {/* Tabla en escritorio (>= lg) */}
      <div className="hidden overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white lg:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]">
            <tr>
              <th className="px-4 py-3">Venta</th>
              <th className="px-4 py-3">Origen</th>
              <th className="px-4 py-3">Cliente</th>
              <th className="px-4 py-3">Pago</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3">Estado</th>
              <th className="px-4 py-3">Fecha</th>
              <th className="px-4 py-3 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--arm-border)]">
            {filas.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                  No hay ventas que coincidan con el filtro.
                </td>
              </tr>
            ) : (
              filas.map((v) => (
                <tr key={v.codigo} className={v.estado === "anulada" ? "bg-[var(--arm-bg)] text-[var(--arm-muted)]" : "hover:bg-[var(--arm-bg)]/50"}>
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-[var(--arm-ink)]">
                    {v.codigo}
                    <div className="font-sans text-xs font-normal text-[var(--arm-muted)]">{v.unidades} u.</div>
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {v.origen === "pedido" && v.pedidoCodigo ? (
                      <Link href={`/panel/pedidos/${encodeURIComponent(v.pedidoCodigo)}`} className="font-medium text-[var(--arm-brand)] underline">
                        Pedido {v.pedidoCodigo}
                      </Link>
                    ) : (
                      <span>Mostrador</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm">{v.cliente}</td>
                  <td className="px-4 py-3 text-sm">{etiqueta(ETIQUETA_METODO_PAGO, v.metodoPago)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    <span className="font-semibold text-[var(--arm-ink)]">{bs(v.totalBs)}</span>
                    {v.descuentoBs > 0 && (
                      <div className="text-xs text-[var(--arm-pend-soft-ink)]" title={v.motivoDescuento ?? undefined}>
                        Desc. −{bs(v.descuentoBs)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-semibold ${
                        v.estado === "anulada"
                          ? "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]"
                          : "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                      }`}
                    >
                      {etiqueta(ETIQUETA_VENTA_ESTADO, v.estado)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">{fechaCorta(v.fecha)}</td>
                  <td className="px-4 py-3 text-right">
                    {v.estado === "completada" ? (
                      v.origen === "pedido" && v.pedidoCodigo ? (
                        <Link
                          href={`/panel/pedidos/${encodeURIComponent(v.pedidoCodigo)}`}
                          className="inline-flex min-h-9 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3 text-xs font-medium text-[var(--arm-brand)] hover:bg-[var(--arm-bg)]"
                        >
                          Ver pedido
                        </Link>
                      ) : (
                        <FormAnularVenta codigo={v.codigo} totalTexto={bs(v.totalBs)} />
                      )
                    ) : (
                      <span className="text-xs text-[var(--arm-muted)]">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </MarcoPanel>
  );
}
