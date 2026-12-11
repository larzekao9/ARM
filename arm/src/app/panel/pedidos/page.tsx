import Link from "next/link";
import { Suspense } from "react";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { crearPedidoManualPanel } from "@/controllers/panel";
import { hayControlDeStock } from "@/models/datos";
import { ETIQUETA_ENTREGA, type EntregaEstado } from "@/models/pedidos";
import { listarClientes, listarPedidos } from "@/models/gestion";
import { BotonSubmit } from "../../../views/panel/controles";
import { SelectorProductos } from "../../../views/panel/selector-productos";
import { AvisoBanner, MarcoPanel, bs, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Pedidos · ARM" };
type Props = { searchParams: Promise<{ q?: string; estado?: string; aviso?: string; ok?: string }> };

export default function Pedidos(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando pedidos…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ESTADOS: Record<string, string> = {
  pendiente: "Sin pagar",
  por_validar: "Por validar",
  pagado: "Pagados",
  rechazado: "Rechazados",
  reembolsado: "Reembolsados",
  cancelado: "Cancelados",
};

const COLOR: Record<string, string> = {
  pendiente: "bg-amber-50 text-amber-900 ring-1 ring-amber-200",
  por_validar: "bg-sky-50 text-sky-900 ring-1 ring-sky-200",
  pagado: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
  rechazado: "bg-red-50 text-red-800 ring-1 ring-red-200",
  reembolsado: "bg-purple-50 text-purple-800 ring-1 ring-purple-200",
  cancelado: "bg-neutral-100 text-neutral-600 ring-1 ring-neutral-200",
};

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("pedidos");
  const { q = "", estado = "", aviso, ok } = await searchParams;
  const estadoValido = estado in ESTADOS ? estado : "";
  const [filas, productos, clientes] = await Promise.all([
    listarPedidos(s.tenantId, { q, estado: estadoValido || undefined, limite: 100 }),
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
  const campo =
    "mt-1 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none";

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
      subtitulo="Abra cualquier pedido para ver sus tres carriles, comprobantes, despachos con guía, devoluciones e historial."
    >
      {aviso && <AvisoBanner tipo="error" texto={aviso} />}
      {ok && <AvisoBanner tipo="ok" texto={ok} />}

      {/* Botón y formulario: Nuevo pedido manual (F3/F5) */}
      <details open={Boolean(aviso)} className="rounded-xl border border-[var(--arm-border)] bg-white">
        <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-sm font-semibold text-[#111917] select-none">
          <span>+ Nuevo pedido</span>
          <span className="text-xs font-normal text-[var(--arm-muted)]">Reserva stock · los montos se calculan desde el catálogo</span>
        </summary>
        <form action={crearPedidoManualPanel} className="space-y-4 border-t border-[var(--arm-border)] bg-[#f8faf9] p-4">
          <input type="hidden" name="volver" value="/panel/pedidos" />
          <div>
            <p className="mb-2 text-xs font-medium text-[#2c3834]">Productos</p>
            <SelectorProductos productos={opcionesProd} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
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
              Entrega
              <select name="tipoEntrega" defaultValue="recojo" className={campo}>
                <option value="recojo">Recojo en tienda</option>
                <option value="delivery">Delivery</option>
              </select>
            </label>
            <label className="text-xs font-medium text-[#2c3834]">
              Dirección (si es delivery)
              <input name="direccion" type="text" maxLength={200} placeholder="Calle, número, referencia…" className={campo} />
            </label>
          </div>
          <div className="flex justify-end">
            <BotonSubmit cargandoTexto="Creando pedido…">Crear pedido</BotonSubmit>
          </div>
        </form>
      </details>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Píldoras rápidas de estado */}
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filtrar por estado">
          <Link
            href={urlEstado("")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              !estadoValido ? "bg-[#0b5d4b] text-white" : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
            }`}
          >
            Todos
          </Link>
          {Object.entries(ESTADOS).map(([k, v]) => (
            <Link
              key={k}
              href={urlEstado(k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                estadoValido === k ? "bg-[#0b5d4b] text-white" : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
              }`}
            >
              {v}
            </Link>
          ))}
        </div>

        {/* Buscador */}
        <form method="get" className="flex gap-2">
          {estadoValido && <input type="hidden" name="estado" value={estadoValido} />}
          <input
            name="q"
            defaultValue={q}
            aria-label="Buscar pedidos"
            placeholder="Código P-0001, cliente o teléfono"
            className="w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-sm sm:w-64 focus:border-[#0b5d4b] focus:outline-none"
          />
          <button type="submit" className="cursor-pointer rounded-lg bg-[#111917] px-3.5 py-1.5 text-sm font-medium text-white hover:bg-neutral-800">
            Buscar
          </button>
          {(q || estadoValido) && (
            <Link href="/panel/pedidos" className="self-center text-xs text-[var(--arm-muted)] hover:underline">
              Limpiar
            </Link>
          )}
        </form>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-surface-muted)] text-xs font-medium text-[var(--arm-muted)]">
            <tr>
              <th className="px-4 py-3">Pedido</th>
              <th className="px-4 py-3">Cliente</th>
              <th className="px-4 py-3">Pago / Estado</th>
              <th className="px-4 py-3">Logística</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3">Fecha</th>
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                  No se encontraron pedidos con ese criterio.
                </td>
              </tr>
            )}
            {filas.map((p) => (
              <tr key={p.codigo} className="border-b border-[var(--arm-border)] last:border-0 hover:bg-neutral-50/80">
                <td className="px-4 py-3">
                  <Link className="font-mono font-semibold text-[#0b5d4b] hover:underline" href={`/panel/pedidos/${p.codigo}`}>
                    {p.codigo}
                  </Link>
                  <span className="tabular-nums ml-2 text-xs text-[var(--arm-muted)]">{p.unidades} u.</span>
                </td>
                <td className="px-4 py-3">
                  <p className="font-medium text-[#111917]">{p.cliente}</p>
                  {p.resourceId && <p className="font-mono text-xs text-[var(--arm-muted)]">{p.resourceId}</p>}
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${COLOR[p.estado] ?? "bg-neutral-100"}`}>
                    {ESTADOS[p.estado] ?? p.estado}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">
                  <span>{p.tipoEntrega === "delivery" ? `Delivery${p.zona ? ` · ${p.zona}` : ""}` : "Recojo en tienda"}</span>
                  {(p.estado === "pagado" || p.entregaEstado === "por_cotizar" || p.entregaEstado === "cotizado") && (
                    <span className="ml-1.5 rounded bg-sky-50 px-1.5 py-0.5 font-medium text-sky-900 ring-1 ring-sky-200">
                      {ETIQUETA_ENTREGA[p.entregaEstado as EntregaEstado] ?? p.entregaEstado}
                    </span>
                  )}
                </td>
                <td className="tabular-nums px-4 py-3 text-right font-medium">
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
