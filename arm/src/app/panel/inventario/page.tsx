import Link from "next/link";
import { Suspense } from "react";
import { horasDeReserva, leerInventario, leerMovimientos, type FilaInventario } from "@/models/inventario";
import { liberarReservasVencidas } from "@/models/pedidos";
import { coincideBusqueda } from "@/views/panel/buscar";
import { ExcelInventario } from "@/views/panel/excel-inventario";
import { FilaProducto } from "@/views/panel/inventario";
import { ETIQUETA_MOVIMIENTO, etiqueta, quien } from "@/views/panel/textos";
import { AvisoBanner, MarcoPanel, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Inventario · ARM" };

type Props = { searchParams: Promise<{ q?: string; ver?: string }> };

export default function Inventario(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando inventario…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

function estaBajoMinimo(p: FilaInventario): boolean {
  if (!p.activo || !p.controlado || p.stock === 0) return false;
  const umbral = p.stockMinimo > 0 ? p.stockMinimo : 3;
  return p.stock <= umbral;
}

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("inventario");
  const { q = "", ver = "activos" } = await searchParams;

  const liberados = await liberarReservasVencidas(s.tenantId);
  const [todo, movimientos] = await Promise.all([
    leerInventario(s.tenantId),
    leerMovimientos(s.tenantId, { limite: 30 }),
  ]);

  const activos = todo.filter((p) => p.activo);
  const agotados = activos.filter((p) => p.controlado && p.stock === 0);
  const porReponer = activos.filter(estaBajoMinimo);
  const descontinuados = todo.filter((p) => !p.activo);

  const filas = todo.filter((p) => {
    if (ver === "descontinuados" && p.activo) return false;
    if (ver !== "descontinuados" && !p.activo) return false;
    if (ver === "agotados" && !(p.controlado && p.stock === 0)) return false;
    if (ver === "reponer" && !(p.controlado && (p.stock === 0 || estaBajoMinimo(p)))) return false;
    return coincideBusqueda(q, `${p.id} ${p.nombre} ${p.marca} ${p.categoria}`);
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
      {liberados.length > 0 && (
        <AvisoBanner
          tipo="aviso"
          texto={`Se liberó el stock reservado de ${liberados.length} pedido(s) vencido(s) por falta de pago: ${liberados.join(", ")}.`}
        />
      )}

      <ExcelInventario />

      {/* Filtros + búsqueda */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {pestanas.map((t) => {
            const activa = (ver || "activos") === t.clave;
            return (
              <Link
                key={t.clave}
                href={`/panel/inventario?ver=${t.clave}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex min-h-11 lg:min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
                  activa
                    ? "bg-[var(--arm-brand)] text-white"
                    : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                }`}
              >
                <span>{t.etiqueta}</span>
                <span
                  className={`tabular-nums rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                    activa ? "bg-white/20 text-white" : "bg-[var(--arm-bg)] text-[var(--arm-ink)]"
                  }`}
                >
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
            type="search"
            defaultValue={q}
            aria-label="Buscar en inventario"
            placeholder="Buscar código, nombre o marca…"
            className="min-h-11 lg:min-h-9 w-64 rounded-lg border border-[var(--arm-control)] bg-white px-3 py-1.5 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          />
          <button
            type="submit"
            className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-medium text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Buscar
          </button>
          {q && (
            <Link href={`/panel/inventario?ver=${ver}`} className="text-sm font-medium text-[var(--arm-muted)] underline">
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
                p={{
                  id: p.id,
                  nombre: p.nombre,
                  categoria: p.categoria,
                  marca: p.marca,
                  stock: p.stock,
                  stockMinimo: p.stockMinimo,
                  apartado: p.apartado,
                  activo: p.activo,
                  visible: p.visible,
                  controlado: p.controlado,
                }}
                pocos={estaBajoMinimo(p)}
              />
            ))}
          </ul>
        )}
        {filas.length > 80 && (
          <p className="border-t border-[var(--arm-border)] bg-[var(--arm-bg)] px-4 py-2.5 text-xs text-[var(--arm-muted)]">
            Mostrando 80 de {filas.length} productos. Use el buscador para ir directo a un ítem.
          </p>
        )}
      </section>

      {/* Historial de movimientos */}
      <details className="space-y-3">
        <summary className="min-h-11 cursor-pointer py-2 text-base font-semibold text-[var(--arm-ink)]">
          Ver historial de movimientos
        </summary>

        {/* Tarjetas celular */}
        <div className="space-y-2 lg:hidden">
          {movimientos.length === 0 ? (
            <p className="rounded-xl border border-[var(--arm-border)] bg-white p-5 text-center text-sm text-[var(--arm-muted)]">
              Todavía no se registraron movimientos de stock.
            </p>
          ) : (
            movimientos.map((m) => (
              <article key={m.id} className="rounded-xl border border-[var(--arm-border)] bg-white p-3.5 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--arm-ink)]">{m.nombre}</p>
                    <p className="text-xs text-[var(--arm-muted)]">
                      {etiqueta(ETIQUETA_MOVIMIENTO, m.tipo)} · {fechaCorta(m.creado)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className={`text-base font-bold ${m.cantidad < 0 ? "text-[var(--arm-danger)]" : "text-[var(--arm-brand)]"}`}>
                      {m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}
                    </p>
                    <p className="text-xs text-[var(--arm-muted)]">Saldo: {m.stockDespues}</p>
                  </div>
                </div>
                {(m.referencia || m.motivo || m.usuario) && (
                  <p className="mt-1.5 text-xs text-[var(--arm-muted)]">
                    {[m.referencia, m.motivo, quien(m.usuario)].filter(Boolean).join(" · ")}
                  </p>
                )}
              </article>
            ))
          )}
        </div>

        {/* Tabla escritorio */}
        <div className="hidden overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white lg:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]">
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
                <tr key={m.id} className="hover:bg-[var(--arm-bg)]/50">
                  <td className="tabular-nums whitespace-nowrap px-4 py-2.5 text-xs text-[var(--arm-muted)]">{fechaCorta(m.creado)}</td>
                  <td className="px-3 py-2.5 text-xs font-medium text-[var(--arm-ink)]">{etiqueta(ETIQUETA_MOVIMIENTO, m.tipo)}</td>
                  <td className="px-3 py-2.5">
                    <span className="font-medium text-[var(--arm-ink)]">{m.nombre}</span>{" "}
                    <span className="font-mono text-xs text-[var(--arm-muted)]">({m.productoId})</span>
                  </td>
                  <td className={`tabular-nums px-3 py-2.5 text-right font-mono text-xs font-semibold ${m.cantidad < 0 ? "text-[var(--arm-danger)]" : "text-[var(--arm-brand)]"}`}>
                    {m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}
                  </td>
                  <td className="tabular-nums px-3 py-2.5 text-right text-xs text-[var(--arm-ink)]">{m.stockDespues}</td>
                  <td className="px-4 py-2.5 text-xs text-[var(--arm-muted)]">
                    {[m.referencia, m.motivo, quien(m.usuario)].filter(Boolean).join(" · ")}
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
