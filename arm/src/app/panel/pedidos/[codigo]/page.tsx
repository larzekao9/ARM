import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { extrasDetallePedido, resumenValidacionComprobante } from "@/controllers/consultas";
import {
  cotizacionDePedido,
  ETIQUETA_ENTREGA,
  leerHistorialPedido,
  listarDevoluciones,
  listarEnviosDePedido,
  siguienteEntrega,
  type EntregaEstado,
} from "@/models/pedidos";
import { detalleDePedido } from "@/models/gestion";
import {
  aprobar,
  aprobarDevolucionPanel,
  avanzarEntregaPanel,
  cancelarPedidoPanel,
  cotizarDeliveryPanel,
  pasarARecojoPanel,
  pedirDeliveryPanel,
  despacharEnvioPanel,
  entregarEnvioPanel,
  incidenciaEnvioPanel,
  rechazar,
  rechazarDevolucionPanel,
  recibirDevolucionPanel,
  reembolsarPedidoPanel,
} from "../../../../controllers/panel";
import { BotonSubmit } from "../../../../views/panel/controles";
import { AvisoBanner, MarcoPanel, bs, fechaCorta, sesionConPermiso } from "../../../../views/panel/ui";

export const metadata = { title: "Ficha de pedido · ARM" };

export default function Detalle(props: {
  params: Promise<{ codigo: string }>;
  searchParams: Promise<{ aviso?: string; ok?: string }>;
}) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando ficha del pedido…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ETIQUETA_PEDIDO: Record<string, string> = {
  creado: "Creado",
  confirmado: "Confirmado",
  completado: "Completado",
  cancelado: "Cancelado",
};

const ETIQUETA_PAGO: Record<string, string> = {
  pendiente: "Pendiente de pago",
  por_validar: "Comprobante por validar",
  pagado: "Pago confirmado",
  rechazado: "Comprobante rechazado",
  reembolsado: "Reembolsado",
};

const ETAPA_DELIVERY: Record<string, string> = {
  pendiente_datos: "Pedido pagado. Esperando que el cliente envíe su ubicación o dirección y su teléfono.",
  pendiente: "Datos del cliente completos: cotice el envío con la empresa de delivery.",
  cotizada: "Cotizado. Esperando que el cliente elija quién paga el envío.",
  por_pagar: "El cliente eligió que la tienda pague el envío: espera su comprobante.",
  por_validar: "Hay un comprobante del envío por validar (en «Pagos por validar»).",
  aceptada: "Todo listo: pida el delivery a la empresa.",
  pedida: "El delivery ya fue pedido a la empresa. Ya puede marcar el pedido «en camino».",
  cancelada: "Cancelado.",
};

const ENTREGAS_CANCELABLES = new Set(["por_cotizar", "cotizado", "por_preparar", "preparando"]);

async function Contenido({
  params,
  searchParams,
}: {
  params: Promise<{ codigo: string }>;
  searchParams: Promise<{ aviso?: string; ok?: string }>;
}) {
  const s = await sesionConPermiso("pedidos");
  const { codigo: raw } = await params;
  const { aviso, ok } = await searchParams;
  const codigo = decodeURIComponent(raw).toUpperCase();

  const d = await detalleDePedido(s.tenantId, codigo);
  if (!d) notFound();
  const { pedido: p, items, comprobantes, cliente } = d;

  const [historial, envios, devoluciones, cot] = await Promise.all([
    leerHistorialPedido(s.tenantId, codigo),
    listarEnviosDePedido(s.tenantId, codigo),
    listarDevoluciones(s.tenantId, codigo),
    cotizacionDePedido(s.tenantId, codigo),
  ]);

  const { reembolsos, devLineas } = await extrasDetallePedido(
    s.tenantId,
    codigo,
    devoluciones.map((x) => x.id),
  );

  const rutaActual = `/panel/pedidos/${p.codigo}`;
  const sigEntrega = p.pagoEstado === "pagado" && p.pedidoEstado !== "cancelado" ? siguienteEntrega(p.tipoEntrega as "recojo" | "delivery", p.entregaEstado) : null;
  const puedeCancelar = p.pedidoEstado !== "cancelado" && ENTREGAS_CANCELABLES.has(p.entregaEstado);
  const totalReembolsado = reembolsos.filter((r) => r.estado === "completado").reduce((acc, r) => acc + r.montoBs, 0);
  const disponibleReembolso = Math.max(0, Math.round((p.totalBs - totalReembolsado) * 100) / 100);
  const campo =
    "rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-sm text-[#111917] placeholder:text-neutral-400 focus:border-[#0b5d4b] focus:outline-none";

  return (
    <MarcoPanel
      activa="pedidos"
      sesion={s}
      titulo={`Pedido ${p.codigo}`}
      subtitulo={
        <span>
          Cliente: <strong className="text-[#111917]">{cliente?.nombre ?? "Sin nombre registrado"}</strong> ·{" "}
          <span className="font-mono">{p.resourceId ?? "—"}</span> · Creado {fechaCorta(p.creado)}
        </span>
      }
      acciones={
        <Link
          href="/panel/pedidos"
          className="rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-2 text-sm font-medium text-[#111917] hover:bg-[#eef1ef]"
        >
          ← Volver a pedidos
        </Link>
      }
    >
      {ok && <AvisoBanner tipo="ok" texto={ok} />}
      {aviso && <AvisoBanner tipo="aviso" texto={aviso} />}

      {/* Tablero de los 3 carriles independientes (F2 §10) */}
      <section aria-label="Estado en tres carriles" className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[var(--arm-border)] bg-white p-4">
          <p className="text-xs font-medium text-[var(--arm-muted)]">1 · Carril del pedido</p>
          <p
            className={`mt-1 text-lg font-semibold ${
              p.pedidoEstado === "cancelado" ? "text-red-700" : p.pedidoEstado === "completado" ? "text-emerald-800" : "text-[#111917]"
            }`}
          >
            {ETIQUETA_PEDIDO[p.pedidoEstado] ?? p.pedidoEstado}
          </p>
          <p className="mt-1 text-xs text-[var(--arm-muted)]">
            {p.tipoEntrega === "delivery" ? `Delivery${p.zona ? ` · ${p.zona}` : " externo"}` : "Recojo en tienda"}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--arm-border)] bg-white p-4">
          <p className="text-xs font-medium text-[var(--arm-muted)]">2 · Carril de pago</p>
          <p
            className={`mt-1 text-lg font-semibold ${
              p.pagoEstado === "pagado"
                ? "text-emerald-800"
                : p.pagoEstado === "por_validar"
                ? "text-sky-800"
                : p.pagoEstado === "rechazado"
                ? "text-red-700"
                : "text-amber-800"
            }`}
          >
            {ETIQUETA_PAGO[p.pagoEstado] ?? p.pagoEstado}
          </p>
          <p className="mt-1 text-xs text-[var(--arm-muted)]">
            {p.pagadoEn ? `Confirmado ${fechaCorta(p.pagadoEn)}` : "Solo una persona aprueba el pago"}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--arm-border)] bg-white p-4">
          <p className="text-xs font-medium text-[var(--arm-muted)]">3 · Carril de entrega</p>
          <p className="mt-1 text-lg font-semibold text-[#111917]">
            {ETIQUETA_ENTREGA[p.entregaEstado as EntregaEstado] ??
              (p.entregaEstado === "por_cotizar" ? "Envío por cotizar" : p.entregaEstado === "cotizado" ? "Envío cotizado" : p.entregaEstado)}
          </p>
          <p className="mt-1 truncate text-xs text-[var(--arm-muted)]" title={p.direccion ?? undefined}>
            {p.tipoEntrega === "delivery" ? p.direccion ?? "Aún sin dirección (se pide después del pago)" : "Retiro en mostrador"}
          </p>
        </div>
      </section>

      {/* Acciones contextuales inmediatas según el estado del pedido */}
      {cot && p.pedidoEstado !== "cancelado" && (
        <section className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/70 p-4 text-sm">
          <h2 className="font-semibold text-amber-950">Delivery (empresa externa)</h2>
          <p className="text-xs text-amber-900/80">{ETAPA_DELIVERY[cot.estado] ?? cot.estado}</p>
          {(cot.direccion || cot.ubicacion || cot.telefono || cot.nota) && (
            <div className="space-y-0.5 text-xs text-amber-950">
              {cot.direccion && <p><strong>Dirección:</strong> {cot.direccion}</p>}
              {cot.ubicacion && (
                <p>
                  <strong>Ubicación:</strong>{" "}
                  {/^https?:\/\//.test(cot.ubicacion) ? <a href={cot.ubicacion} target="_blank" rel="noreferrer" className="underline">Abrir en el mapa</a> : cot.ubicacion}
                </p>
              )}
              {cot.telefono && <p><strong>Teléfono:</strong> <span className="tabular-nums">{cot.telefono}</span></p>}
              {cot.nota && <p><strong>Nota:</strong> {cot.nota}</p>}
            </div>
          )}
          {cot.costoClienteBs != null && (
            <p className="text-xs text-amber-950">
              <strong>Cotización:</strong> {cot.transportista ?? "empresa"} · <span className="tabular-nums">{bs(cot.costoClienteBs)}</span>
              {cot.modalidadPago ? ` · ${cot.modalidadPago === "directo" ? "el cliente paga a la empresa" : "paga la tienda (se cobró al cliente)"}` : ""}
            </p>
          )}
          {cot.estado === "pendiente" && (
            <form action={cotizarDeliveryPanel.bind(null, p.codigo)} className="flex flex-wrap items-end gap-2.5 pt-1">
              <input type="hidden" name="volver" value={rutaActual} />
              <label className="flex flex-col gap-1 text-xs text-amber-950">
                Empresa de delivery
                <input name="transportista" required placeholder="Ej. Moto Express" className={`${campo} w-48`} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-amber-950">
                Precio del envío (Bs)
                <input name="costo_cliente" required type="number" step="0.01" min="0" placeholder="35" className={`${campo} tabular-nums w-40`} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-amber-950">
                Costo real (opcional)
                <input name="costo_real" type="number" step="0.01" min="0" placeholder="28" className={`${campo} tabular-nums w-36`} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-amber-950">
                Tiempo estimado (opcional)
                <input name="tiempo_estimado" maxLength={60} placeholder="Sale en unos 15 minutos" className={`${campo} w-52`} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-amber-950">
                Nota para el cliente (opcional)
                <input name="nota_tienda" maxLength={300} placeholder="Ej. Se coordina en puerta" className={`${campo} w-60`} />
              </label>
              <BotonSubmit variante="aviso" cargandoTexto="Guardando…">
                Registrar cotización
              </BotonSubmit>
            </form>
          )}
          {cot.estado === "aceptada" && (
            <form action={pedirDeliveryPanel.bind(null, p.codigo)} className="pt-1">
              <input type="hidden" name="volver" value={rutaActual} />
              <BotonSubmit variante="aviso" cargandoTexto="Guardando…">
                Ya pedí el delivery
              </BotonSubmit>
            </form>
          )}
          {p.tipoEntrega === "delivery" &&
            p.pagoEstado === "pagado" &&
            cot.estado !== "pedida" &&
            cot.estado !== "rechazada" &&
            p.entregaEstado !== "en_camino" &&
            p.entregaEstado !== "entregado" && (
              <form action={pasarARecojoPanel.bind(null, p.codigo)} className="pt-1">
                <input type="hidden" name="volver" value={rutaActual} />
                <BotonSubmit variante="secundario" cargandoTexto="Cambiando…">
                  Pasar a recojo
                </BotonSubmit>
              </form>
            )}
        </section>
      )}

      {/* Líneas del pedido y montos congelados */}
      <section className="overflow-x-auto rounded-xl border border-[var(--arm-border)] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-surface-muted)] text-xs font-medium text-[var(--arm-muted)]">
            <tr>
              <th className="px-4 py-3">Producto</th>
              <th className="px-4 py-3 text-right">Cantidad × Precio</th>
              <th className="px-4 py-3 text-right">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.productoId} className="border-b border-[var(--arm-border)]">
                <td className="px-4 py-3">
                  <span className="font-medium">{i.nombre}</span>{" "}
                  <span className="font-mono text-xs text-[var(--arm-muted)]">({i.productoId})</span>
                </td>
                <td className="tabular-nums px-4 py-3 text-right text-[var(--arm-muted)]">
                  {i.cantidad} × {bs(i.precioUnitarioBs)}
                </td>
                <td className="tabular-nums px-4 py-3 text-right font-medium">{bs(i.subtotalBs)}</td>
              </tr>
            ))}
            <tr className="border-b border-[var(--arm-border)] text-xs text-[var(--arm-muted)]">
              <td className="px-4 py-2.5" colSpan={2}>
                Envío {p.tipoEntrega === "delivery" ? `(${p.zona ?? "externo"})` : "(recojo en tienda)"}
              </td>
              <td className="tabular-nums px-4 py-2.5 text-right">
                {p.entregaEstado === "por_cotizar" ? "Por cotizar" : bs(p.envioBs)}
              </td>
            </tr>
            <tr className="bg-neutral-50/70 font-semibold">
              <td className="px-4 py-3" colSpan={2}>
                Total del pedido
              </td>
              <td className="tabular-nums px-4 py-3 text-right text-base">
                {p.entregaEstado === "por_cotizar" ? `${bs(p.subtotalBs)} + envío` : bs(p.totalBs)}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* Comprobantes de pago */}
      <section className="space-y-3 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
        <h2 className="font-semibold">Comprobantes de pago ({comprobantes.length})</h2>
        {comprobantes.length === 0 && <p className="text-xs text-[var(--arm-muted)]">El cliente todavía no envió ningún comprobante.</p>}
        <div className="space-y-3">
          {comprobantes.map((c) => {
            const rev = resumenValidacionComprobante(c);
            return (
              <div key={c.id} className="flex flex-col gap-3 rounded-lg border border-[var(--arm-border)] p-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                  <a
                    href={`/api/panel/comprobantes/${c.id}/imagen`}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 rounded border border-[var(--arm-border)] bg-neutral-50 px-2.5 py-1.5 text-xs font-medium text-[#0b5d4b] hover:underline"
                  >
                    Ver imagen #{c.id}
                  </a>
                  <div className="space-y-1.5 text-xs">
                    <p className="font-medium text-[#111917]">
                      Estado: <strong>{c.estado}</strong> · Monto leído: <span className="tabular-nums">{bs(c.montoBs)}</span> · Esperado:{" "}
                      <span className="tabular-nums">{bs(p.totalBs)}</span> · Op.{" "}
                      <span className="font-mono">{c.nroOperacion ?? "—"}</span> · Destinatario: {c.destinatario ?? "—"} · Fecha:{" "}
                      {c.fechaOperacion ?? "—"}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {rev.chequeos.map((ch) => (
                        <span
                          key={ch.clave}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            ch.ok ? "bg-emerald-50 text-emerald-800" : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          {ch.ok ? "✓" : "✗"} {ch.etiqueta}
                        </span>
                      ))}
                    </div>
                    {c.motivoRechazo && <p className="text-red-700">Motivo de rechazo: {c.motivoRechazo}</p>}
                  </div>
                </div>
                {c.estado === "por_validar" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <form action={aprobar.bind(null, c.id)}>
                      <input type="hidden" name="volver" value={rutaActual} />
                      <BotonSubmit variante="exito" chico cargandoTexto="Aprobando…" confirmar={rev.confirmarAprobacion}>
                        Aprobar
                      </BotonSubmit>
                    </form>
                    <form action={rechazar.bind(null, c.id)} className="flex items-center gap-1.5">
                      <input type="hidden" name="volver" value={rutaActual} />
                      <input name="motivo" required placeholder="Motivo si rechaza" className={`${campo} w-44 text-xs`} />
                      <BotonSubmit variante="peligro" chico cargandoTexto="Rechazando…">
                        Rechazar
                      </BotonSubmit>
                    </form>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Logística y envíos con guía (F3) */}
      {(p.pagoEstado === "pagado" || envios.length > 0) && (
        <section className="space-y-4 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold">Despacho y envíos ({envios.length})</h2>
              <p className="text-xs text-[var(--arm-muted)]">
                Puede avanzar la etapa general o registrar un despacho con transportista y número de guía.
              </p>
            </div>
            {sigEntrega && (
              <form action={avanzarEntregaPanel.bind(null, p.codigo, p.entregaEstado)}>
                <input type="hidden" name="volver" value={rutaActual} />
                <BotonSubmit variante="info" chico cargandoTexto="Actualizando…">
                  Avanzar a «{ETIQUETA_ENTREGA[sigEntrega]}»
                </BotonSubmit>
              </form>
            )}
          </div>

          {p.entregaEstado !== "entregado" && p.tipoEntrega === "delivery" && (
            <form action={despacharEnvioPanel.bind(null, p.codigo)} className="flex flex-wrap items-end gap-2.5 rounded-lg bg-[var(--arm-surface-muted)] p-3">
              <input type="hidden" name="volver" value={rutaActual} />
              <label className="flex flex-col gap-1 text-xs text-[var(--arm-muted)]">
                Transportista
                <input name="transportista" required placeholder="Ej. Moto Express / PedidosYa" className={`${campo} w-52`} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-[var(--arm-muted)]">
                Número de guía (opcional)
                <input name="nro_guia" placeholder="Ej. GUIA-4021" className={`${campo} font-mono w-44`} />
              </label>
              <BotonSubmit variante="primario" chico cargandoTexto="Despachando…">
                Despachar con guía
              </BotonSubmit>
            </form>
          )}

          {envios.length > 0 && (
            <div className="space-y-2">
              {envios.map((env) => (
                <div key={env.id} className="space-y-2 rounded-lg border border-[var(--arm-border)] p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium text-[#111917]">
                      Envío #{env.id} · <strong>{env.transportista}</strong>
                      {env.nroGuia ? <span className="font-mono"> · Guía {env.nroGuia}</span> : ""} · Despachado {fechaCorta(env.despachadoEn)}
                    </p>
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        env.estado === "entregado"
                          ? "bg-emerald-100 text-emerald-800"
                          : env.estado === "incidencia"
                          ? "bg-red-100 text-red-800"
                          : "bg-sky-100 text-sky-900"
                      }`}
                    >
                      {env.estado}
                    </span>
                  </div>
                  {env.incidencia && <p className="text-red-700">Incidencia reportada: {env.incidencia}</p>}
                  {env.estado !== "entregado" && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <form action={entregarEnvioPanel.bind(null, env.id, p.codigo)}>
                        <BotonSubmit variante="exito" chico cargandoTexto="Marcando…">
                          Confirmar entrega
                        </BotonSubmit>
                      </form>
                      <form action={incidenciaEnvioPanel.bind(null, env.id, p.codigo)} className="flex flex-1 items-center gap-1.5">
                        <input name="incidencia" required placeholder="Reportar incidencia (ej. dirección cerrada)" className={`${campo} min-w-48 flex-1 text-xs`} />
                        <BotonSubmit variante="secundario" chico cargandoTexto="Guardando…">
                          Anotar incidencia
                        </BotonSubmit>
                      </form>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Postventa: Devoluciones y Reembolsos */}
      {(devoluciones.length > 0 || reembolsos.length > 0 || p.pagoEstado === "pagado" || p.pagoEstado === "reembolsado") && (
        <section id="postventa" className="scroll-mt-6 space-y-4 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm">
          <h2 className="font-semibold">Postventa: devoluciones y reembolsos</h2>

          {devoluciones.length === 0 ? (
            <p className="text-xs text-[var(--arm-muted)]">No hay solicitudes de devolución registradas sobre este pedido.</p>
          ) : (
            <div className="space-y-2.5">
              {devoluciones.map((dev) => {
                const ls = devLineas.filter((l) => l.devolucionId === dev.id);
                const montoEst = ls.reduce((acc, l) => acc + l.montoBs, 0);
                return (
                  <div key={dev.id} className="space-y-2 rounded-lg border border-[var(--arm-border)] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-[#111917]">
                        Devolución #{dev.id} · Monto ítems: <span className="tabular-nums">{bs(montoEst)}</span> · Motivo: «{dev.motivo}»
                      </p>
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-medium">{dev.estado}</span>
                    </div>
                    {dev.motivoRechazo && <p className="text-red-700">Motivo de rechazo: {dev.motivoRechazo}</p>}
                    {dev.estado === "solicitada" && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <form action={aprobarDevolucionPanel.bind(null, dev.id)}>
                          <input type="hidden" name="volver" value={rutaActual} />
                          <BotonSubmit variante="exito" chico>
                            Aprobar
                          </BotonSubmit>
                        </form>
                        <form action={rechazarDevolucionPanel.bind(null, dev.id)} className="flex items-center gap-1.5">
                          <input type="hidden" name="volver" value={rutaActual} />
                          <input name="motivo" required placeholder="Motivo de rechazo" className={`${campo} w-44 text-xs`} />
                          <BotonSubmit variante="peligro" chico>
                            Rechazar
                          </BotonSubmit>
                        </form>
                      </div>
                    )}
                    {dev.estado === "aprobada" && (
                      <form action={recibirDevolucionPanel.bind(null, dev.id)} className="flex flex-wrap items-center gap-3 pt-1">
                        <input type="hidden" name="volver" value={rutaActual} />
                        <label className="inline-flex items-center gap-1.5">
                          <input type="checkbox" name="reintegrar_stock" value="si" defaultChecked className="h-4 w-4 accent-[#0b5d4b]" />
                          Reintegrar stock al inventario
                        </label>
                        <BotonSubmit variante="primario" chico>
                          Confirmar recepción física
                        </BotonSubmit>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {reembolsos.length > 0 && (
            <div className="space-y-1 text-xs">
              <p className="font-medium text-[var(--arm-muted)]">Reembolsos registrados:</p>
              {reembolsos.map((r) => (
                <p key={r.id} className="tabular-nums">
                  Reembolso #{r.id}: <strong>{bs(r.montoBs)}</strong> vía {r.metodo}
                  {r.referencia ? ` (ref. ${r.referencia})` : ""} · por {r.registradoPor} · {fechaCorta(r.creado)}
                </p>
              ))}
            </div>
          )}

          {disponibleReembolso > 0 && (p.pagoEstado === "pagado" || p.pagoEstado === "reembolsado") && (
            <details className="rounded-lg bg-[var(--arm-surface-muted)] p-3 text-xs">
              <summary className="cursor-pointer font-medium text-[#111917]">
                Registrar reembolso manual (disponible hasta {bs(disponibleReembolso)})
              </summary>
              <form action={reembolsarPedidoPanel.bind(null, p.codigo)} className="mt-3 flex flex-wrap items-end gap-2.5">
                <input type="hidden" name="volver" value={rutaActual} />
                <label className="flex flex-col gap-1">
                  Monto (Bs)
                  <input
                    name="monto"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={disponibleReembolso}
                    required
                    placeholder={String(disponibleReembolso)}
                    className={`${campo} tabular-nums w-32`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Método
                  <input name="metodo" defaultValue="transferencia" className={`${campo} w-36`} />
                </label>
                <label className="flex flex-col gap-1">
                  Referencia bancaria
                  <input name="referencia" placeholder="Nro. comprobante" className={`${campo} w-40`} />
                </label>
                <BotonSubmit variante="secundario" chico cargandoTexto="Registrando…">
                  Guardar reembolso
                </BotonSubmit>
              </form>
            </details>
          )}
        </section>
      )}

      {/* Historial auditado de los 3 carriles + opción de cancelación antes del despacho */}
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="space-y-3 rounded-xl border border-[var(--arm-border)] bg-white p-4 text-sm lg:col-span-2">
          <h2 className="font-semibold">Historial del pedido ({historial.length})</h2>
          {historial.length === 0 ? (
            <p className="text-xs text-[var(--arm-muted)]">Sin movimientos en el historial.</p>
          ) : (
            <ol className="space-y-2 border-l-2 border-[var(--arm-border)] pl-3.5 text-xs">
              {historial.map((h) => (
                <li key={h.id} className="space-y-0.5">
                  <p className="font-medium text-[#111917]">
                    <span className="uppercase text-[var(--arm-muted)]">[{h.carril}]</span>{" "}
                    {h.estadoAnterior ? `${h.estadoAnterior} → ` : ""}
                    <strong>{h.estadoNuevo}</strong>
                    {h.nota ? ` · ${h.nota}` : ""}
                  </p>
                  <p className="text-[11px] text-[var(--arm-muted)]">
                    {fechaCorta(h.creado)} · por {h.usuario}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>

        {puedeCancelar && (
          <section className="h-fit space-y-2 rounded-xl border border-red-200 bg-white p-4 text-sm">
            <h2 className="font-semibold text-red-900">Zona de cancelación</h2>
            <p className="text-xs text-[var(--arm-muted)]">
              Cancela el pedido antes de despacharlo y devuelve las unidades reservadas al stock disponible.
            </p>
            <form action={cancelarPedidoPanel.bind(null, p.codigo)} className="space-y-2 pt-1">
              <input name="motivo" required placeholder="Motivo de cancelación" className={`${campo} w-full text-xs`} />
              <BotonSubmit
                variante="peligro"
                chico
                confirmar={`¿Confirma cancelar el pedido ${p.codigo}? El stock reservado volverá al inventario.`}
                cargandoTexto="Cancelando…"
                className="w-full"
              >
                Cancelar pedido {p.codigo}
              </BotonSubmit>
            </form>
          </section>
        )}
      </div>
    </MarcoPanel>
  );
}
