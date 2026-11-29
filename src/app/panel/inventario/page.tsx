import { redirect } from "next/navigation";
import { Suspense } from "react";
import { leerMovimientos, leerInventario, liberarReservasVencidas, horasDeReserva } from "@/mastra/inventario";
import { puede } from "@/panel/permisos";
import { sesionActual } from "@/panel/sesion";
import { MenuPanel } from "../ui";
import { descontinuar, moverStock, reactivar } from "../acciones";

export const metadata = { title: "Inventario · Nova" };

type Props = { searchParams: Promise<{ q?: string; error?: string; ver?: string }> };

export default function Inventario(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const fecha = (d: Date) => d.toLocaleString("es-BO", { dateStyle: "short", timeStyle: "short" });
const ETIQUETA: Record<string, string> = { reserva: "Pedido", liberacion: "Pedido liberado", entrada: "Entrada", salida: "Salida", ajuste: "Conteo", carga: "Carga de catálogo" };

async function Contenido({ searchParams }: Props) {
  const sesion = await sesionActual();
  if (!sesion) redirect("/panel/login");
  if (!puede(sesion.rol, "inventario")) redirect("/panel");
  const TENANT = sesion.tenantId;
  const { q = "", error, ver } = await searchParams;

  // Al abrir el inventario se devuelven las reservas vencidas: el stock que ve la persona ya está al día.
  const liberados = await liberarReservasVencidas(TENANT);
  const [todo, movimientos] = await Promise.all([leerInventario(TENANT), leerMovimientos(TENANT, { limite: 25 })]);
  const filtro = norm(q).split(/\s+/).filter(Boolean);
  const filas = todo.filter((p) => (ver === "descontinuados" ? !p.activo : p.activo) && filtro.every((w) => norm(`${p.id} ${p.nombre} ${p.marca} ${p.categoria}`).includes(w)));
  const agotados = todo.filter((p) => p.activo && p.controlado && p.stock === 0).length;
  const pocos = todo.filter((p) => p.activo && p.controlado && p.stock > 0 && p.stock <= 3).length;

  return (
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-5xl space-y-6 p-6 text-neutral-900">
        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold">Inventario</h1>
            <p className="text-sm text-neutral-500">
              {agotados} agotados · {pocos} con 3 o menos · el stock de un pedido sin pagar se guarda {horasDeReserva()} h
            </p>
          </div>
        </header>

        <MenuPanel activa="inventario" rol={sesion.rol} />

        {error && <p className="rounded bg-red-100 p-3 text-sm text-red-800">{error}</p>}
        {liberados.length > 0 && <p className="rounded bg-amber-100 p-3 text-sm text-amber-900">Se liberó el stock de {liberados.length} pedido(s) que no se pagaron a tiempo: {liberados.join(", ")}.</p>}

        <form className="flex flex-wrap gap-2" method="get">
          <input name="q" defaultValue={q} placeholder="Buscar por nombre, marca, categoría o código" className="w-80 rounded border border-neutral-300 px-3 py-1.5 text-sm" />
          <select name="ver" defaultValue={ver ?? ""} className="rounded border border-neutral-300 px-2 py-1.5 text-sm">
            <option value="">Activos</option>
            <option value="descontinuados">Descontinuados</option>
          </select>
          <button className="rounded bg-neutral-800 px-4 py-1.5 text-sm text-white">Buscar</button>
        </form>

        <section className="overflow-x-auto rounded-lg bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-neutral-50 text-xs uppercase text-neutral-500">
              <tr>
                <th className="p-3">Producto</th>
                <th className="p-3">Stock</th>
                <th className="p-3">Apartado</th>
                <th className="p-3">Mover</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {filas.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-4 text-neutral-500">
                    No hay productos con ese filtro.
                  </td>
                </tr>
              )}
              {filas.slice(0, 80).map((p) => (
                <tr key={p.id} className="border-b align-top last:border-0">
                  <td className="p-3">
                    <p className="font-medium">{p.nombre}</p>
                    <p className="text-xs text-neutral-500">
                      {p.id} · {p.marca || "sin marca"} · {p.categoria}
                    </p>
                  </td>
                  <td className="p-3">
                    {p.controlado ? (
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${p.stock === 0 ? "bg-red-100 text-red-800" : p.stock <= 3 ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-800"}`}>{p.stock}</span>
                    ) : (
                      <span className="text-xs text-neutral-500">sin control</span>
                    )}
                  </td>
                  <td className="p-3 text-neutral-600">{p.apartado || "—"}</td>
                  <td className="p-3">
                    {p.controlado && p.activo ? (
                      <form action={moverStock.bind(null, p.id)} className="flex flex-wrap gap-1">
                        <select name="tipo" className="rounded border border-neutral-300 px-1 py-1 text-xs">
                          <option value="entrada">Entrada (+)</option>
                          <option value="salida">Salida (−)</option>
                          <option value="ajuste">Fijar tras conteo</option>
                        </select>
                        <input name="cantidad" type="number" min={0} required placeholder="Cant." className="w-16 rounded border border-neutral-300 px-2 py-1 text-xs" />
                        <input name="motivo" placeholder="Motivo (obligatorio en salida/conteo)" className="w-52 rounded border border-neutral-300 px-2 py-1 text-xs" />
                        <button className="rounded bg-neutral-800 px-3 py-1 text-xs text-white">Guardar</button>
                      </form>
                    ) : null}
                  </td>
                  <td className="p-3">
                    {p.activo ? (
                      <form action={descontinuar.bind(null, p.id)}>
                        <button className="text-xs text-red-700 underline">Descontinuar</button>
                      </form>
                    ) : (
                      <form action={reactivar.bind(null, p.id)}>
                        <button className="text-xs text-emerald-700 underline">Reactivar</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filas.length > 80 && <p className="p-3 text-xs text-neutral-500">Mostrando 80 de {filas.length}. Afine la búsqueda.</p>}
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold">Últimos movimientos</h2>
          <div className="overflow-x-auto rounded-lg bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <tbody>
                {movimientos.length === 0 && (
                  <tr>
                    <td className="p-4 text-neutral-500">Todavía no hay movimientos.</td>
                  </tr>
                )}
                {movimientos.map((m) => (
                  <tr key={m.id} className="border-b last:border-0">
                    <td className="p-2 text-xs text-neutral-500">{fecha(m.creado)}</td>
                    <td className="p-2">{ETIQUETA[m.tipo] ?? m.tipo}</td>
                    <td className="p-2">{m.nombre}</td>
                    <td className={`p-2 font-mono ${m.cantidad < 0 ? "text-red-700" : "text-emerald-700"}`}>{m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}</td>
                    <td className="p-2 text-xs text-neutral-500">queda {m.stockDespues}</td>
                    <td className="p-2 text-xs text-neutral-500">{[m.referencia, m.motivo, m.usuario].filter(Boolean).join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
