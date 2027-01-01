import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { cargarFichaNegocioAdmin } from "@/controllers/admin/datos";
import { exigirAdmin } from "@/controllers/admin/sesion";
import {
  estaVencidoPasadaGracia,
  hoyLaPaz,
  sumarDiasIso,
  sumarUnMesCalendario,
} from "@/models/plataforma";
import {
  AccionesServicioNegocio,
  BotonDesconectarWhatsapp,
  FormAsignarNumero,
  FormCambiarPlan,
  FormEntrarSoporte,
  FormRegistrarCobro,
} from "@/views/admin/formularios";
import { MarcoAdmin } from "@/views/admin/marco";
import { bs, fechaCorta } from "@/views/panel/ui";

export const metadata = { title: "Ficha de negocio · Administración" };

export default function FichaNegocioAdmin({ params }: { params: Promise<{ tenant: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando ficha…</p>}>
      <Contenido params={params} />
    </Suspense>
  );
}

async function Contenido({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const admin = await exigirAdmin();
  const f = await cargarFichaNegocioAdmin(tenant);
  if (!f) notFound();

  const hoy = hoyLaPaz();
  const desdeDefecto = f.suscripcion.venceEn && f.suscripcion.venceEn > hoy ? f.suscripcion.venceEn : hoy;
  const hastaDefecto = sumarUnMesCalendario(desdeDefecto);
  const requiereFechaReactivar = estaVencidoPasadaGracia(f.suscripcion.venceEn);
  const vencePropuesto = sumarDiasIso(hoy, 7);

  return (
    <MarcoAdmin
      activa="negocios"
      admin={admin}
      titulo={f.negocio.nombre}
      subtitulo={`Estado: ${f.suscripcion.servicio} · Plan: ${f.plan?.nombre ?? f.suscripcion.planId}${f.suscripcion.venceEn ? ` · Vence: ${f.suscripcion.venceEn}` : ""}`}
      acciones={
        <Link
          href="/admin/negocios"
          className="inline-flex min-h-11 items-center rounded-xl border border-[var(--arm-control)] bg-white px-4 text-sm font-medium"
        >
          Volver a negocios
        </Link>
      }
    >
      <div className="space-y-5">
        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Acciones del servicio</h2>
          <AccionesServicioNegocio
            tenantId={tenant}
            servicio={f.suscripcion.servicio}
            agenteEncendido={f.suscripcion.agenteEncendido}
            requiereFechaReactivar={requiereFechaReactivar}
            vencePropuesto={vencePropuesto}
          />
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-2 text-sm">
            <h2 className="text-base font-semibold">Puesta en marcha</h2>
            <p>Productos activos: <strong>{f.productosActivos}</strong></p>
            <p>Horario cargado: <strong>{f.negocio.tieneHorario ? "Sí" : "No"}</strong></p>
            <p>WhatsApp: <strong>{f.nova ? f.nova.canal.estado : "Sin datos del agente ahora"}</strong></p>
            <p>Agente probado: <strong>{f.agente.probadoEn ? fechaCorta(f.agente.probadoEn) : "Aún no"}</strong></p>
            <p>Agente encendido: <strong>{f.suscripcion.agenteEncendido ? "Sí" : "No"}</strong></p>
            <p>Sincronización: versión {f.suscripcion.versionEnviada} de {f.suscripcion.version}</p>
            {f.suscripcion.ultimoError && (
              <p className="text-xs text-[var(--arm-danger-ink)]">Último error: {f.suscripcion.ultimoError}</p>
            )}
          </div>

          <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-2 text-sm">
            <h2 className="text-base font-semibold">Consumo y cobros</h2>
            <p>
              Conversaciones este mes:{" "}
              <strong>
                {f.nova ? `${f.nova.conversaciones_mes} de ${f.plan?.maxConversaciones ?? "—"}` : "Sin datos del agente ahora"}
              </strong>
            </p>
            <p>Total cobrado: <strong>{bs(f.cobradoTotal)}</strong></p>
            <p>Dueño: <strong>{f.dueno ? `${f.dueno.nombre} (${f.dueno.email})` : "Sin cuenta"}</strong></p>
          </div>
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Plan y vencimiento</h2>
          <FormCambiarPlan
            tenantId={tenant}
            planActual={f.suscripcion.planId}
            venceActual={f.suscripcion.venceEn}
            planes={f.planes}
          />
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Canal de WhatsApp</h2>
          <p className="text-sm text-[var(--arm-muted)]">
            {f.nova
              ? `Estado: ${f.nova.canal.estado}${f.nova.canal.numero_visible ? ` · Número: ${f.nova.canal.numero_visible}` : ""}`
              : "Sin datos del agente ahora."}
          </p>
          <FormAsignarNumero tenantId={tenant} />
          <BotonDesconectarWhatsapp tenantId={tenant} />
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Registrar cobro</h2>
          <FormRegistrarCobro
            planes={f.planes}
            tenantFijo={tenant}
            desdeDefecto={desdeDefecto}
            hastaDefecto={hastaDefecto}
          />
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Entrar a ayudar (solo lectura)</h2>
          <FormEntrarSoporte tenantId={tenant} />
          {f.accesosSoporte.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs text-[var(--arm-muted)]">
              {f.accesosSoporte.map((a) => (
                <li key={a.id}>
                  {fechaCorta(a.creado)} · {a.adminNombre} · {a.motivo}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 space-y-2">
          <h2 className="text-base font-semibold">Registro de cambios</h2>
          {f.auditoria.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Sin movimientos registrados.</p>
          ) : (
            <ul className="space-y-1 text-xs text-[var(--arm-muted)]">
              {f.auditoria.map((a) => (
                <li key={a.id}>
                  {fechaCorta(a.creado)} · {a.quien} · {a.accion}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </MarcoAdmin>
  );
}
