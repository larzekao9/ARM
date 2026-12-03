import { urlChatNova } from "@/views/panel/nova-url";
import { and, asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import { ahoraLocal, citasPorConfirmar, citasProximas, configDeAgenda, nombreDeFecha } from "@/models/agenda";
import { cotizacionesPendientes, deliveriesPorPedir } from "@/models/cotizaciones";
import { leerEscalamientos, leerPedidos } from "@/models/datos";
import { db, schema } from "@/models/db";
import { ETIQUETA_ENTREGA, entregasPendientes, siguienteEntrega, type EntregaEstado } from "@/models/entregas";
import { comprobantesPorValidar } from "@/models/pagos";
import { puede } from "@/controllers/permisos";
import {
  aprobar,
  aprobarDevolucionPanel,
  atender,
  avanzarEntregaPanel,
  cancelarCita,
  confirmarCita,
  cotizarDeliveryPanel,
  pedirDeliveryPanel,
  rechazar,
  rechazarDevolucionPanel,
  recibirDevolucionPanel,
} from "../../controllers/panel";
import { BotonSubmit } from "../../views/panel/controles";
import { AvisoBanner, MarcoPanel, bs, fechaCorta, sesionConPermiso } from "../../views/panel/ui";

export const metadata = { title: "Atención hoy · ARM" };

const ETAPA_DELIVERY_CORTA: Record<string, string> = {
  pendiente_datos: "esperando ubicación y teléfono del cliente",
  pendiente: "por cotizar con la empresa",
  cotizada: "cotizado, el cliente elige quién paga el envío",
  por_pagar: "esperando el pago del envío",
  por_validar: "pago del envío por validar",
  aceptada: "listo: falta pedir el delivery",
  pedida: "delivery pedido a la empresa",
};

export default function Panel(props: { searchParams: Promise<{ aviso?: string; ok?: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando mostrador…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

function Chequeo({ ok, texto }: { ok: boolean; texto: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${
        ok ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-1 ring-amber-200"
      }`}
    >
      <span aria-hidden="true">{ok ? "✓" : "!"}</span>
      <span>{texto}</span>
    </span>
  );
}

const ETIQUETA_PEDIDO: Record<string, { texto: string; clase: string }> = {
  pendiente_pago: { texto: "Sin pagar", clase: "bg-amber-50 text-amber-900 ring-1 ring-amber-200" },
  por_validar: { texto: "Pago por validar", clase: "bg-sky-50 text-sky-900 ring-1 ring-sky-200" },
  pagado: { texto: "Pagado", clase: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200" },
  rechazado: { texto: "Pago rechazado", clase: "bg-red-50 text-red-800 ring-1 ring-red-200" },
  cancelado: { texto: "Cancelado", clase: "bg-neutral-100 text-neutral-600 ring-1 ring-neutral-200" },
};

const MOTIVO_CASO: Record<string, string> = {
  mayoreo: "Consulta de mayoreo",
  descuento: "Solicitud de descuento",
  reclamo: "Reclamo de cliente",
  pide_persona: "Pidió atención humana",
  otro: "Caso especial",
};

async function devolucionesAbiertasDe(tenantId: string) {
  const devs = await db
    .select()
    .from(schema.devoluciones)
    .where(and(eq(schema.devoluciones.tenantId, tenantId), inArray(schema.devoluciones.estado, ["solicitada", "aprobada"])))
    .orderBy(asc(schema.devoluciones.id));
  if (devs.length === 0) return [];
  const lineas = await db
    .select()
    .from(schema.devolucionLineas)
    .where(inArray(schema.devolucionLineas.devolucionId, devs.map((d) => d.id)));
  const itemsPed = await db
    .select()
    .from(schema.pedidoItems)
    .where(
      and(
        eq(schema.pedidoItems.tenantId, tenantId),
        inArray(
          schema.pedidoItems.pedidoCodigo,
          [...new Set(devs.map((d) => d.pedidoCodigo))],
        ),
      ),
    );
  const nombreProd = new Map(itemsPed.map((i) => [`${i.pedidoCodigo}:${i.productoId}`, i.nombre]));
  return devs.map((d) => {
    const ls = lineas.filter((l) => l.devolucionId === d.id);
    return {
      ...d,
      montoTotalBs: ls.reduce((s, l) => s + l.montoBs, 0),
      detalleItems: ls.map((l) => `${l.cantidad} × ${nombreProd.get(`${d.pedidoCodigo}:${l.productoId}`) ?? l.productoId}`),
    };
  });
}

async function Contenido({ searchParams }: { searchParams: Promise<{ aviso?: string; ok?: string }> }) {
  const { aviso, ok } = await searchParams;
  const sesion = await sesionConPermiso("ver_panel");
  const TENANT = sesion.tenantId;
  const veePagos = puede(sesion.rol, "pagos");

  const [porValidar, pedidos, escalamientos, entregas, porCotizar, porPedir, devoluciones] = await Promise.all([
    veePagos ? comprobantesPorValidar(TENANT) : Promise.resolve([]),
    leerPedidos(TENANT),
    leerEscalamientos(TENANT),
    entregasPendientes(TENANT),
    cotizacionesPendientes(TENANT),
    deliveriesPorPedir(TENANT),
    devolucionesAbiertasDe(TENANT),
  ]);
  const { cfg: agenda } = await configDeAgenda(TENANT);
  const [citasPendientes, citasConfirmadas] = agenda.activa
    ? await Promise.all([citasPorConfirmar(TENANT), citasProximas(TENANT, ahoraLocal(agenda.zona).fecha)])
    : [[], []];

  const abiertos = escalamientos.filter((e) => e.estado === "abierto");
  const recientes = [...pedidos].reverse().slice(0, 8);
  const totalPendientes =
    porValidar.length + porCotizar.length + porPedir.length + devoluciones.length + entregas.length + abiertos.length + citasPendientes.length;

  const colas = [
    { id: "pagos", etiqueta: "Pagos por validar", n: porValidar.length, urgente: porValidar.length > 0 },
    { id: "cotizaciones", etiqueta: "Envíos por cotizar", n: porCotizar.length, urgente: porCotizar.length > 0 },
    { id: "pedir-delivery", etiqueta: "Deliveries por pedir", n: porPedir.length, urgente: porPedir.length > 0 },
    { id: "devoluciones", etiqueta: "Devoluciones", n: devoluciones.length, urgente: devoluciones.length > 0 },
    { id: "entregas", etiqueta: "Entregas en curso", n: entregas.length, urgente: false },
    { id: "casos", etiqueta: "Clientes esperando", n: abiertos.length, urgente: abiertos.length > 0 },
    ...(agenda.activa ? [{ id: "citas", etiqueta: "Citas por confirmar", n: citasPendientes.length, urgente: citasPendientes.length > 0 }] : []),
  ];

  const campo = "rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917] placeholder:text-neutral-400 focus:border-[#0b5d4b] focus:outline-none";

  return (
    <MarcoPanel
      activa="pendientes"
      sesion={sesion}
      titulo="Mostrador de atención"
      subtitulo="Todo lo que Nova registró y espera validación o despacho de una persona."
      acciones={
        <Link
          href="/panel/pedidos"
          className="rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-2 text-sm font-medium text-[#111917] hover:bg-[#eef1ef]"
        >
          Ver todos los pedidos
        </Link>
      }
    >
      {ok && <AvisoBanner tipo="ok" texto={ok} />}
      {aviso && <AvisoBanner tipo="aviso" texto={aviso} />}

      {/* Barra rápida de colas operativas */}
      <section aria-label="Resumen de colas pendientes" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {colas.map((c) => (
          <a
            key={c.id}
            href={`#${c.id}`}
            className={`rounded-xl border p-3.5 transition-colors ${
              c.n > 0
                ? c.urgente
                  ? "border-amber-300 bg-amber-50/70 hover:border-amber-500"
                  : "border-sky-200 bg-sky-50/60 hover:border-sky-400"
                : "border-[var(--arm-border)] bg-white opacity-75 hover:opacity-100"
            }`}
          >
            <p className="text-xs font-medium text-[var(--arm-muted)]">{c.etiqueta}</p>
            <p className={`tabular-nums mt-1 text-2xl font-semibold ${c.n > 0 ? (c.urgente ? "text-amber-900" : "text-sky-900") : "text-neutral-400"}`}>
              {c.n}
            </p>
          </a>
        ))}
      </section>

      {totalPendientes === 0 && (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-6">
          <h2 className="text-base font-semibold text-emerald-950">Todo está al día</h2>
          <p className="mt-1 text-sm text-emerald-900/80">
            No hay comprobantes, cotizaciones de envío, devoluciones, entregas ni clientes esperando respuesta humana en este momento.
            {citasConfirmadas.length > 0 ? ` Tiene ${citasConfirmadas.length} cita(s) confirmada(s) en agenda.` : ""}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/panel/resumen" className="rounded-lg bg-[#0b5d4b] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#084739]">
              Ver resumen de ventas
            </Link>
            <Link href="/panel/inventario" className="rounded-lg border border-emerald-300 bg-white px-3.5 py-2 text-xs font-medium text-emerald-950 hover:bg-emerald-50">
              Revisar stock
            </Link>
          </div>
        </section>
      )}

      {/* 1. Pagos por validar */}
      {veePagos && porValidar.length > 0 && (
        <section id="pagos" className="scroll-mt-6 space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Pagos por validar ({porValidar.length})</h2>
            <span className="text-xs text-[var(--arm-muted)]">Confirme siempre en su banco antes de aprobar</span>
          </div>
          <div className="space-y-3">
            {porValidar.map(({ c, total: totalPedido, costoEnvio }) => {
              const esDelEnvio = c.concepto === "envio";
              const total = esDelEnvio ? (costoEnvio ?? 0) : totalPedido;
              const v = c.validaciones as { legible: boolean; monto_ok: boolean; destinatario_ok: boolean; operacion_nueva: boolean; fecha_ok: boolean };
              const todoOk = v.legible && v.monto_ok && v.destinatario_ok && v.operacion_nueva && v.fecha_ok;
              return (
                <article key={c.id} className="flex flex-col gap-4 rounded-xl border border-[var(--arm-border)] bg-white p-4 sm:flex-row">
                  <a
                    href={`/api/panel/comprobantes/${c.id}/imagen`}
                    target="_blank"
                    rel="noreferrer"
                    className="group relative shrink-0 overflow-hidden rounded-lg border border-[var(--arm-border)] bg-neutral-50"
                    title="Abrir captura completa en nueva pestaña"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/panel/comprobantes/${c.id}/imagen`} alt={`Comprobante ${c.id}`} className="h-44 w-full object-cover sm:w-36" />
                    <span className="block bg-neutral-900/75 py-1 text-center text-[11px] font-medium text-white group-hover:bg-neutral-900">
                      Ampliar imagen
                    </span>
                  </a>
                  <div className="flex-1 space-y-2.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-[#111917]">
                        <Link href={`/panel/pedidos/${c.pedidoCodigo}`} className="font-mono text-[#0b5d4b] underline-offset-2 hover:underline">
                          {c.pedidoCodigo}
                        </Link>{" "}
                        · {esDelEnvio ? "Pago del ENVÍO" : "Total esperado"}: <span className="tabular-nums">{bs(total)}</span>
                      </p>
                      <span className="text-xs text-[var(--arm-muted)]">Comprobante #{c.id}</span>
                    </div>
                    <p className="text-xs text-[var(--arm-muted)]">
                      Datos leídos: monto <strong className="tabular-nums text-[#111917]">{bs(c.montoBs)}</strong> · fecha{" "}
                      <strong className="text-[#111917]">{c.fechaOperacion ?? "—"}</strong> · operación{" "}
                      <strong className="font-mono text-[#111917]">{c.nroOperacion ?? "—"}</strong> · destinatario «{c.destinatario ?? "—"}»
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Chequeo ok={v.legible} texto={v.legible ? "Lectura completa" : "Lectura incompleta"} />
                      <Chequeo
                        ok={v.monto_ok}
                        texto={v.monto_ok ? "Monto coincide" : c.montoBs != null ? `Monto distinto (${bs(c.montoBs)})` : "Verificar monto"}
                      />
                      <Chequeo ok={v.destinatario_ok} texto={v.destinatario_ok ? "Destinatario válido" : "Revisar destinatario"} />
                      <Chequeo ok={v.operacion_nueva} texto={v.operacion_nueva ? "Operación única" : "Operación repetida"} />
                      <Chequeo ok={v.fecha_ok} texto={v.fecha_ok ? "Fecha reciente" : "Revisar fecha"} />
                    </div>
                    <p className="text-xs text-[var(--arm-muted)]">
                      {todoOk
                        ? "Los chequeos automáticos coinciden; verifique en su extracto bancario antes de aprobar."
                        : "Hay alertas en la lectura automática: revise la captura con cuidado."}
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <form action={aprobar.bind(null, c.id)}>
                        <BotonSubmit variante="exito" cargandoTexto="Aprobando…">
                          Aprobar pago
                        </BotonSubmit>
                      </form>
                      <form action={rechazar.bind(null, c.id)} className="flex flex-1 flex-wrap items-center gap-2">
                        <input
                          name="motivo"
                          required
                          aria-label="Motivo del rechazo"
                          placeholder="Motivo si rechaza (ej. monto incompleto)"
                          className={`${campo} min-w-56 flex-1`}
                        />
                        <BotonSubmit variante="peligro" cargandoTexto="Rechazando…">
                          Rechazar
                        </BotonSubmit>
                      </form>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. Deliveries externos por cotizar */}
      {porCotizar.length > 0 && (
        <section id="cotizaciones" className="scroll-mt-6 space-y-3">
          <h2 className="text-base font-semibold">Envíos externos por cotizar ({porCotizar.length})</h2>
          <div className="space-y-3">
            {porCotizar.map((c) => (
              <article key={c.id} className="space-y-3 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    <Link href={`/panel/pedidos/${c.pedidoCodigo}`} className="font-mono text-[#0b5d4b] hover:underline">
                      {c.pedidoCodigo}
                    </Link>{" "}
                    · {c.nombre ?? "Cliente sin nombre"} · Subtotal productos: <span className="tabular-nums">{bs(c.subtotalBs)}</span>
                  </p>
                  <span className="text-xs text-[var(--arm-muted)]">{c.resourceId}</span>
                </div>
                <p className="text-xs text-[var(--arm-muted)]">Productos: {c.items.join(", ")}</p>
                <div className="space-y-1 text-xs">
                  <p>
                    <strong>Dirección:</strong> {c.direccion ?? <span className="text-[var(--arm-muted)]">no escribió dirección (usar el mapa)</span>}
                  </p>
                  {c.ubicacion && (
                    <p>
                      <strong>Ubicación:</strong>{" "}
                      {/^https?:\/\//.test(c.ubicacion) ? (
                        <a href={c.ubicacion} target="_blank" rel="noreferrer" className="text-[#0b5d4b] underline">
                          Abrir en el mapa
                        </a>
                      ) : (
                        c.ubicacion
                      )}
                    </p>
                  )}
                  <p>
                    <strong>Teléfono:</strong> <span className="tabular-nums">{c.telefono ?? "—"}</span>
                  </p>
                  {c.nota && (
                    <p>
                      <strong>Nota:</strong> {c.nota}
                    </p>
                  )}
                </div>
                <form action={cotizarDeliveryPanel.bind(null, c.pedidoCodigo)} className="flex flex-wrap items-end gap-2.5 pt-1">
                  <label className="flex flex-col gap-1 text-xs text-[var(--arm-muted)]">
                    Transportista
                    <input name="transportista" required placeholder="Ej. Moto Express" className={`${campo} w-48`} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-[var(--arm-muted)]">
                    Cobrar al cliente (Bs)
                    <input name="costo_cliente" required type="number" step="0.01" min="0" placeholder="35" className={`${campo} tabular-nums w-40`} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-[var(--arm-muted)]">
                    Costo real (opcional)
                    <input name="costo_real" type="number" step="0.01" min="0" placeholder="28" className={`${campo} tabular-nums w-36`} />
                  </label>
                  <BotonSubmit variante="aviso" cargandoTexto="Guardando…">
                    Confirmar cotización
                  </BotonSubmit>
                </form>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 2b. Deliveries aceptados: pedirlos a la empresa */}
      {porPedir.length > 0 && (
        <section id="pedir-delivery" className="scroll-mt-6 space-y-3">
          <h2 className="text-base font-semibold">Deliveries por pedir a la empresa ({porPedir.length})</h2>
          <div className="space-y-3">
            {porPedir.map((c) => (
              <article key={c.id} className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
                <p className="font-semibold">
                  <Link href={`/panel/pedidos/${c.pedidoCodigo}`} className="font-mono text-[#0b5d4b] hover:underline">
                    {c.pedidoCodigo}
                  </Link>{" "}
                  · {c.nombre ?? "Cliente sin nombre"} · {c.transportista ?? "Empresa"} · <span className="tabular-nums">{bs(c.costoClienteBs)}</span>
                </p>
                <p className="text-xs text-[var(--arm-muted)]">
                  {c.modalidadPago === "directo" ? "El cliente le paga el envío directo a la empresa." : "El cliente ya pagó el envío a la tienda: la tienda paga a la empresa."}
                </p>
                <p className="text-xs">
                  {c.direccion ?? c.ubicacion ?? "—"} · tel. <span className="tabular-nums">{c.telefono ?? "—"}</span>
                  {c.nota ? ` · ${c.nota}` : ""}
                </p>
                <form action={pedirDeliveryPanel.bind(null, c.pedidoCodigo)} className="pt-1">
                  <BotonSubmit variante="aviso" cargandoTexto="Guardando…">
                    Ya pedí el delivery
                  </BotonSubmit>
                </form>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 3. Devoluciones solicitadas / aprobadas por recibir */}
      {devoluciones.length > 0 && (
        <section id="devoluciones" className="scroll-mt-6 space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Solicitudes de devolución ({devoluciones.length})</h2>
            <span className="text-xs text-[var(--arm-muted)]">El cliente solo solicita; usted aprueba, recibe y reembolsa</span>
          </div>
          <div className="space-y-3">
            {devoluciones.map((d) => (
              <article key={d.id} className="space-y-3 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    Devolución #{d.id} · Pedido{" "}
                    <Link href={`/panel/pedidos/${d.pedidoCodigo}`} className="font-mono text-[#0b5d4b] hover:underline">
                      {d.pedidoCodigo}
                    </Link>{" "}
                    · Monto ítems: <span className="tabular-nums">{bs(d.montoTotalBs)}</span>
                  </p>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      d.estado === "solicitada" ? "bg-amber-100 text-amber-900" : "bg-sky-100 text-sky-900"
                    }`}
                  >
                    {d.estado === "solicitada" ? "Por revisar" : "Aprobada · esperando recepción"}
                  </span>
                </div>
                <p className="text-xs text-[var(--arm-muted)]">
                  Ítems: <strong className="text-[#111917]">{d.detalleItems.join(", ")}</strong> · Cliente: {d.resourceId ?? "—"} ·{" "}
                  {fechaCorta(d.creado)}
                </p>
                <p className="rounded-lg bg-[var(--arm-surface-muted)] px-3 py-2 text-xs text-[#111917]">
                  <strong>Motivo declarado:</strong> «{d.motivo}»
                </p>

                {d.estado === "solicitada" ? (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <form action={aprobarDevolucionPanel.bind(null, d.id)}>
                      <BotonSubmit variante="exito" cargandoTexto="Aprobando…">
                        Aprobar devolución
                      </BotonSubmit>
                    </form>
                    <form action={rechazarDevolucionPanel.bind(null, d.id)} className="flex flex-1 flex-wrap items-center gap-2">
                      <input
                        name="motivo"
                        required
                        aria-label="Motivo de rechazo de la devolución"
                        placeholder="Motivo si rechaza (ej. fuera de plazo o usado)"
                        className={`${campo} min-w-56 flex-1`}
                      />
                      <BotonSubmit variante="peligro" cargandoTexto="Rechazando…">
                        Rechazar
                      </BotonSubmit>
                    </form>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <form action={recibirDevolucionPanel.bind(null, d.id)} className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#111917]">
                        <input type="checkbox" name="reintegrar_stock" value="si" defaultChecked className="h-4 w-4 accent-[#0b5d4b]" />
                        Sumar unidades devueltas nuevamente al stock
                      </label>
                      <BotonSubmit variante="primario" cargandoTexto="Registrando…">
                        Confirmar producto recibido
                      </BotonSubmit>
                    </form>
                    <Link href={`/panel/pedidos/${d.pedidoCodigo}#postventa`} className="text-xs font-medium text-[#0b5d4b] hover:underline">
                      Ir al pedido para registrar reembolso →
                    </Link>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 4. Entregas por atender */}
      {entregas.length > 0 && (
        <section id="entregas" className="scroll-mt-6 space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Entregas en curso ({entregas.length})</h2>
            <span className="text-xs text-[var(--arm-muted)]">Solo pedidos con pago ya confirmado</span>
          </div>
          <div className="space-y-2.5">
            {entregas.map((e) => {
              const sig = siguienteEntrega(e.tipoEntrega, e.entregaEstado);
              return (
                <article
                  key={e.codigo}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/panel/pedidos/${e.codigo}`} className="font-mono font-semibold text-[#0b5d4b] hover:underline">
                        {e.codigo}
                      </Link>
                      <span className="font-medium">{e.nombre ?? "Cliente sin nombre"}</span>
                      <span className="tabular-nums text-[var(--arm-muted)]">· {bs(e.totalBs)}</span>
                      <span className="rounded-md bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-900 ring-1 ring-sky-200">
                        {ETIQUETA_ENTREGA[e.entregaEstado as EntregaEstado] ?? e.entregaEstado}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--arm-muted)]">{e.items.join(", ")}</p>
                    <p className="text-xs text-[var(--arm-muted)]">
                      {e.tipoEntrega === "delivery"
                        ? `Delivery · ${(e.deliveryEtapa && ETAPA_DELIVERY_CORTA[e.deliveryEtapa]) || "esperando datos del cliente"}${e.direccion ? ` · ${e.direccion}` : ""}`
                        : "Recojo en tienda"}{" "}
                      · {e.resourceId}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/panel/pedidos/${e.codigo}`}
                      className="rounded-lg border border-[var(--arm-border)] px-3 py-2 text-xs font-medium text-[#111917] hover:bg-[#eef1ef]"
                    >
                      Guía / detalle
                    </Link>
                    {sig && (
                      <form action={avanzarEntregaPanel.bind(null, e.codigo, e.entregaEstado)}>
                        <BotonSubmit variante="info" cargandoTexto="Actualizando…">
                          Pasar a «{ETIQUETA_ENTREGA[sig]}»
                        </BotonSubmit>
                      </form>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Casos conversacionales para una persona */}
      {abiertos.length > 0 && (
        <section id="casos" className="scroll-mt-6 space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Clientes esperando a una persona ({abiertos.length})</h2>
            <span className="text-xs text-[var(--arm-muted)]">Mientras el caso sigue abierto, Nova permanece en silencio con ese cliente</span>
          </div>
          <div className="space-y-2.5">
            {abiertos.map((e) => (
              <article
                key={e.id}
                className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm"
              >
                <div className="max-w-2xl space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
                      {MOTIVO_CASO[e.motivo] ?? e.motivo}
                    </span>
                    <span className="font-mono text-xs text-[var(--arm-muted)]">{e.resourceId}</span>
                    {e.pedidoCodigo && (
                      <Link href={`/panel/pedidos/${e.pedidoCodigo}`} className="font-mono text-xs text-[#0b5d4b] hover:underline">
                        {e.pedidoCodigo}
                      </Link>
                    )}
                    <span className="text-xs text-[var(--arm-muted)]">· {fechaCorta(e.creado)}</span>
                  </div>
                  <p className="text-sm text-[#111917]">{e.resumen}</p>
                </div>
                <form action={atender.bind(null, e.id)}>
                  <BotonSubmit variante="secundario" cargandoTexto="Cerrando…">
                    Marcar resuelto (reactivar Nova)
                  </BotonSubmit>
                </form>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 6. Visitas y recojos agendados */}
      {agenda.activa && citasPendientes.length > 0 && (
        <section id="citas" className="scroll-mt-6 space-y-3">
          <h2 className="text-base font-semibold">Visitas y recojos por confirmar ({citasPendientes.length})</h2>
          <div className="space-y-2.5">
            {citasPendientes.map((c) => (
              <article
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm"
              >
                <div>
                  <p className="font-medium">
                    <span className="rounded bg-[#e6f3ef] px-2 py-0.5 text-xs font-semibold text-[#0b5d4b]">
                      {c.tipo === "recojo" ? "Recojo" : "Visita"}
                    </span>{" "}
                    <span className="ml-1">{nombreDeFecha(c.fecha)} a las {c.hora}</span>
                    {c.pedidoCodigo && (
                      <>
                        {" · "}
                        <Link href={`/panel/pedidos/${c.pedidoCodigo}`} className="font-mono text-[#0b5d4b] hover:underline">
                          {c.pedidoCodigo}
                        </Link>
                      </>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--arm-muted)]">Cliente: {c.resourceId}</p>
                </div>
                <div className="flex gap-2">
                  <form action={confirmarCita.bind(null, c.id)}>
                    <BotonSubmit variante="exito" chico cargandoTexto="Confirmando…">
                      Confirmar
                    </BotonSubmit>
                  </form>
                  <form action={cancelarCita.bind(null, c.id)}>
                    <BotonSubmit variante="peligro" chico confirmar="¿Cancelar esta cita?" cargandoTexto="Cancelando…">
                      Cancelar
                    </BotonSubmit>
                  </form>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 7. Actividad reciente */}
      <section className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Últimos pedidos</h2>
          <Link href="/panel/pedidos" className="text-xs font-medium text-[#0b5d4b] hover:underline">
            Buscar y filtrar todos →
          </Link>
        </div>
        <div className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-surface-muted)] text-xs font-medium text-[var(--arm-muted)]">
              <tr>
                <th className="px-4 py-2.5">Pedido</th>
                <th className="px-4 py-2.5">Estado</th>
                <th className="px-4 py-2.5">Entrega</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5">Creado</th>
              </tr>
            </thead>
            <tbody>
              {recientes.map((p) => {
                const badge = ETIQUETA_PEDIDO[p.estado] ?? { texto: p.estado, clase: "bg-neutral-100 text-neutral-700" };
                return (
                  <tr key={p.codigo} className="border-b border-[var(--arm-border)] last:border-0 hover:bg-neutral-50/80">
                    <td className="px-4 py-3 font-mono font-medium">
                      <Link href={`/panel/pedidos/${p.codigo}`} className="text-[#0b5d4b] hover:underline">
                        {p.codigo}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${badge.clase}`}>{badge.texto}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">
                      {p.tipoEntrega === "delivery" ? `Delivery${p.zona ? ` · ${p.zona}` : " · por cotizar"}` : "Recojo en tienda"}
                    </td>
                    <td className="tabular-nums px-4 py-3 text-right font-medium">
                      {p.envioPorCotizar ? `${bs(p.subtotal_bs)} + envío` : bs(p.total_bs)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--arm-muted)]">{fechaCorta(p.creado)}</td>
                  </tr>
                );
              })}
              {recientes.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-[var(--arm-muted)]">
                    Aún no se registraron pedidos. Puede simular una compra en{" "}
                    <Link href={urlChatNova()} target="_blank" rel="noopener noreferrer" className="font-medium text-[#0b5d4b] underline">
                      Probar agente Nova
                    </Link>
                    .
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </MarcoPanel>
  );
}
