import { Suspense } from "react";
import { cargarCobrosAdmin } from "@/controllers/admin/datos";
import { exigirAdmin } from "@/controllers/admin/sesion";
import { hoyLaPaz, sumarUnMesCalendario } from "@/models/plataforma";
import { FormAnularCobro, FormRegistrarCobro } from "@/views/admin/formularios";
import { MarcoAdmin } from "@/views/admin/marco";
import { bs, fechaCorta } from "@/views/panel/ui";

export const metadata = { title: "Cobros · Administración" };

export default function CobrosAdmin() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando cobros…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const admin = await exigirAdmin();
  const data = await cargarCobrosAdmin();
  const hoy = hoyLaPaz();
  const hasta = sumarUnMesCalendario(hoy);

  return (
    <MarcoAdmin
      activa="cobros"
      admin={admin}
      titulo="Cobros"
      subtitulo={`Total cobrado este mes: ${bs(data.totalMes)}`}
    >
      <div className="space-y-6">
        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Registrar cobro</h2>
          <FormRegistrarCobro
            negocios={data.negocios}
            planes={data.planes}
            desdeDefecto={hoy}
            hastaDefecto={hasta}
          />
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
          <h2 className="text-base font-semibold">Últimos cobros</h2>
          {data.cobros.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--arm-muted)]">Aún no hay cobros registrados.</p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--arm-border)] text-sm">
              {data.cobros.map((c) => (
                <li key={c.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{c.negocioNombre}</strong> · {bs(c.montoBs)} ({c.metodo}) · {c.desde} al {c.hasta}
                    </div>
                    <span className="text-xs text-[var(--arm-muted)]">{fechaCorta(c.creado)}</span>
                  </div>
                  {c.anuladoEn ? (
                    <p className="mt-1 text-xs text-[var(--arm-danger-ink)]">
                      Anulado: {c.anuladoMotivo}
                    </p>
                  ) : (
                    <FormAnularCobro cobroId={c.id} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </MarcoAdmin>
  );
}
