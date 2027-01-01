import { Suspense } from "react";
import { listarEventos, resumenEventos } from "@/models/eventos-salida";
import { FormReintentarEvento } from "@/views/panel/formularios/acciones-pedido";
import { ETIQUETA_EVENTO_ESTADO, ETIQUETA_EVENTO_TIPO, etiqueta } from "@/views/panel/textos";
import { MarcoPanel, Tarjeta, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Avisos a clientes · ARM" };

export default function Eventos() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando avisos…</p>}>
      <Contenido />
    </Suspense>
  );
}

const CAJA = "rounded-xl border border-[var(--arm-border)] bg-white p-4";

async function Contenido() {
  const s = await sesionConPermiso("eventos");
  const [resumen, problemas, recientes] = await Promise.all([
    resumenEventos(s.tenantId),
    Promise.all([
      listarEventos(s.tenantId, { estado: "fallido", limite: 50 }),
      listarEventos(s.tenantId, { estado: "pendiente", limite: 50 }),
    ]).then(([f, p]) => [...f, ...p]),
    listarEventos(s.tenantId, { estado: "entregado", limite: 20 }),
  ]);

  return (
    <MarcoPanel
      activa="eventos"
      sesion={s}
      titulo="Avisos a clientes"
      subtitulo="Cada cambio de un pedido (pago, envío, entrega) avisa al cliente por WhatsApp. Aquí ve lo que espera envío o falló."
    >
      <div className="space-y-5">
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Tarjeta titulo="En espera" valor={String(resumen.pendientes)} tono={resumen.pendientes > 0 ? "aviso" : undefined} />
          <Tarjeta titulo="Con error" valor={String(resumen.fallidos)} tono={resumen.fallidos > 0 ? "alerta" : "ok"} />
          <Tarjeta titulo="Enviados" valor={String(resumen.entregados)} />
        </section>

        <section className={CAJA}>
          <h2 className="mb-3 text-base font-semibold text-[var(--arm-ink)]">En espera o con error</h2>
          {problemas.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Todo está enviado.</p>
          ) : (
            <ul className="divide-y divide-[var(--arm-border)] text-sm">
              {problemas.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[var(--arm-ink)]">
                      {etiqueta(ETIQUETA_EVENTO_TIPO, e.tipo)}
                      {e.pedidoCodigo ? ` · ${e.pedidoCodigo}` : ""}
                      <span className="ml-2 rounded-full bg-[var(--arm-pend-soft)] px-2 py-0.5 text-xs font-medium text-[var(--arm-pend-soft-ink)]">
                        {etiqueta(ETIQUETA_EVENTO_ESTADO, e.estado)} · {e.intentos} {e.intentos === 1 ? "intento" : "intentos"}
                      </span>
                    </p>
                    <p className="mt-0.5 text-sm text-[var(--arm-muted)]">
                      {fechaCorta(e.creado)}
                      {e.ultimoError ? ` · ${e.ultimoError}` : ""}
                    </p>
                  </div>
                  <FormReintentarEvento eventoId={e.id} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={CAJA}>
          <h2 className="mb-3 text-base font-semibold text-[var(--arm-ink)]">Últimos enviados</h2>
          {recientes.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Todavía no hay avisos enviados.</p>
          ) : (
            <ul className="divide-y divide-[var(--arm-border)] text-sm">
              {recientes.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span className="font-medium text-[var(--arm-ink)]">
                    {etiqueta(ETIQUETA_EVENTO_TIPO, e.tipo)}
                    {e.pedidoCodigo ? ` · ${e.pedidoCodigo}` : ""}
                  </span>
                  <span className="text-xs text-[var(--arm-muted)]">{fechaCorta(e.entregadoEn ?? e.creado)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </MarcoPanel>
  );
}
