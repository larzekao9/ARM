"use client";

import { CamposPaisMoneda } from "@/views/panel/pais-moneda";
import { useActionState, useState } from "react";
import {
  actualizarPlanAdmin,
  anularCobroAdmin,
  apagarAgenteAdmin,
  asignarNumeroWhatsappAdmin,
  cambiarPlanAdmin,
  crearEnlaceClaveAdmin,
  crearEnlaceWhatsappAdmin,
  desconectarWhatsappAdmin,
  crearNegocioAdmin,
  entrarSoporteAdmin,
  pausarPlataformaAdmin,
  reactivarNegocioAdmin,
  registrarCobroAdmin,
  renovarCredencialAdmin,
  suspenderNegocioAdmin,
  type ResultadoAdmin,
} from "@/controllers/admin/acciones";
import type { PlanDb } from "@/models/plataforma";

const campo =
  "mt-1 min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";
const btnPrim =
  "min-h-11 cursor-pointer rounded-xl bg-[var(--arm-brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] disabled:opacity-50";
const btnSec =
  "min-h-11 cursor-pointer rounded-xl border border-[var(--arm-control)] bg-white px-4 py-2 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] disabled:opacity-50";
const btnPeligro =
  "min-h-11 cursor-pointer rounded-xl bg-[var(--arm-danger)] px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50";

function Aviso({ estado }: { estado: ResultadoAdmin }) {
  const [copiado, setCopiado] = useState(false);
  if (!estado) return null;
  return (
    <div className="space-y-2">
      {estado.error && (
        <p role="alert" className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm text-[var(--arm-danger-ink)]">
          {estado.error}
        </p>
      )}
      {estado.ok && (
        <p role="status" className="rounded-lg border border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] px-3 py-2 text-sm text-[var(--arm-brand-soft-ink)]">
          {estado.ok}
        </p>
      )}
      {estado.enlace && (
        <div className="rounded-lg border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3 text-sm">
          <p className="break-all font-mono text-xs">{estado.enlace}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(estado.enlace ?? "");
                setCopiado(true);
              }}
              className={btnSec}
            >
              {copiado ? "Enlace copiado" : "Copiar enlace"}
            </button>
            {estado.mensajeWhatsapp && (
              <a
                href={`https://wa.me/?text=${encodeURIComponent(estado.mensajeWhatsapp)}`}
                target="_blank"
                rel="noreferrer"
                className={btnPrim}
              >
                Enviar por WhatsApp
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function FormCrearNegocio({ planes }: { planes: PlanDb[] }) {
  const [estado, accion, env] = useActionState(crearNegocioAdmin, null);
  const [abierto, setAbierto] = useState(false);
  const [en14Dias] = useState(() => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10));

  return (
    <div className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">Alta de negocio</span>
        <button type="button" onClick={() => setAbierto((v) => !v)} className={btnPrim}>
          {abierto ? "Cerrar" : "Crear negocio"}
        </button>
      </div>
      {abierto && (
        <form action={accion} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            Nombre del negocio
            <input name="nombreNegocio" required minLength={2} maxLength={80} className={campo} />
          </label>
          <label className="text-sm font-medium">
            A qué se dedica
            <input name="rubro" required minLength={2} maxLength={60} placeholder="Ej. Ferretería, ropa" className={campo} />
          </label>
          <CamposPaisMoneda clase={campo} />
          <label className="text-sm font-medium">
            Nombre del dueño
            <input name="nombre" required minLength={2} maxLength={80} className={campo} />
          </label>
          <label className="text-sm font-medium">
            Correo del dueño
            <input name="email" type="email" required className={campo} />
          </label>
          <label className="text-sm font-medium">
            Plan
            <select name="plan" defaultValue="prueba" className={campo}>
              {planes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre} (Bs {p.precioBs})
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium">
            Vence el
            <input name="venceEn" type="date" defaultValue={en14Dias} className={campo} />
          </label>
          <div className="sm:col-span-2 space-y-2">
            <button type="submit" disabled={env} className={btnPrim}>
              {env ? "Creando…" : "Crear negocio y generar invitación"}
            </button>
            <Aviso estado={estado} />
          </div>
        </form>
      )}
    </div>
  );
}

export function FormCambiarPlan({
  tenantId,
  planActual,
  venceActual,
  planes,
}: {
  tenantId: string;
  planActual: string;
  venceActual: string | null;
  planes: PlanDb[];
}) {
  const [estado, accion, env] = useActionState(cambiarPlanAdmin.bind(null, tenantId), null);
  return (
    <form action={accion} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">
          Plan
          <select name="planId" defaultValue={planActual} className={campo}>
            {planes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre} (Bs {p.precioBs})
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Vence el (opcional)
          <input name="venceEn" type="date" defaultValue={venceActual ?? ""} className={campo} />
        </label>
      </div>
      <button type="submit" disabled={env} className={btnPrim}>
        {env ? "Guardando…" : "Guardar plan"}
      </button>
      <Aviso estado={estado} />
    </form>
  );
}

export function AccionesServicioNegocio({
  tenantId,
  servicio,
  agenteEncendido,
  requiereFechaReactivar = false,
  vencePropuesto = "",
}: {
  tenantId: string;
  servicio: "activo" | "suspendido";
  agenteEncendido: boolean;
  requiereFechaReactivar?: boolean;
  vencePropuesto?: string;
}) {
  const [estSusp, accSusp, envSusp] = useActionState(suspenderNegocioAdmin.bind(null, tenantId), null);
  const [estReact, accReact, envReact] = useActionState(reactivarNegocioAdmin.bind(null, tenantId), null);
  const [estMsg, setEstMsg] = useState<ResultadoAdmin>(null);

  async function correr(fn: () => Promise<ResultadoAdmin>) {
    setEstMsg(await fn());
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {servicio === "suspendido" && !requiereFechaReactivar && (
          <button type="button" onClick={() => correr(() => reactivarNegocioAdmin(tenantId))} className={btnPrim}>
            Reactivar servicio
          </button>
        )}
        {agenteEncendido && (
          <button type="button" onClick={() => correr(() => apagarAgenteAdmin(tenantId))} className={btnSec}>
            Apagar agente
          </button>
        )}
        <button type="button" onClick={() => correr(() => crearEnlaceWhatsappAdmin(tenantId))} className={btnSec}>
          Crear enlace de WhatsApp
        </button>
        <button type="button" onClick={() => correr(() => crearEnlaceClaveAdmin(tenantId))} className={btnSec}>
          Enlace de clave nueva
        </button>
        <button type="button" onClick={() => correr(() => renovarCredencialAdmin(tenantId))} className={btnSec}>
          Renovar clave de conexión
        </button>
      </div>
      <Aviso estado={estMsg} />
      {servicio === "suspendido" && requiereFechaReactivar && (
        <form action={accReact} className="flex flex-wrap items-end gap-2 pt-2">
          <label className="min-w-48 text-sm font-medium">
            Nueva fecha de vencimiento
            <input
              name="venceEn"
              type="date"
              required
              defaultValue={vencePropuesto}
              className={campo}
            />
          </label>
          <button type="submit" disabled={envReact} className={btnPrim}>
            {envReact ? "Reactivando…" : "Reactivar servicio"}
          </button>
          <div className="w-full">
            <Aviso estado={estReact} />
          </div>
        </form>
      )}
      {servicio === "activo" && (
        <form action={accSusp} className="flex flex-wrap items-end gap-2 pt-2">
          <label className="min-w-56 flex-1 text-sm font-medium">
            Motivo para suspender
            <input name="motivo" required minLength={3} placeholder="Ej. Pago vencido" className={campo} />
          </label>
          <button type="submit" disabled={envSusp} className={btnPeligro}>
            {envSusp ? "Suspendiendo…" : "Suspender"}
          </button>
          <div className="w-full">
            <Aviso estado={estSusp} />
          </div>
        </form>
      )}
    </div>
  );
}

export function BotonDesconectarWhatsapp({ tenantId }: { tenantId: string }) {
  const [confirmar, setConfirmar] = useState(false);
  const [estado, setEstado] = useState<ResultadoAdmin>(null);
  const [env, setEnv] = useState(false);
  return (
    <div className="space-y-2">
      {confirmar ? (
        <div className="space-y-2 rounded-lg border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3 text-sm">
          <p>El agente dejará de atender este número hasta que se vuelva a conectar. ¿Desconectarlo?</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={env}
              onClick={async () => {
                setEnv(true);
                setEstado(await desconectarWhatsappAdmin(tenantId));
                setEnv(false);
                setConfirmar(false);
              }}
              className={btnPeligro}
            >
              {env ? "Desconectando…" : "Sí, desconectar"}
            </button>
            <button type="button" disabled={env} onClick={() => setConfirmar(false)} className={btnSec}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirmar(true)} className={btnSec}>
          Desconectar WhatsApp
        </button>
      )}
      <Aviso estado={estado} />
    </div>
  );
}

export function FormAsignarNumero({ tenantId }: { tenantId: string }) {
  const [estado, accion, env] = useActionState(asignarNumeroWhatsappAdmin.bind(null, tenantId), null);
  return (
    <form action={accion} className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm font-medium">
        Identificador del número
        <input name="phoneNumberId" required placeholder="Ej. 1029384756" className={campo} />
      </label>
      <label className="text-sm font-medium">
        Número visible (opcional)
        <input name="numeroVisible" placeholder="+591 700-00000" className={campo} />
      </label>
      <div className="flex items-end">
        <button type="submit" disabled={env} className={btnSec}>
          {env ? "Asignando…" : "Asignar número"}
        </button>
      </div>
      <div className="sm:col-span-3">
        <Aviso estado={estado} />
      </div>
    </form>
  );
}

export function FormEntrarSoporte({ tenantId }: { tenantId: string }) {
  const [estado, accion, env] = useActionState(entrarSoporteAdmin.bind(null, tenantId), null);
  return (
    <form action={accion} className="space-y-3">
      <label className="block text-sm font-medium">
        Motivo para entrar a ayudar (visible para el dueño, 10 a 200 letras)
        <input
          name="motivo"
          required
          minLength={10}
          maxLength={200}
          placeholder="Ej. Revisar por qué no aparece un producto en el catálogo"
          className={campo}
        />
      </label>
      <button type="submit" disabled={env} className={btnPrim}>
        {env ? "Entrando…" : "Entrar a ayudar (solo lectura · 30 min)"}
      </button>
      <Aviso estado={estado} />
    </form>
  );
}

export function FormEditarPlan({ plan, negocios }: { plan: PlanDb; negocios: number }) {
  const [estado, accion, env] = useActionState(actualizarPlanAdmin.bind(null, plan.id), null);
  return (
    <form action={accion} className="rounded-2xl border border-[var(--arm-border)] bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{plan.nombre}</h2>
        <span className="text-xs text-[var(--arm-muted)]">Afecta a {negocios} negocio(s)</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-sm font-medium">
          Nombre
          <input name="nombre" defaultValue={plan.nombre} required className={campo} />
        </label>
        <label className="text-sm font-medium">
          Precio (Bs)
          <input name="precioBs" defaultValue={String(plan.precioBs)} required className={campo} />
        </label>
        <label className="text-sm font-medium">
          Máx. productos (≤ 5000)
          <input name="maxProductos" type="number" min={1} max={5000} defaultValue={plan.maxProductos} required className={campo} />
        </label>
        <label className="text-sm font-medium">
          Conversaciones / mes
          <input name="maxConversaciones" type="number" min={1} defaultValue={plan.maxConversaciones} required className={campo} />
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="activo" defaultChecked={plan.activo} className="h-5 w-5" />
        Se ofrece públicamente
      </label>
      <button type="submit" disabled={env} className={btnPrim}>
        {env ? "Guardando…" : "Guardar cambios"}
      </button>
      <Aviso estado={estado} />
    </form>
  );
}

export function FormRegistrarCobro({
  negocios,
  planes,
  tenantFijo,
  desdeDefecto,
  hastaDefecto,
}: {
  negocios?: Array<{ tenantId: string; nombre: string }>;
  planes: PlanDb[];
  tenantFijo?: string;
  desdeDefecto: string;
  hastaDefecto: string;
}) {
  const [estado, accion, env] = useActionState(registrarCobroAdmin, null);
  const [idem] = useState(() => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : ""));

  return (
    <form action={accion} className="grid gap-3 sm:grid-cols-3">
      <input type="hidden" name="idempotencia" value={idem} />
      {tenantFijo ? (
        <input type="hidden" name="tenantId" value={tenantFijo} />
      ) : (
        <label className="text-sm font-medium">
          Negocio
          <select name="tenantId" required className={campo}>
            {(negocios ?? []).map((n) => (
              <option key={n.tenantId} value={n.tenantId}>
                {n.nombre}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="text-sm font-medium">
        Plan
        <select name="planId" defaultValue="basico" className={campo}>
          {planes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre} (Bs {p.precioBs})
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm font-medium">
        Monto (Bs)
        <input name="montoBs" required placeholder="199" className={campo} />
      </label>
      <label className="text-sm font-medium">
        Método
        <select name="metodo" defaultValue="qr" className={campo}>
          <option value="qr">QR</option>
          <option value="transferencia">Transferencia</option>
          <option value="efectivo">Efectivo</option>
          <option value="cortesia">Cortesía</option>
        </select>
      </label>
      <label className="text-sm font-medium">
        Referencia
        <input name="referencia" placeholder="Nro. comprobante" className={campo} />
      </label>
      <label className="text-sm font-medium">
        Desde
        <input name="desde" type="date" defaultValue={desdeDefecto} required className={campo} />
      </label>
      <label className="text-sm font-medium">
        Hasta
        <input name="hasta" type="date" defaultValue={hastaDefecto} required className={campo} />
      </label>
      <div className="sm:col-span-3 space-y-2">
        <button type="submit" disabled={env} className={btnPrim}>
          {env ? "Registrando…" : "Registrar cobro"}
        </button>
        <Aviso estado={estado} />
      </div>
    </form>
  );
}

export function FormAnularCobro({ cobroId }: { cobroId: number }) {
  const [estado, accion, env] = useActionState(anularCobroAdmin.bind(null, cobroId), null);
  return (
    <form action={accion} className="mt-2 flex flex-wrap items-center gap-2">
      <input
        name="motivo"
        aria-label="Motivo de anulación"
        required
        minLength={3}
        placeholder="Motivo de anulación"
        className="min-h-11 rounded-lg border border-[var(--arm-control)] px-2.5 text-sm"
      />
      <button type="submit" disabled={env} className={btnSec}>
        {env ? "Anulando…" : "Anular"}
      </button>
      <Aviso estado={estado} />
    </form>
  );
}

export function FormPausaGeneral({ pausada }: { pausada: boolean }) {
  const [estado, accion, env] = useActionState(pausarPlataformaAdmin, null);
  return (
    <form action={accion} className="space-y-3">
      <input type="hidden" name="pausada" value={pausada ? "false" : "true"} />
      {!pausada && (
        <label className="block text-sm font-medium">
          Escriba PAUSAR para confirmar
          <input name="confirmacion" required placeholder="PAUSAR" className={campo} />
        </label>
      )}
      <label className="block text-sm font-medium">
        Motivo
        <input name="motivo" required minLength={3} placeholder="Ej. Mantenimiento urgente" className={campo} />
      </label>
      <button type="submit" disabled={env} className={pausada ? btnPrim : btnPeligro}>
        {env ? "Aplicando…" : pausada ? "Reanudar todos los agentes" : "Pausar todos los agentes"}
      </button>
      <Aviso estado={estado} />
    </form>
  );
}
