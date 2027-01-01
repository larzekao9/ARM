import Link from "next/link";
import { Suspense } from "react";
import { cargarInicioAdmin } from "@/controllers/admin/datos";
import { exigirAdmin } from "@/controllers/admin/sesion";
import { MarcoAdmin } from "@/views/admin/marco";
import { bs } from "@/views/panel/ui";

export const metadata = { title: "Inicio · Administración" };

export default function InicioAdmin() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando administración…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const admin = await exigirAdmin();
  const data = await cargarInicioAdmin();

  return (
    <MarcoAdmin
      activa="inicio"
      admin={admin}
      titulo="Inicio"
      subtitulo="Estado general de los negocios y lo que requiere su atención."
    >
      <div className="space-y-6">
        {data.plataformaPausada && (
          <div className="rounded-2xl border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] p-4 text-sm font-medium text-[var(--arm-danger-ink)]">
            Todos los agentes están pausados. Puede reanudarlos en{" "}
            <Link href="/admin/sistema" className="underline">
              Sistema
            </Link>
            .
          </div>
        )}

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
          <h2 className="text-base font-semibold">Necesitan atención</h2>
          {!data.novaDisponible && (
            <p className="mt-1 text-xs text-[var(--arm-muted)]">
              Sin datos del agente ahora; se muestran solo las alertas locales.
            </p>
          )}
          {data.alertas.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--arm-muted)]">Todo en orden.</p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--arm-border)]">
              {data.alertas.map((a, i) => (
                <li key={`${a.tenantId}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <span className="font-semibold">{a.nombre}</span>
                    <span className="ml-2 text-[var(--arm-muted)]">{a.motivo}</span>
                  </div>
                  <Link
                    href={a.tenantId === "_sistema" ? "/admin/sistema" : `/admin/negocios/${a.tenantId}`}
                    className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] px-3 text-xs font-medium hover:bg-[var(--arm-bg)]"
                  >
                    {a.tenantId === "_sistema" ? "Ver sistema" : "Ver ficha"}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Negocios activos</p>
            <p className="mt-1 text-2xl font-semibold">{data.kpis.activos}</p>
          </div>
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">En prueba</p>
            <p className="mt-1 text-2xl font-semibold">{data.kpis.enPrueba}</p>
          </div>
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Cobrado en el mes</p>
            <p className="mt-1 text-2xl font-semibold">{bs(data.kpis.cobradoMesBs)}</p>
          </div>
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Costo del mes (IA)</p>
            <p className="mt-1 text-2xl font-semibold">
              {data.kpis.costoMesUsd === null ? "Sin datos del agente ahora" : `USD ${data.kpis.costoMesUsd.toFixed(2)}`}
            </p>
          </div>
        </section>
      </div>
    </MarcoAdmin>
  );
}
