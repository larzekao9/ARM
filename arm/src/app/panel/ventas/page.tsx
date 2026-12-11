import Link from "next/link";
import { Suspense } from "react";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { anularVentaPanel, registrarVentaMostradorPanel } from "@/controllers/panel";
import { hayControlDeStock } from "@/models/datos";
import { listarClientes } from "@/models/gestion";
import { listarVentas, reporteVentas, type MetodoPagoVenta, type OrigenVenta } from "@/models/ventas";
import { BotonSubmit } from "../../../views/panel/controles";
import { SelectorProductos } from "../../../views/panel/selector-productos";
import { AvisoBanner, MarcoPanel, Tarjeta, bs, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Ventas · ARM" };

type Props = {
  searchParams: Promise<{
    q?: string;
    origen?: string;
    metodo?: string;
    estado?: string;
    ok?: string;
    aviso?: string;
  }>;
};

export default function Ventas(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando ventas…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const METODOS: Record<MetodoPagoVenta, string> = {
  efectivo: "Efectivo",
  qr: "QR",
  transferencia: "Transferencia",
};

const ORIGENES: Record<OrigenVenta, string> = {
  mostrador: "Mostrador",
  pedido: "Pedido",
};

const campo =
  "mt-1 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none";

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("ventas");
  const { q = "", origen = "", metodo = "", estado = "", ok, aviso } = await searchParams;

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

  const opcionesProd = productos.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    precioBs: p.precioBs,
    stock: p.stock,
    controlado: hayControlDeStock(p.stock),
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

  return (
    <MarcoPanel
      activa="ventas"
      sesion={s}
      titulo="Ventas"
      subtitulo="Libro único de ventas (mostrador y pedidos cobrados). Toda venta baja stock al instante y toda anulación lo restituye sin borrar el registro."
    >
      {aviso && <AvisoBanner tipo="error" texto={aviso} />}
      {ok && <AvisoBanner tipo="ok" texto={ok} />}

      {/* KPIs de los últimos 30 días */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta titulo="Vendido neto (30 d)" valor={bs(rep.neto)} nota={`${rep.ventas} ${rep.ventas === 1 ? "venta" : "ventas"}`} />
        <Tarjeta titulo="Vendido bruto (30 d)" valor={bs(rep.vendido)} nota={`Ticket promedio ${bs(rep.ticketPromedio)}`} />
        <Tarjeta
          titulo="Reembolsado (30 d)"
          valor={bs(rep.reembolsado)}
          tono={rep.reembolsado > 0 ? "aviso" : "ok"}
          nota="Restado del total neto"
        />
        <Tarjeta titulo="Hoy (neto)" valor={bs(rep.hoy.neto)} nota={`${rep.hoy.ventas} ${rep.hoy.ventas === 1 ? "venta hoy" : "ventas hoy"}`} />
      </section>

      {/* Formulario de nueva venta de mostrador */}
      <details open={Boolean(aviso)} className="rounded-xl border border-[var(--arm-border)] bg-white">
        <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-sm font-semibold text-[#111917] select-none">
          <span>+ Registrar venta de mostrador</span>
          <span className="text-xs font-normal text-[var(--arm-muted)]">Cobra al instante · descuenta stock automáticamente</span>
        </summary>
        <form action={registrarVentaMostradorPanel} className="space-y-4 border-t border-[var(--arm-border)] bg-[#f8faf9] p-4">
          <input type="hidden" name="volver" value="/panel/ventas" />
          <div>
            <p className="mb-2 text-xs font-medium text-[#2c3834]">Productos</p>
            <SelectorProductos productos={opcionesProd} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-medium text-[#2c3834]">
              Método de pago
              <select name="metodoPago" defaultValue="efectivo" className={campo}>
                <option value="efectivo">Efectivo</option>
                <option value="qr">QR</option>
                <option value="transferencia">Transferencia</option>
              </select>
            </label>

            <label className="text-xs font-medium text-[#2c3834]">
              Cliente (opcional)
              <select name="resourceId" defaultValue="" className={campo}>
                <option value="">Mostrador (genérico)</option>
                {clientes
                  .filter((c) => c.resourceId !== "mostrador")
                  .map((c) => (
                    <option key={c.resourceId} value={c.resourceId}>
                      {c.nombre ? `${c.nombre} (${c.resourceId})` : c.resourceId}
                    </option>
                  ))}
              </select>
            </label>

            <label className="text-xs font-medium text-[#2c3834]">
              Descuento en Bs (opcional)
              <input name="descuentoBs" type="number" min={0} step="0.01" placeholder="0.00" className={campo} />
            </label>

            <label className="text-xs font-medium text-[#2c3834]">
              Motivo del descuento
              <input name="motivoDescuento" type="text" maxLength={200} placeholder="Obligatorio si aplica descuento" className={campo} />
            </label>
          </div>

          <div className="flex justify-end">
            <BotonSubmit cargandoTexto="Registrando venta…">Registrar venta</BotonSubmit>
          </div>
        </form>
      </details>

      {/* Filtros y búsqueda */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          <Link
            href={urlFiltro({ origen: "", metodo: "", estado: "" })}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              !origenValido && !metodoValido && !estadoValido
                ? "bg-[#0b5d4b] text-white"
                : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
            }`}
          >
            Todas
          </Link>
          {(Object.entries(ORIGENES) as Array<[OrigenVenta, string]>).map(([k, v]) => (
            <Link
              key={k}
              href={urlFiltro({ origen: origenValido === k ? "" : k })}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                origenValido === k ? "bg-[#0b5d4b] text-white" : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
              }`}
            >
              {v}
            </Link>
          ))}
          {(Object.entries(METODOS) as Array<[MetodoPagoVenta, string]>).map(([k, v]) => (
            <Link
              key={k}
              href={urlFiltro({ metodo: metodoValido === k ? "" : k })}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                metodoValido === k ? "bg-[#0b5d4b] text-white" : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
              }`}
            >
              {v}
            </Link>
          ))}
          <Link
            href={urlFiltro({ estado: estadoValido === "anulada" ? "" : "anulada" })}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              estadoValido === "anulada"
                ? "bg-[#0b5d4b] text-white"
                : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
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
            defaultValue={q}
            placeholder="Buscar código, pedido o cliente…"
            className="w-56 rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-sm text-[#111917] placeholder:text-neutral-400 focus:border-[#0b5d4b] focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-xs font-medium text-[#111917] hover:bg-[#eef1ef]"
          >
            Buscar
          </button>
        </form>
      </div>

      {/* Tabla de ventas */}
      <div className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[#f8faf9] text-xs font-semibold uppercase tracking-wide text-[var(--arm-muted)]">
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
                <tr key={v.codigo} className={v.estado === "anulada" ? "bg-neutral-50/70 text-neutral-500" : "hover:bg-[#f8faf9]"}>
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-[#111917]">
                    {v.codigo}
                    <div className="font-sans text-[11px] font-normal text-[var(--arm-muted)]">{v.unidades} u.</div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {v.origen === "pedido" && v.pedidoCodigo ? (
                      <Link href={`/panel/pedidos/${encodeURIComponent(v.pedidoCodigo)}`} className="font-medium text-[#0b5d4b] underline">
                        Pedido {v.pedidoCodigo}
                      </Link>
                    ) : (
                      <span>Mostrador</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">{v.cliente}</td>
                  <td className="px-4 py-3 text-xs">{METODOS[v.metodoPago as MetodoPagoVenta] ?? v.metodoPago}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    <span className="font-semibold text-[#111917]">{bs(v.totalBs)}</span>
                    {v.descuentoBs > 0 && (
                      <div className="text-[11px] text-amber-800" title={v.motivoDescuento ?? undefined}>
                        Desc. −{bs(v.descuentoBs)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span
                      className={`rounded-md px-2 py-0.5 font-medium ${
                        v.estado === "anulada"
                          ? "bg-neutral-200 text-neutral-700"
                          : "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                      }`}
                    >
                      {v.estado === "anulada" ? "Anulada" : "Completada"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">{fechaCorta(v.fecha)}</td>
                  <td className="px-4 py-3 text-right">
                    {v.estado === "completada" ? (
                      <details className="inline-block text-left">
                        <summary className="cursor-pointer rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50">
                          Anular
                        </summary>
                        <form action={anularVentaPanel.bind(null, v.codigo)} className="mt-2 flex flex-col gap-1.5 rounded-lg border border-red-200 bg-white p-2.5 shadow-sm">
                          <input type="hidden" name="volver" value="/panel/ventas" />
                          <input
                            name="motivo"
                            required
                            placeholder="Motivo de anulación"
                            className="w-48 rounded border border-[var(--arm-border)] px-2 py-1 text-xs text-[#111917]"
                          />
                          <BotonSubmit variante="peligro" chico cargandoTexto="Anulando…">
                            Confirmar anulación
                          </BotonSubmit>
                        </form>
                      </details>
                    ) : (
                      <span className="text-xs text-neutral-400">—</span>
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
