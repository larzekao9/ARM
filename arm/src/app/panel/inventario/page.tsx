import Link from "next/link";
import { Suspense } from "react";
import { leerMovimientos, leerInventario, horasDeReserva, type FilaInventario } from "@/models/inventario";
import { liberarReservasVencidas } from "@/models/pedidos";
import { descontinuar, guardarStockMinimoPanel, moverStock, reactivar } from "../../../controllers/panel";
import { BotonSubmit } from "../../../views/panel/controles";
import { AvisoBanner, MarcoPanel, Tarjeta, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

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
  const totalApartado = activos.reduce((acc, p) => acc + p.apartado, 0);

  const palabras = norm(q).split(/\s+/).filter(Boolean);
  const filas = todo.filter((p) => {
    if (ver === "descontinuados" && p.activo) return false;
    if (ver !== "descontinuados" && !p.activo) return false;
    if (ver === "agotados" && !(p.controlado && p.stock === 0)) return false;
    if (ver === "reponer" && !(p.controlado && (p.stock === 0 || estaBajoMinimo(p)))) return false;
    return palabras.every((w) => norm(`${p.id} ${p.nombre} ${p.marca} ${p.categoria}`).includes(w));
  });

  const pestanas: Array<{ clave: string; etiqueta: string; cantidad: number }> = [
    { clave: "activos", etiqueta: "Activos", cantidad: activos.length },
    { clave: "reponer", etiqueta: "Por reponer", cantidad: agotados.length + porReponer.length },
    { clave: "agotados", etiqueta: "Agotados", cantidad: agotados.length },
    { clave: "descontinuados", etiqueta: "Descontinuados", cantidad: descontinuados.length },
  ];

  return (
    <MarcoPanel
      activa="inventario"
      sesion={s}
      titulo="Inventario y kardex"
      subtitulo={`Todo movimiento queda auditado con fecha, responsable y motivo. El stock reservado en pedidos sin pagar se libera solo tras ${horasDeReserva()} h.`}
    >
      {error && <AvisoBanner tipo="error" texto={error} />}
      {liberados.length > 0 && (
        <AvisoBanner
          tipo="aviso"
          texto={`Se liberó el stock reservado de ${liberados.length} pedido(s) vencido(s) por falta de pago: ${liberados.join(", ")}.`}
        />
      )}

      {/* Resumen rápido de existencias */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta titulo="Productos activos" valor={String(activos.length)} nota={`${descontinuados.length} descontinuados`} href="/panel/inventario?ver=activos" />
        <Tarjeta
          titulo="Agotados (stock 0)"
          valor={String(agotados.length)}
          tono={agotados.length > 0 ? "alerta" : "ok"}
          nota="Los productos en 0 no se pueden vender"
          href="/panel/inventario?ver=agotados"
        />
        <Tarjeta
          titulo="Stock bajo alerta"
          valor={String(porReponer.length)}
          tono={porReponer.length > 0 ? "aviso" : "ok"}
          nota="En o debajo de su mínimo"
          href="/panel/inventario?ver=reponer"
        />
        <Tarjeta
          titulo="Unidades apartadas"
          valor={String(totalApartado)}
          nota="En pedidos pendientes o por validar"
          href="/panel/pedidos?estado=pendiente"
        />
      </section>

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

      {/* Tabla principal de existencias */}
      <section className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[#f8faf9] text-xs font-medium text-[var(--arm-muted)]">
            <tr>
              <th className="px-4 py-3">Producto</th>
              <th className="px-3 py-3">Disponible</th>
              <th className="px-3 py-3">Apartado</th>
              <th className="px-3 py-3">Alerta mín.</th>
              <th className="px-4 py-3">Registrar movimiento</th>
              <th className="px-3 py-3 text-right">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--arm-border)]">
            {filas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                  No hay productos que coincidan con este filtro.
                </td>
              </tr>
            )}
            {filas.slice(0, 80).map((p) => {
              const bajo = estaBajoMinimo(p);
              return (
                <tr key={p.id} className="align-top hover:bg-[#fbfcfb]">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[#111917]">{p.nombre}</span>
                      <span className="rounded bg-[#f0f3f1] px-1.5 py-0.5 font-mono text-[11px] text-[#2c3834]">{p.id}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--arm-muted)]">
                      {p.categoria} · {p.marca || "Sin marca"}
                    </p>
                  </td>

                  <td className="px-3 py-3">
                    {p.controlado ? (
                      <span
                        className={`tabular-nums inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          p.stock === 0
                            ? "bg-red-100 text-red-800"
                            : bajo
                            ? "bg-amber-100 text-amber-900"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {p.stock} unid.
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--arm-muted)]">Sin control</span>
                    )}
                  </td>

                  <td className="tabular-nums px-3 py-3 text-xs text-[var(--arm-muted)]">
                    {p.apartado > 0 ? <span className="font-medium text-amber-800">{p.apartado} en espera</span> : "—"}
                  </td>

                  <td className="px-3 py-3">
                    {p.controlado && p.activo ? (
                      <form action={guardarStockMinimoPanel.bind(null, p.id)} className="flex items-center gap-1">
                        <input
                          name="stock_minimo"
                          type="number"
                          min={0}
                          step={1}
                          defaultValue={p.stockMinimo}
                          aria-label={`Stock mínimo de ${p.nombre}`}
                          className="tabular-nums w-14 rounded-lg border border-[var(--arm-border)] bg-white px-2 py-1 text-xs text-[#111917]"
                        />
                        <BotonSubmit chico variante="secundario" cargandoTexto="…">
                          Fijar
                        </BotonSubmit>
                      </form>
                    ) : (
                      <span className="text-xs text-[var(--arm-muted)]">—</span>
                    )}
                  </td>

                  <td className="px-4 py-3">
                    {p.controlado && p.activo ? (
                      <form action={moverStock.bind(null, p.id)} className="flex flex-wrap items-center gap-1.5">
                        <select
                          name="tipo"
                          aria-label={`Tipo de movimiento para ${p.nombre}`}
                          className="min-h-8 rounded-lg border border-[var(--arm-border)] bg-white px-2 py-1 text-xs text-[#111917]"
                        >
                          <option value="entrada">Entrada (+)</option>
                          <option value="salida">Salida (−)</option>
                          <option value="ajuste">Fijar conteo (=)</option>
                        </select>
                        <input
                          name="cantidad"
                          type="number"
                          min={0}
                          required
                          placeholder="Cant."
                          aria-label="Cantidad"
                          className="tabular-nums min-h-8 w-16 rounded-lg border border-[var(--arm-border)] bg-white px-2 py-1 text-xs text-[#111917]"
                        />
                        <input
                          name="motivo"
                          placeholder="Motivo (req. en salida/conteo)"
                          aria-label="Motivo del movimiento"
                          className="min-h-8 w-44 rounded-lg border border-[var(--arm-border)] bg-white px-2.5 py-1 text-xs text-[#111917]"
                        />
                        <BotonSubmit chico cargandoTexto="Aplicando…">
                          Aplicar
                        </BotonSubmit>
                      </form>
                    ) : (
                      <span className="text-xs text-[var(--arm-muted)]">
                        {p.activo ? "Control de stock desactivado" : "Producto descontinuado"}
                      </span>
                    )}
                  </td>

                  <td className="px-3 py-3 text-right">
                    {p.activo ? (
                      <form action={descontinuar.bind(null, p.id)}>
                        <BotonSubmit
                          chico
                          variante="fantasma"
                          confirmar={`¿Descontinuar "${p.nombre}"? Dejará de ofrecerse a clientes nuevos, pero los pedidos anteriores se conservan.`}
                          className="text-red-700 hover:bg-red-50 hover:text-red-800"
                          cargandoTexto="…"
                        >
                          Descontinuar
                        </BotonSubmit>
                      </form>
                    ) : (
                      <form action={reactivar.bind(null, p.id)}>
                        <BotonSubmit chico variante="secundario" cargandoTexto="…">
                          Reactivar
                        </BotonSubmit>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filas.length > 80 && (
          <p className="border-t border-[var(--arm-border)] bg-[#f8faf9] px-4 py-2.5 text-xs text-[var(--arm-muted)]">
            Mostrando 80 de {filas.length} productos. Use el buscador para ir directo a un ítem.
          </p>
        )}
      </section>

      {/* Kardex reciente */}
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold text-[#111917]">Últimos movimientos de stock (kardex)</h2>
          <p className="text-xs text-[var(--arm-muted)]">Registro inmutable de reservas, liberaciones, recepciones y ajustes manuales.</p>
        </div>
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
      </section>
    </MarcoPanel>
  );
}
