import { Suspense } from "react";
import { cargarSistemaAdmin } from "@/controllers/admin/datos";
import { exigirAdmin } from "@/controllers/admin/sesion";
import { FormPausaGeneral } from "@/views/admin/formularios";
import { MarcoAdmin } from "@/views/admin/marco";
import { fechaCorta } from "@/views/panel/ui";

export const metadata = { title: "Sistema · Administración" };

export default function SistemaAdmin() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando estado del sistema…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const admin = await exigirAdmin();
  const s = await cargarSistemaAdmin();

  return (
    <MarcoAdmin
      activa="sistema"
      admin={admin}
      titulo="Sistema"
      subtitulo="Salud del servicio, copias de seguridad y control general."
    >
      <div className="space-y-5">
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Servicio del agente</p>
            <p className="mt-1 text-lg font-semibold">{s.novaResponde ? "Responde" : "Sin respuesta"}</p>
          </div>
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Proceso de trabajos</p>
            <p className="mt-1 text-sm font-semibold">
              {s.ultimaPasadaTrabajos ? fechaCorta(s.ultimaPasadaTrabajos) : "Sin registro reciente"}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Ajustes pendientes</p>
            <p className="mt-1 text-lg font-semibold">{s.ajustesPendientes}</p>
          </div>
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Avisos pendientes</p>
            <p className="mt-1 text-lg font-semibold">{s.avisosPendientes}</p>
          </div>
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
            <p className="text-xs text-[var(--arm-muted)]">Última copia de seguridad</p>
            <p className="mt-1 text-sm font-semibold">{s.ultimaCopia ? fechaCorta(s.ultimaCopia) : "Sin copias aún"}</p>
            {!s.copiaExternaConfigurada && (
              <p className="mt-1 text-xs text-[var(--arm-muted)]">Sin copia externa configurada.</p>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Pausa general de agentes</h2>
          {s.plataformaPausada === null ? (
            <p className="text-sm text-[var(--arm-danger-ink)]">
              No se pudo consultar si los agentes están pausados porque el servicio del agente no responde.
            </p>
          ) : (
            <>
              <p className="text-sm text-[var(--arm-muted)]">
                {s.plataformaPausada
                  ? `Actualmente pausados (${s.motivoPausa || "sin motivo"}). Los clientes son derivados a una persona.`
                  : "Si ocurre un problema grave, puede pausar todos los agentes a la vez. Los mensajes se derivan a una persona."}
              </p>
              <FormPausaGeneral pausada={s.plataformaPausada} />
            </>
          )}
        </section>
      </div>
    </MarcoAdmin>
  );
}
