import { Suspense } from "react";
import { listarEventos, resumenEventos } from "@/models/eventos-salida";
import { reintentarEventoPanel } from "../../../controllers/panel";
import { BotonSubmit } from "../../../views/panel/controles";
import { MarcoPanel, Tarjeta, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Avisos al agente · ARM" };

export default function Eventos() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando avisos…</p>}>
      <Contenido />
    </Suspense>
  );
}

const caja = "rounded-xl border border-[var(--arm-border)] bg-white p-4";
const ETIQUETA: Record<string, string> = {
  pago_aprobado: "Pago aprobado",
  pago_rechazado: "Pago rechazado",
  envio_cotizado: "Envío cotizado",
  pedido_en_camino: "Pedido en camino",
  pedido_listo_para_recoger: "Listo para recoger",
  pedido_entregado: "Pedido entregado",
  devolucion_aprobada: "Devolución aprobada",
  devolucion_rechazada: "Devolución rechazada",
  pago_envio_aprobado: "Pago del envío aprobado",
  pago_envio_rechazado: "Pago del envío rechazado",
  pedido_cancelado: "Pedido cancelado",
  atencion_tomada: "Atención tomada",
  atencion_finalizada: "Atención finalizada",
};

async function Contenido() {
  const s = await sesionConPermiso("eventos");
  const [resumen, problemas, recientes] = await Promise.all([
    resumenEventos(s.tenantId),
    Promise.all([listarEventos(s.tenantId, { estado: "fallido", limite: 50 }), listarEventos(s.tenantId, { estado: "pendiente", limite: 50 })]).then(([f, p]) => [...f, ...p]),
    listarEventos(s.tenantId, { estado: "entregado", limite: 20 }),
  ]);

  return (
    <MarcoPanel
      activa="eventos"
      sesion={s}
      titulo="Avisos al agente"
      subtitulo="Cada cambio de un pedido (pago, envío, entrega) se avisa al agente para que escriba al cliente. Aquí ve lo que está en espera o falló."
    >
      <div className="space-y-5">
        <section className="grid gap-3 sm:grid-cols-3">
          <Tarjeta titulo="En espera" valor={String(resumen.pendientes)} tono={resumen.pendientes > 0 ? "aviso" : undefined} />
          <Tarjeta titulo="Fallidos" valor={String(resumen.fallidos)} tono={resumen.fallidos > 0 ? "alerta" : "ok"} />
          <Tarjeta titulo="Entregados" valor={String(resumen.entregados)} />
        </section>
        <section className={caja}>
          <h2 className="mb-2 font-medium">En espera o fallidos</h2>
          {problemas.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Todo está entregado.</p>
          ) : (
            <ul className="divide-y divide-[var(--arm-border)] text-sm">
              {problemas.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="font-medium">
                      {ETIQUETA[e.tipo] ?? e.tipo} {e.pedidoCodigo ? `· ${e.pedidoCodigo}` : ""} <span className="text-[var(--arm-muted)]">({e.estado}, {e.intentos} intentos)</span>
                    </p>
                    <p className="text-[var(--arm-muted)]">{fechaCorta(e.creado)}{e.ultimoError ? ` · ${e.ultimoError}` : ""}</p>
                  </div>
                  <form action={reintentarEventoPanel.bind(null, e.id)}>
                    <BotonSubmit>Reintentar</BotonSubmit>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className={caja}>
          <h2 className="mb-2 font-medium">Últimos entregados</h2>
          <ul className="space-y-1 text-sm">
            {recientes.map((e) => (
              <li key={e.id}>{ETIQUETA[e.tipo] ?? e.tipo} {e.pedidoCodigo ? `· ${e.pedidoCodigo}` : ""} <span className="text-[var(--arm-muted)]">· {fechaCorta(e.entregadoEn ?? e.creado)}</span></li>
            ))}
          </ul>
        </section>
      </div>
    </MarcoPanel>
  );
}
