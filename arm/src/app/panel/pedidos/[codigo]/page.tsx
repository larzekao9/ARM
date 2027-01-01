import { localEnPantalla } from "@/controllers/local";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { extrasDetallePedido, resumenValidacionComprobante } from "@/controllers/consultas";
import { puede } from "@/controllers/permisos";
import { fotosDeProductos } from "@/models/catalogo";
import { detalleDePedido } from "@/models/gestion";
import {
  cotizacionDePedido,
  leerHistorialPedido,
  listarDevoluciones,
  listarEnviosDePedido,
  siguientePaso,
  ultimosCostosEnvio,
} from "@/models/pedidos";
import {
  FormAprobarDevolucion,
  FormAprobarPago,
  FormCancelarPedido,
  FormComprobantePedidoYaPagado,
  FormEntregarEnvio,
  FormIncidenciaEnvio,
  FormRechazarDevolucion,
  FormRechazarPago,
  FormRecibirDevolucion,
  FormReembolso,
} from "@/views/panel/formularios/acciones-pedido";
import { BloqueSiguientePaso } from "@/views/panel/pedido/bloque-siguiente-paso";
import { DetallesPostventa } from "@/views/panel/pedido/secciones-detalle";
import { VisorComprobante } from "@/views/panel/pedido/visor-comprobante";
import {
  ETIQUETA_DEVOLUCION,
  ETIQUETA_ENTREGA_PANEL,
  ETIQUETA_ENVIO,
  ETIQUETA_PAGO,
  ETIQUETA_PEDIDO,
  contacto,
  etiqueta,
  etiquetaHistorial,
  quien,
} from "@/views/panel/textos";
import { MarcoPanel, bs, fechaCorta, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Ficha de pedido · ARM" };

export default function Detalle(props: { params: Promise<{ codigo: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando pedido…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const ENTREGAS_CANCELABLES = new Set(["por_cotizar", "cotizado", "por_preparar", "preparando"]);

async function Contenido({ params }: { params: Promise<{ codigo: string }> }) {
  const s = await sesionConPermiso("pedidos");
  const { codigo: raw } = await params;
  const codigo = decodeURIComponent(raw).toUpperCase();

  const d = await detalleDePedido(s.tenantId, codigo);
  if (!d) notFound();
  const { pedido: p, items, comprobantes, cliente } = d;

  const [historial, envios, devoluciones, cot, costosRecientes, fotos] = await Promise.all([
    leerHistorialPedido(s.tenantId, codigo),
    listarEnviosDePedido(s.tenantId, codigo),
    listarDevoluciones(s.tenantId, codigo),
    cotizacionDePedido(s.tenantId, codigo),
    ultimosCostosEnvio(s.tenantId, 20),
    fotosDeProductos(s.tenantId, items.map((i) => i.productoId)),
  ]);

  const { reembolsos, devLineas } = await extrasDetallePedido(
    s.tenantId,
    codigo,
    devoluciones.map((x) => x.id),
  );

  const rutaActual = `/panel/pedidos/${p.codigo}`;
  const urlFoto = (ref: string) => `/api/publico/fotos/${s.tenantId}/${ref.split("/").pop()}`;
  const puedePagos = puede(s.rol, "pagos");

  const compsPend = comprobantes.filter((c) => c.estado === "por_validar");
  const comp0 = compsPend[0] ?? null;
  const devActiva = devoluciones.find((x) => x.estado === "solicitada" || x.estado === "aprobada") ?? null;
  const enviosAbiertos = envios.filter((e) => e.estado !== "entregado");

  const paso = siguientePaso({
    pedidoEstado: p.pedidoEstado,
    pagoEstado: p.pagoEstado,
    entregaEstado: p.entregaEstado,
    tipoEntrega: p.tipoEntrega,
    cotizacion: cot?.estado ?? null,
    comprobantesPorValidar: compsPend.length,
    devolucion: devActiva && (devActiva.estado === "solicitada" || devActiva.estado === "aprobada") ? devActiva.estado : null,
    enviosAbiertos: enviosAbiertos.length,
  });

  const puedeCancelar = p.pedidoEstado !== "cancelado" && ENTREGAS_CANCELABLES.has(p.entregaEstado);
  const totalReembolsado = reembolsos.filter((r) => r.estado === "completado").reduce((acc, r) => acc + r.montoBs, 0);
  const disponibleReembolso = Math.max(0, Math.round((p.totalBs - totalReembolsado) * 100) / 100);

  const compParaPaso = comp0
    ? (() => {
        const rev = resumenValidacionComprobante(comp0, localEnPantalla().moneda);
        const v = (comp0.validaciones ?? {}) as { operacion_nueva?: boolean };
        return {
          id: comp0.id,
          concepto: comp0.concepto,
          montoBs: comp0.montoBs,
          esperadoBs: comp0.concepto === "envio" ? (cot?.costoClienteBs ?? p.totalBs) : p.totalBs,
          fechaOperacion: comp0.fechaOperacion,
          nroOperacion: comp0.nroOperacion,
          destinatario: comp0.destinatario,
          alerta: rev.confirmarAprobacion,
          operacionRepetida: v.operacion_nueva === false,
        };
      })()
    : null;

  const devParaPaso =
    devActiva && (devActiva.estado === "solicitada" || devActiva.estado === "aprobada")
      ? (() => {
          const ls = devLineas.filter((l) => l.devolucionId === devActiva.id);
          return {
            id: devActiva.id,
            estado: devActiva.estado as "solicitada" | "aprobada",
            motivo: devActiva.motivo,
            montoBs: ls.reduce((acc, l) => acc + l.montoBs, 0),
            items: ls.map((l) => {
              const nom = items.find((i) => i.productoId === l.productoId)?.nombre ?? l.productoId;
              return `${l.cantidad} × ${nom}`;
            }),
          };
        })()
      : null;

  return (
    <MarcoPanel
      activa="pedidos"
      sesion={s}
      titulo={`Pedido ${p.codigo}`}
      subtitulo={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <strong className="text-[var(--arm-ink)]">{cliente?.nombre ?? "Cliente sin nombre"}</strong>
          <span>· {contacto(p.resourceId)}</span>
          <span>· {fechaCorta(p.creado)}</span>
        </div>
      }
      acciones={
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-2xl font-bold tabular-nums text-[var(--arm-ink)]">
            {p.entregaEstado === "por_cotizar" ? `${bs(p.subtotalBs)} + envío` : bs(p.totalBs)}
          </p>
          {p.resourceId?.startsWith("wa:") && (
            <Link
              href={`/panel/conversaciones?q=${encodeURIComponent(p.resourceId)}`}
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            >
              Abrir chat
            </Link>
          )}
          <Link
            href="/panel/pedidos"
            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
          >
            ← Pedidos
          </Link>
        </div>
      }
    >
      {/* 1. Bloque Siguiente paso (arriba, visible en 390 px sin deslizar) */}
      <section
        aria-label="Siguiente paso"
        className={`space-y-3 rounded-2xl border p-4 ${
          paso.toca === "tienda"
            ? "border-[var(--arm-pend)] bg-white"
            : "border-[var(--arm-border)] bg-white"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--arm-ink)]">Siguiente paso: {paso.titulo}</h2>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              paso.toca === "tienda"
                ? "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]"
                : paso.toca === "nadie"
                  ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                  : "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]"
            }`}
          >
            {paso.toca === "tienda" ? "Le toca a usted" : paso.toca === "cliente" ? "Esperando al cliente" : "Finalizado"}
          </span>
        </div>

        <BloqueSiguientePaso
          codigo={p.codigo}
          paso={paso}
          pagoEstado={p.pagoEstado}
          entregaEstado={p.entregaEstado}
          subtotalBs={p.subtotalBs}
          pendienteDevolverBs={disponibleReembolso}
          costosRecientes={costosRecientes}
          comprobante={compParaPaso}
          cotizacion={
            cot
              ? {
                  estado: cot.estado,
                  direccion: cot.direccion,
                  ubicacion: cot.ubicacion,
                  telefono: cot.telefono,
                  nota: cot.nota,
                  transportista: cot.transportista,
                  costoClienteBs: cot.costoClienteBs,
                  modalidadPago: cot.modalidadPago,
                }
              : null
          }
          devolucion={devParaPaso}
          envioAbierto={
            enviosAbiertos[0]
              ? { id: enviosAbiertos[0].id, transportista: enviosAbiertos[0].transportista, nroGuia: enviosAbiertos[0].nroGuia }
              : null
          }
          puedePagos={puedePagos}
          volver={rutaActual}
        />
      </section>

      {/* 2. Línea de avance: Pedido → Pago → Entrega */}
      <section aria-label="Avance del pedido" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[var(--arm-border)] bg-white p-4">
          <p className="text-xs font-medium text-[var(--arm-muted)]">Pedido</p>
          <p
            className={`mt-1 text-lg font-semibold ${
              p.pedidoEstado === "cancelado"
                ? "text-[var(--arm-danger)]"
                : p.pedidoEstado === "completado"
                  ? "text-[var(--arm-brand)]"
                  : "text-[var(--arm-ink)]"
            }`}
          >
            {etiqueta(ETIQUETA_PEDIDO, p.pedidoEstado)}
          </p>
          <p className="mt-1 text-sm text-[var(--arm-muted)]">
            {p.tipoEntrega === "delivery" ? "Delivery" : "Recojo en tienda"}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--arm-border)] bg-white p-4">
          <p className="text-xs font-medium text-[var(--arm-muted)]">Pago</p>
          <p
            className={`mt-1 text-lg font-semibold ${
              p.pagoEstado === "pagado"
                ? "text-[var(--arm-brand)]"
                : p.pagoEstado === "rechazado"
                  ? "text-[var(--arm-danger)]"
                  : "text-[var(--arm-pend-soft-ink)]"
            }`}
          >
            {etiqueta(ETIQUETA_PAGO, p.pagoEstado)}
          </p>
          <p className="mt-1 text-sm text-[var(--arm-muted)]">
            {p.pagadoEn ? `Confirmado ${fechaCorta(p.pagadoEn)}` : "Sin confirmar aún"}
          </p>
          {totalReembolsado > 0 && totalReembolsado < p.totalBs && (
            <p className="mt-1 text-sm font-medium text-[var(--arm-pend-soft-ink)] tabular-nums">
              Reembolsado {bs(totalReembolsado)} de {bs(p.totalBs)}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-[var(--arm-border)] bg-white p-4">
          <p className="text-xs font-medium text-[var(--arm-muted)]">Entrega</p>
          <p className="mt-1 text-lg font-semibold text-[var(--arm-ink)]">
            {etiqueta(ETIQUETA_ENTREGA_PANEL, p.entregaEstado)}
          </p>
          <p className="mt-1 text-sm text-[var(--arm-muted)] [overflow-wrap:anywhere]">
            {p.tipoEntrega === "delivery" ? p.direccion ?? "Sin dirección aún" : "Retiro en mostrador"}
          </p>
        </div>
      </section>

      {/* 3. Productos y total */}
      <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-4">
        <h2 className="mb-3 text-base font-semibold text-[var(--arm-ink)]">Productos ({items.length})</h2>
        <ul className="divide-y divide-[var(--arm-border)]">
          {items.map((i) => {
            const foto = fotos.get(i.productoId)?.[0];
            return (
              <li key={i.productoId} className="flex items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  {foto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={urlFoto(foto.imagenRef)}
                      alt={i.nombre}
                      className="size-12 shrink-0 rounded-lg border border-[var(--arm-border)] object-cover"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]"
                    >
                      {i.nombre.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--arm-ink)]">{i.nombre}</p>
                    <p className="text-sm text-[var(--arm-muted)] tabular-nums">
                      {i.cantidad} × {bs(i.precioUnitarioBs)}
                    </p>
                  </div>
                </div>
                <p className="shrink-0 text-base font-semibold tabular-nums text-[var(--arm-ink)]">{bs(i.subtotalBs)}</p>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 space-y-1.5 border-t border-[var(--arm-border)] pt-3 text-sm">
          <div className="flex justify-between text-[var(--arm-muted)]">
            <span>Envío ({p.tipoEntrega === "delivery" ? etiqueta(ETIQUETA_ENTREGA_PANEL, p.entregaEstado) : "Recojo en tienda"})</span>
            <span className="tabular-nums">{p.entregaEstado === "por_cotizar" ? "Por cotizar" : bs(p.envioBs)}</span>
          </div>
          <div className="flex justify-between text-lg font-bold text-[var(--arm-ink)]">
            <span>Total</span>
            <span className="tabular-nums">
              {p.entregaEstado === "por_cotizar" ? `${bs(p.subtotalBs)} + envío` : bs(p.totalBs)}
            </span>
          </div>
        </div>
      </section>

      {/* 4. Secciones plegadas */}
      <div className="space-y-3">
        {/* Comprobantes */}
        <details className="rounded-2xl border border-[var(--arm-border)] bg-white">
          <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
            <span>Comprobantes de pago ({comprobantes.length})</span>
          </summary>
          <div className="space-y-3 border-t border-[var(--arm-border)] p-4 text-sm">
            {comprobantes.length === 0 ? (
              <p className="text-[var(--arm-muted)]">El cliente todavía no envió ningún comprobante.</p>
            ) : (
              comprobantes.map((c) => {
                const rev = resumenValidacionComprobante(c, localEnPantalla().moneda);
                return (
                  <div key={c.id} className="space-y-3 rounded-xl border border-[var(--arm-border)] p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p className="font-semibold text-[var(--arm-ink)]">
                          Comprobante #{c.id} · {etiqueta(ETIQUETA_PAGO, c.estado)}
                        </p>
                        <p className="text-sm text-[var(--arm-muted)]">
                          Leído: <strong className="tabular-nums text-[var(--arm-ink)]">{bs(c.montoBs)}</strong> · Op.{" "}
                          <span className="font-mono">{c.nroOperacion ?? "—"}</span> · Fecha {c.fechaOperacion ?? "—"}
                        </p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {rev.chequeos.map((ch) => (
                            <span
                              key={ch.clave}
                              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                                ch.ok
                                  ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                                  : "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]"
                              }`}
                            >
                              {ch.ok ? "✓" : "!"} {ch.etiqueta}
                            </span>
                          ))}
                        </div>
                        {c.motivoRechazo && (
                          <p className="text-sm text-[var(--arm-danger)]">Motivo de rechazo: {c.motivoRechazo}</p>
                        )}
                      </div>
                      <VisorComprobante comprobanteId={c.id} miniatura />
                    </div>
                    {c.estado === "por_validar" && puedePagos && (
                      <div className="space-y-2 border-t border-[var(--arm-border)] pt-3">
                        {c.concepto === "pedido" && (p.pagoEstado === "pagado" || p.pagoEstado === "reembolsado") ? (
                          <>
                            <p className="rounded-xl bg-[var(--arm-pend-soft)] px-3 py-2 text-sm font-semibold text-[var(--arm-pend-soft-ink)]">
                              Este pedido ya estaba pagado
                            </p>
                            <FormComprobantePedidoYaPagado
                              comprobanteId={c.id}
                              pedidoCodigo={p.codigo}
                              montoTexto={bs(c.montoBs ?? p.totalBs)}
                              volver={rutaActual}
                            />
                          </>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <FormAprobarPago
                              comprobanteId={c.id}
                              pedidoCodigo={p.codigo}
                              montoTexto={bs(c.concepto === "envio" ? (cot?.costoClienteBs ?? p.totalBs) : p.totalBs)}
                              esEnvio={c.concepto === "envio"}
                              alerta={rev.confirmarAprobacion}
                              volver={rutaActual}
                            />
                            <FormRechazarPago comprobanteId={c.id} pedidoCodigo={p.codigo} volver={rutaActual} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </details>

        {/* Envíos */}
        <details className="rounded-2xl border border-[var(--arm-border)] bg-white">
          <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
            <span>Envíos ({envios.length})</span>
          </summary>
          <div className="space-y-3 border-t border-[var(--arm-border)] p-4 text-sm">
            {envios.length === 0 ? (
              <p className="text-[var(--arm-muted)]">No hay envíos registrados todavía.</p>
            ) : (
              envios.map((env) => (
                <div key={env.id} className="space-y-2.5 rounded-xl border border-[var(--arm-border)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-[var(--arm-ink)]">
                      Envío #{env.id} · {env.transportista}
                      {env.nroGuia ? ` · Guía ${env.nroGuia}` : ""}
                    </p>
                    <span className="rounded-full bg-[var(--arm-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--arm-ink)]">
                      {etiqueta(ETIQUETA_ENVIO, env.estado)}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--arm-muted)]">Despachado {fechaCorta(env.despachadoEn)}</p>
                  {env.incidencia && <p className="text-sm text-[var(--arm-danger)]">Incidencia: {env.incidencia}</p>}
                  {env.estado !== "entregado" && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <FormEntregarEnvio envioId={env.id} codigo={p.codigo} transportista={env.transportista} />
                      <FormIncidenciaEnvio envioId={env.id} codigo={p.codigo} />
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </details>

        {/* Devoluciones y reembolsos (#postventa) */}
        <DetallesPostventa titulo={`Devoluciones y reembolsos (${devoluciones.length + reembolsos.length})`}>
          {devoluciones.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">No hay solicitudes de devolución en este pedido.</p>
          ) : (
            <div className="space-y-3">
              {devoluciones.map((dev) => {
                const ls = devLineas.filter((l) => l.devolucionId === dev.id);
                const montoEst = ls.reduce((acc, l) => acc + l.montoBs, 0);
                return (
                  <div key={dev.id} className="space-y-2.5 rounded-xl border border-[var(--arm-border)] p-3.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-[var(--arm-ink)]">
                        Devolución #{dev.id} · {bs(montoEst)}
                      </p>
                      <span className="rounded-full bg-[var(--arm-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--arm-ink)]">
                        {etiqueta(ETIQUETA_DEVOLUCION, dev.estado)}
                      </span>
                    </div>
                    <p className="text-[var(--arm-muted)]">Motivo: «{dev.motivo}»</p>
                    {dev.motivoRechazo && (
                      <p className="text-[var(--arm-danger)]">Motivo de rechazo: {dev.motivoRechazo}</p>
                    )}
                    {dev.estado === "solicitada" && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <FormAprobarDevolucion devolucionId={dev.id} pedidoCodigo={p.codigo} montoTexto={bs(montoEst)} volver={rutaActual} />
                        <FormRechazarDevolucion devolucionId={dev.id} pedidoCodigo={p.codigo} volver={rutaActual} />
                      </div>
                    )}
                    {dev.estado === "aprobada" && (
                      <FormRecibirDevolucion devolucionId={dev.id} pedidoCodigo={p.codigo} volver={rutaActual} />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {reembolsos.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--arm-border)] pt-3 text-sm">
              <p className="font-semibold text-[var(--arm-ink)]">Reembolsos registrados</p>
              {reembolsos.map((r) => (
                <p key={r.id} className="tabular-nums text-[var(--arm-muted)]">
                  Reembolso #{r.id}: <strong className="text-[var(--arm-ink)]">{bs(r.montoBs)}</strong> vía {r.metodo}
                  {r.referencia ? ` (ref. ${r.referencia})` : ""} · {fechaCorta(r.creado)}
                </p>
              ))}
            </div>
          )}

          {disponibleReembolso > 0 && (p.pagoEstado === "pagado" || p.pagoEstado === "reembolsado") && puedePagos && (
            <div className="space-y-2 border-t border-[var(--arm-border)] pt-3">
              <p className="text-sm font-semibold text-[var(--arm-ink)]">
                Registrar reembolso (disponible hasta {bs(disponibleReembolso)})
              </p>
              <FormReembolso codigo={p.codigo} sugeridoBs={disponibleReembolso} />
            </div>
          )}
        </DetallesPostventa>

        {/* Historial */}
        <details className="rounded-2xl border border-[var(--arm-border)] bg-white">
          <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
            <span>Historial ({historial.length})</span>
          </summary>
          <div className="border-t border-[var(--arm-border)] p-4">
            {historial.length === 0 ? (
              <p className="text-sm text-[var(--arm-muted)]">Sin movimientos en el historial.</p>
            ) : (
              <ol className="space-y-2.5 border-l-2 border-[var(--arm-border)] pl-4 text-sm">
                {historial.map((h) => (
                  <li key={h.id}>
                    <p className="font-medium text-[var(--arm-ink)]">
                      {etiquetaHistorial(h.carril, h.estadoNuevo)}
                      {h.nota ? ` · ${h.nota}` : ""}
                    </p>
                    <p className="text-xs text-[var(--arm-muted)]">
                      {fechaCorta(h.creado)} · {quien(h.usuario)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </details>

        {/* Cancelar */}
        {puedeCancelar && (
          <details className="rounded-2xl border border-[var(--arm-danger)]/40 bg-white">
            <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-danger)] select-none">
              <span>Cancelar pedido</span>
            </summary>
            <div className="space-y-2 border-t border-[var(--arm-border)] p-4">
              <p className="text-sm text-[var(--arm-muted)]">
                Cancela el pedido antes de despacharlo y devuelve las unidades reservadas al inventario.
              </p>
              <FormCancelarPedido codigo={p.codigo} />
            </div>
          </details>
        )}
      </div>
    </MarcoPanel>
  );
}
