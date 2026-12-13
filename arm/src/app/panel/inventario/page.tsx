import Link from "next/link";
import { Suspense } from "react";
import { leerMovimientos, leerInventario, horasDeReserva, type FilaInventario } from "@/models/inventario";
import { liberarReservasVencidas } from "@/models/pedidos";
import { ExcelInventario } from "../../../views/panel/excel-inventario";
import { FilaProducto } from "../../../views/panel/inventario";
import { AvisoBanner, MarcoPanel, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Inventario · ARM" };

type Props = { searchParams: Promise<{ q?: string; error?: string; ver?: string }> };

export default function Inventario(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando inventario…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const ETIQUETA: Record<string, string> = {
  reserva: "Reserva por pedido",
  liberacion: "Reserva liberada",
  entrada: "Entrada (+)",
  salida: "Salida (−)",
  ajuste: "Conteo físico",
  carga: "Carga inicial",
  devolucion: "Devolución recibida",
};

function estaBajoMinimo(p: FilaInventario): boolean {
  if (!p.activo || !p.controlado || p.stock === 0) return false;
  const umbral = p.stockMinimo > 0 ? p.stockMinimo : 3;
  return p.stock <= umbral;
}

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("inventario");
  const { q = "", error, ver = "activos" } = await searchParams;

  // Al abrir el inventario se devuelven las reservas vencidas para mostrar existencias al día.
  const liberados = await liberarReservasVencidas(s.tenantId);
  const [todo, movimientos] = await Promise.all([
    leerInventario(s.tenantId),
    leerMovimientos(s.tenantId, { limite: 30 }),
  ]);

  const activos = todo.filter((p) => p.activo);
  const agotados = activos.filter((p) => p.controlado && p.stock === 0);
  const porReponer = activos.filter(estaBajoMinimo);
  const descontinuados = todo.filter((p) => !p.activo);

  const palabras = norm(q).split(/\s+/).filter(Boolean);
  const filas = todo.filter((p) => {
    if (ver === "descontinuados" && p.activo) return false;
    if (ver !== "descontinuados" && !p.activo) return false;
    if (ver === "agotados" && !(p.controlado && p.stock === 0)) return false;
    if (ver === "reponer" && !(p.controlado && (p.stock === 0 || estaBajoMinimo(p)))) return false;
    return palabras.every((w) => norm(`${p.id} ${p.nombre} ${p.marca} ${p.categoria}`).includes(w));
  });

  const pestanas: Array<{ clave: string; etiqueta: string; cantidad: number }> = [
    { clave: "activos", etiqueta: "Todos", cantidad: activos.length },
    { clave: "reponer", etiqueta: "Por reponer", cantidad: agotados.length + porReponer.length },
    { clave: "agotados", etiqueta: "Agotados", cantidad: agotados.length },
    { clave: "descontinuados", etiqueta: "Ya no se venden", cantidad: descontinuados.length },
  ];

  return (
    <MarcoPanel
      activa="inventario"
      sesion={s}
      titulo="Inventario"
      subtitulo={`Cuánto hay de cada producto. Lo apartado en pedidos sin pagar vuelve solo después de ${horasDeReserva()} horas.`}
    >
      {error && <AvisoBanner tipo="error" texto={error} />}
      {liberados.length > 0 && (
        <AvisoBanner
          tipo="aviso"
          texto={`Se liberó el stock reservado de ${liberados.length} pedido(s) vencido(s) por falta de pago: ${liberados.join(", ")}.`}
        />
      )}

      <ExcelInventario />

      {/* Filtros rápidos + búsqueda */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {pestanas.map((t) => {
            const activa = (ver || "activos") === t.clave;
            return (
              <Link
                key={t.clave}
                href={`/panel/inventario?ver=${t.clave}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  activa
                    ? "bg-[#0b5d4b] text-white"
                    : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#f2f5f3]"
                }`}
              >
                <span>{t.etiqueta}</span>
                <span className={`tabular-nums rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${activa ? "bg-white/20 text-white" : "bg-[#eef1ef] text-[#2c3834]"}`}>
                  {t.cantidad}
                </span>
              </Link>
            );
          })}
        </div>

        <form className="flex flex-wrap items-center gap-2" method="get">
          <input type="hidden" name="ver" value={ver} />
          <input
            name="q"
            defaultValue={q}
            aria-label="Buscar en inventario"
            placeholder="Buscar código, nombre o marca…"
            className="min-h-9 w-64 rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-sm text-[#111917]"
          />
          <button type="submit" className="min-h-9 cursor-pointer rounded-lg bg-[#0b5d4b] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#084739]">
            Buscar
          </button>
          {q && (
            <Link href={`/panel/inventario?ver=${ver}`} className="text-xs font-medium text-[var(--arm-muted)] underline">
              Limpiar
            </Link>
          )}
        </form>
      </div>

      {/* Productos */}
      <section className="rounded-xl border border-[var(--arm-border)] bg-white">
        {filas.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">No hay productos que coincidan con este filtro.</p>
        ) : (
          <ul className="divide-y divide-[var(--arm-border)]">
            {filas.slice(0, 80).map((p) => (
              <FilaProducto
                key={`${p.id}-${p.stock}-${p.stockMinimo}-${p.activo}-${p.visible}`}
                p={{ id: p.id, nombre: p.nombre, categoria: p.categoria, marca: p.marca, stock: p.stock, stockMinimo: p.stockMinimo, apartado: p.apartado, activo: p.activo, visible: p.visible, controlado: p.controlado }}
                pocos={estaBajoMinimo(p)}
              />
            ))}
          </ul>
        )}
        {filas.length > 80 && (
          <p className="border-t border-[var(--arm-border)] bg-[#f8faf9] px-4 py-2.5 text-xs text-[var(--arm-muted)]">
            Mostrando 80 de {filas.length} productos. Use el buscador para ir directo a un ítem.
          </p>
        )}
      </section>

      {/* Kardex reciente */}
      <details className="space-y-3">
        <summary className="cursor-pointer text-sm font-semibold text-[#111917]">Ver historial de movimientos</summary>
        <div className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--arm-border)] bg-[#f8faf9] text-xs font-medium text-[var(--arm-muted)]">
              <tr>
                <th className="px-4 py-2.5">Fecha</th>
                <th className="px-3 py-2.5">Operación</th>
                <th className="px-3 py-2.5">Producto</th>
                <th className="px-3 py-2.5 text-right">Variación</th>
                <th className="px-3 py-2.5 text-right">Saldo</th>
                <th className="px-4 py-2.5">Referencia / Responsable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--arm-border)]">
              {movimientos.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-[var(--arm-muted)]">
                    Todavía no se registraron movimientos de stock.
                  </td>
                </tr>
              )}
              {movimientos.map((m) => (
                <tr key={m.id} className="hover:bg-[#fbfcfb]">
                  <td className="tabular-nums whitespace-nowrap px-4 py-2.5 text-xs text-[var(--arm-muted)]">{fechaCorta(m.creado)}</td>
                  <td className="px-3 py-2.5 text-xs font-medium text-[#2c3834]">{ETIQUETA[m.tipo] ?? m.tipo}</td>
                  <td className="px-3 py-2.5">
                    <span className="font-medium text-[#111917]">{m.nombre}</span>{" "}
                    <span className="font-mono text-[11px] text-[var(--arm-muted)]">({m.productoId})</span>
                  </td>
                  <td className={`tabular-nums px-3 py-2.5 text-right font-mono text-xs font-semibold ${m.cantidad < 0 ? "text-red-700" : "text-emerald-700"}`}>
                    {m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}
                  </td>
                  <td className="tabular-nums px-3 py-2.5 text-right text-xs text-[#2c3834]">{m.stockDespues}</td>
                  <td className="px-4 py-2.5 text-xs text-[var(--arm-muted)]">
                    {[m.referencia, m.motivo, m.usuario].filter(Boolean).join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </MarcoPanel>
  );
}
