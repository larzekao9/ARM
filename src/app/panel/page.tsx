import { redirect } from "next/navigation";
import { Suspense } from "react";
import { leerEscalamientos, leerPedidos } from "@/mastra/datos";
import { comprobantesPorValidar } from "@/mastra/pagos";
import { puede } from "@/panel/permisos";
import { sesionActual } from "@/panel/sesion";
import { ahoraLocal, citasPorConfirmar, citasProximas, configDeAgenda, nombreDeFecha } from "@/mastra/agenda";
import { ETIQUETA_ENTREGA, entregasPendientes, siguienteEntrega, type EntregaEstado } from "@/mastra/entregas";
import { MenuPanel } from "./ui";
import { avanzarEntregaPanel, aprobar, atender, cancelarCita, confirmarCita, rechazar, salir } from "./acciones";

export const metadata = { title: "Panel · Nova" };

export default function Panel(props: { searchParams: Promise<{ aviso?: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const bs = (n: number | null | undefined) => (n == null ? "—" : `Bs ${n.toLocaleString("es-BO", { minimumFractionDigits: 2 })}`);

function Chequeo({ ok, texto }: { ok: boolean; texto: string }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs ${ok ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
      {ok ? "✔" : "⚠"} {texto}
    </span>
  );
}

async function Contenido({ searchParams }: { searchParams: Promise<{ aviso?: string }> }) {
  const { aviso } = await searchParams;
  const sesion = await sesionActual();
  if (!sesion) redirect("/panel/login");
  const TENANT = sesion.tenantId;
  const veePagos = puede(sesion.rol, "pagos");

  const [porValidar, pedidos, escalamientos, entregas] = await Promise.all([
    veePagos ? comprobantesPorValidar(TENANT) : Promise.resolve([]),
    leerPedidos(TENANT),
    leerEscalamientos(TENANT),
    entregasPendientes(TENANT),
  ]);
  const { cfg: agenda } = await configDeAgenda(TENANT);
  const [citasPendientes, citasConfirmadas] = agenda.activa ? await Promise.all([citasPorConfirmar(TENANT), citasProximas(TENANT, ahoraLocal(agenda.zona).fecha)]) : [[], []];
  const abiertos = escalamientos.filter((e) => e.estado === "abierto");
  const recientes = [...pedidos].reverse().slice(0, 10);

  return (
    <div className="min-h-screen bg-neutral-100">
    <main className="mx-auto max-w-4xl space-y-8 p-6 text-neutral-900">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Panel de Nova</h1>
          <p className="text-sm text-neutral-500">Sesión: {sesion.usuario} · Negocio: {TENANT}</p>
        </div>
        <div className="flex items-center gap-2">
          <form action={salir}>
            <button className="rounded bg-neutral-200 px-3 py-1 text-sm">Salir</button>
          </form>
        </div>
      </header>

      <MenuPanel activa="pendientes" rol={sesion.rol} />

      {veePagos && (
      <section>
        <h2 className="mb-3 text-lg font-semibold">Pagos por validar ({porValidar.length})</h2>
        {porValidar.length === 0 && <p className="rounded bg-white p-4 text-sm text-neutral-500">No hay comprobantes pendientes.</p>}
        <div className="space-y-4">
          {porValidar.map(({ c, total }) => {
            const v = c.validaciones as { legible: boolean; monto_ok: boolean; destinatario_ok: boolean; operacion_nueva: boolean; fecha_ok: boolean };
            const todoOk = v.legible && v.monto_ok && v.destinatario_ok && v.operacion_nueva && v.fecha_ok;
            return (
              <article key={c.id} className="flex flex-col gap-4 rounded-lg bg-white p-4 shadow-sm sm:flex-row">
                <a href={`/api/panel/comprobantes/${c.id}/imagen`} target="_blank" rel="noreferrer" className="shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/panel/comprobantes/${c.id}/imagen`} alt={`Comprobante ${c.id}`} className="h-48 w-40 rounded border object-cover" />
                </a>
                <div className="flex-1 space-y-2 text-sm">
                  <p className="font-semibold">
                    Pedido {c.pedidoCodigo} · Debe pagar {bs(total)}
                  </p>
                  <p className="text-neutral-600">
                    Leído del comprobante: monto {bs(c.montoBs)} · fecha {c.fechaOperacion ?? "—"} · operación {c.nroOperacion ?? "—"} · a nombre de «{c.destinatario ?? "—"}»
                  </p>
                  <div className="flex flex-wrap gap-1">
                    <Chequeo ok={v.legible} texto={v.legible ? "Legible" : "Lectura incompleta"} />
                    <Chequeo ok={v.monto_ok} texto={v.monto_ok ? "Monto coincide" : c.montoBs != null ? `Monto NO coincide (${bs(c.montoBs)} ≠ ${bs(total)})` : "Monto no verificado"} />
                    <Chequeo ok={v.destinatario_ok} texto={v.destinatario_ok ? "Destinatario correcto" : "Destinatario no coincide"} />
                    <Chequeo ok={v.operacion_nueva} texto={v.operacion_nueva ? "Operación no usada" : "Operación REPETIDA"} />
                    <Chequeo ok={v.fecha_ok} texto={v.fecha_ok ? "Fecha reciente" : "Fecha vieja o futura"} />
                  </div>
                  <p className="text-xs text-neutral-500">
                    {todoOk ? "Las validaciones automáticas pasaron, pero confirme en el banco que el dinero llegó." : "Hay avisos: revise la imagen con cuidado. Las validaciones no deciden por usted."}
                  </p>
                  <div className="flex flex-wrap items-start gap-3 pt-1">
                    <form action={aprobar.bind(null, c.id)}>
                      <button className="rounded bg-emerald-700 px-4 py-1.5 font-medium text-white">Aprobar</button>
                    </form>
                    <form action={rechazar.bind(null, c.id)} className="flex gap-2">
                      <input name="motivo" required placeholder="Motivo del rechazo (se lo diremos al cliente)" className="w-64 rounded border border-neutral-300 px-2 py-1.5 text-sm" />
                      <button className="rounded bg-red-700 px-4 py-1.5 font-medium text-white">Rechazar</button>
                    </form>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
      )}

      {aviso && <p className="rounded bg-amber-100 p-3 text-sm text-amber-900">{aviso}</p>}

      <section>
        <h2 className="mb-3 text-lg font-semibold">Entregas por atender ({entregas.length})</h2>
        {entregas.length === 0 && <p className="rounded bg-white p-4 text-sm text-neutral-500">No hay pedidos pagados esperando entrega.</p>}
        <div className="space-y-3">
          {entregas.map((e) => {
            const sig = siguienteEntrega(e.tipoEntrega, e.entregaEstado);
            return (
              <article key={e.codigo} className="flex items-start justify-between gap-4 rounded-lg bg-white p-4 text-sm shadow-sm">
                <div className="space-y-1">
                  <p className="font-semibold">
                    {e.codigo} · {e.nombre ?? "cliente sin nombre"} · {bs(e.totalBs)}
                  </p>
                  <p className="text-neutral-600">{e.items.join(", ")}</p>
                  <p className="text-neutral-600">
                    {e.tipoEntrega === "delivery" ? `Delivery a ${e.zona ?? "—"} · ${e.direccion ?? "⚠ falta la dirección"}` : "Recojo en tienda"} · cliente {e.resourceId}
                  </p>
                  <span className="inline-block rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-900">{ETIQUETA_ENTREGA[e.entregaEstado as EntregaEstado] ?? e.entregaEstado}</span>
                </div>
                {sig && (
                  <form action={avanzarEntregaPanel.bind(null, e.codigo, e.entregaEstado)}>
                    <button className="rounded bg-sky-700 px-4 py-1.5 font-medium text-white">Marcar «{ETIQUETA_ENTREGA[sig]}»</button>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Casos para una persona ({abiertos.length})</h2>
        {abiertos.length === 0 && <p className="rounded bg-white p-4 text-sm text-neutral-500">No hay casos abiertos.</p>}
        <div className="space-y-3">
          {abiertos.map((e) => (
            <article key={e.id} className="flex items-start justify-between gap-4 rounded-lg bg-white p-4 text-sm shadow-sm">
              <div>
                <p className="font-semibold">
                  {e.motivo} · cliente {e.resourceId}
                </p>
                <p className="text-neutral-600">{e.resumen}</p>
              </div>
              <form action={atender.bind(null, e.id)}>
                <button className="rounded bg-neutral-800 px-3 py-1.5 text-white">Marcar atendido</button>
              </form>
            </article>
          ))}
        </div>
      </section>

      {agenda.activa && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Visitas y recojos por confirmar ({citasPendientes.length})</h2>
          {citasPendientes.length === 0 && <p className="rounded bg-white p-4 text-sm text-neutral-500">No hay citas pendientes.{citasConfirmadas.length > 0 ? ` Próximas confirmadas: ${citasConfirmadas.length}.` : ""}</p>}
          <div className="space-y-3">
            {citasPendientes.map((c) => (
              <article key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white p-4 text-sm shadow-sm">
                <p>
                  <strong>{c.tipo === "recojo" ? "Recojo" : "Visita"}</strong> · {nombreDeFecha(c.fecha)} a las {c.hora}
                  {c.pedidoCodigo ? ` · pedido ${c.pedidoCodigo}` : ""} <span className="text-neutral-500">· cliente {c.resourceId}</span>
                </p>
                <span className="flex gap-2">
                  <form action={confirmarCita.bind(null, c.id)}><button className="rounded bg-emerald-700 px-3 py-1.5 text-white">Confirmar</button></form>
                  <form action={cancelarCita.bind(null, c.id)}><button className="rounded bg-red-700 px-3 py-1.5 text-white">Cancelar</button></form>
                </span>
              </article>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-lg font-semibold">Pedidos recientes</h2>
        <div className="overflow-x-auto rounded-lg bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-neutral-100 text-neutral-600">
              <tr>
                <th className="p-2">Código</th><th className="p-2">Estado</th><th className="p-2">Entrega</th><th className="p-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {recientes.map((p) => (
                <tr key={p.codigo} className="border-t">
                  <td className="p-2 font-medium">{p.codigo}</td><td className="p-2">{p.estado}</td><td className="p-2">{p.tipoEntrega}{p.zona ? ` · ${p.zona}` : ""}</td><td className="p-2">{bs(p.total_bs)}</td>
                </tr>
              ))}
              {recientes.length === 0 && <tr><td colSpan={4} className="p-4 text-neutral-500">Sin pedidos todavía.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </main>
    </div>
  );
}
