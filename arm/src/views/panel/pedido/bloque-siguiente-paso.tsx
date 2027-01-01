import { bs } from "@/views/panel/ui";
import Link from "next/link";
import type { Paso } from "@/models/pedidos";
import type { ComprobanteHoy, CotizacionHoy, DevolucionHoy, EnvioAbiertoHoy } from "@/controllers/hoy";
import {
  FormAprobarDevolucion,
  FormAprobarPago,
  FormAvanzarEntrega,
  FormCancelarPedido,
  FormComprobantePedidoYaPagado,
  FormCotizarEnvio,
  FormDespacharEnvio,
  FormEntregarEnvio,
  FormPasarARecojo,
  FormPedirDelivery,
  FormRechazarDevolucion,
  FormRechazarPago,
  FormRecibirDevolucion,
  FormReembolso,
} from "@/views/panel/formularios/acciones-pedido";
import { VisorComprobante } from "@/views/panel/pedido/visor-comprobante";


export function BloqueSiguientePaso({
  codigo,
  paso,
  pagoEstado,
  entregaEstado,
  subtotalBs,
  pendienteDevolverBs,
  costosRecientes,
  comprobante,
  cotizacion,
  devolucion,
  envioAbierto,
  puedePagos,
  volver,
  mostrarEnlaceDetalle = false,
}: {
  codigo: string;
  paso: Paso;
  pagoEstado?: string;
  entregaEstado: string;
  subtotalBs: number;
  pendienteDevolverBs?: number;
  costosRecientes: number[];
  comprobante: ComprobanteHoy | null;
  cotizacion: CotizacionHoy | null;
  devolucion: DevolucionHoy | null;
  envioAbierto: EnvioAbiertoHoy | null;
  puedePagos: boolean;
  volver: string;
  mostrarEnlaceDetalle?: boolean;
}) {
  if (paso.toca === "nadie") {
    return (
      <p className="rounded-xl bg-[var(--arm-brand-soft)] px-4 py-3 text-sm font-semibold text-[var(--arm-brand-soft-ink)]">
        {paso.titulo}
      </p>
    );
  }

  if (paso.toca === "cliente") {
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium text-[var(--arm-muted)]">{paso.titulo}.</p>
        {paso.puedePreparar && (
          <FormAvanzarEntrega
            codigo={codigo}
            esperado={entregaEstado}
            etiquetaSiguiente="Preparando"
            textoBoton="Ir preparando mientras tanto"
            variante="secundario"
            volver={volver}
          />
        )}
      </div>
    );
  }

  switch (paso.clave) {
    case "validar_pago": {
      if (!puedePagos) {
        return <p className="text-sm text-[var(--arm-muted)]">Esperando que una persona con permiso de pagos revise el comprobante.</p>;
      }
      if (!comprobante) {
        return (
          <Link href={`/panel/pedidos/${codigo}`} className="text-sm font-semibold text-[var(--arm-brand)] underline">
            Abrir pedido para revisar pago
          </Link>
        );
      }
      const pedidoYaPagado =
        comprobante.concepto === "pedido" && (pagoEstado === "pagado" || pagoEstado === "reembolsado");
      if (pedidoYaPagado) {
        return (
          <div className="space-y-3">
            <p className="rounded-xl bg-[var(--arm-pend-soft)] px-3.5 py-2.5 text-sm font-semibold text-[var(--arm-pend-soft-ink)]">
              Este pedido ya estaba pagado
            </p>
            <div className="flex flex-wrap items-start gap-2.5">
              <FormComprobantePedidoYaPagado
                comprobanteId={comprobante.id}
                pedidoCodigo={codigo}
                montoTexto={bs(comprobante.montoBs ?? comprobante.esperadoBs)}
                volver={volver}
              />
              <VisorComprobante comprobanteId={comprobante.id} etiqueta="Ver comprobante" />
            </div>
          </div>
        );
      }
      return (
        <div className="space-y-3">
          {comprobante.alerta && (
            <p className="rounded-xl bg-[var(--arm-pend-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--arm-pend-soft-ink)]">
              {comprobante.alerta}
            </p>
          )}
          <div className="flex flex-wrap items-start gap-2.5">
            <FormAprobarPago
              comprobanteId={comprobante.id}
              pedidoCodigo={codigo}
              montoTexto={bs(comprobante.esperadoBs)}
              esEnvio={comprobante.concepto === "envio"}
              alerta={comprobante.alerta}
              volver={volver}
            />
            <VisorComprobante comprobanteId={comprobante.id} etiqueta="Ver comprobante" />
            <FormRechazarPago comprobanteId={comprobante.id} pedidoCodigo={codigo} volver={volver} />
          </div>
        </div>
      );
    }

    case "devolver_dinero": {
      if (!puedePagos) {
        return <p className="text-sm text-[var(--arm-muted)]">Esperando que una persona con permiso de pagos registre la devolución del dinero.</p>;
      }
      const monto = pendienteDevolverBs ?? subtotalBs;
      return (
        <div className="space-y-3">
          <p className="rounded-xl bg-[var(--arm-pend-soft)] px-3.5 py-2.5 text-sm font-semibold text-[var(--arm-pend-soft-ink)]">
            Debe devolver {bs(monto)}
          </p>
          <FormReembolso codigo={codigo} sugeridoBs={monto} />
        </div>
      );
    }

    case "cancelar_reembolsado":
      return (
        <div className="space-y-3">
          <p className="text-sm text-[var(--arm-muted)]">
            Este pedido ya fue reembolsado, pero sus productos siguen apartados en el inventario.
          </p>
          <FormCancelarPedido codigo={codigo} motivoInicial="Pedido reembolsado" />
        </div>
      );

    case "revisar_devolucion": {
      if (!devolucion) return null;
      return (
        <div className="space-y-3">
          <p className="rounded-xl bg-[var(--arm-bg)] px-3.5 py-2.5 text-sm text-[var(--arm-ink)]">
            <strong>Motivo:</strong> «{devolucion.motivo}» · {devolucion.items.join(", ")} ({bs(devolucion.montoBs)})
          </p>
          <div className="flex flex-wrap items-start gap-2.5">
            <FormAprobarDevolucion
              devolucionId={devolucion.id}
              pedidoCodigo={codigo}
              montoTexto={bs(devolucion.montoBs)}
              volver={volver}
            />
            <FormRechazarDevolucion devolucionId={devolucion.id} pedidoCodigo={codigo} volver={volver} />
          </div>
        </div>
      );
    }

    case "recibir_devolucion": {
      if (!devolucion) return null;
      return (
        <div className="space-y-2.5">
          <p className="text-sm text-[var(--arm-muted)]">
            Devolución aprobada ({devolucion.items.join(", ")}). Confirme cuando reciba el producto.
          </p>
          <FormRecibirDevolucion devolucionId={devolucion.id} pedidoCodigo={codigo} volver={volver} />
        </div>
      );
    }

    case "cotizar_envio":
      return (
        <div className="space-y-3">
          {cotizacion && (
            <div className="space-y-1 rounded-xl bg-[var(--arm-bg)] px-3.5 py-2.5 text-sm text-[var(--arm-ink)]">
              <p>
                <strong>Dirección:</strong> {cotizacion.direccion ?? "Ver ubicación en el mapa"}
              </p>
              {cotizacion.ubicacion && (
                <p>
                  <strong>Ubicación:</strong>{" "}
                  {/^https?:\/\//.test(cotizacion.ubicacion) ? (
                    <a
                      href={cotizacion.ubicacion}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[var(--arm-brand)] underline"
                    >
                      Abrir en el mapa
                    </a>
                  ) : (
                    cotizacion.ubicacion
                  )}
                </p>
              )}
              {cotizacion.telefono && (
                <p>
                  <strong>Teléfono:</strong> <span className="tabular-nums">{cotizacion.telefono}</span>
                </p>
              )}
              {cotizacion.nota && (
                <p>
                  <strong>Nota:</strong> {cotizacion.nota}
                </p>
              )}
            </div>
          )}
          <FormCotizarEnvio codigo={codigo} subtotalBs={subtotalBs} recientes={costosRecientes} volver={volver} />
          <details className="pt-1">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-[var(--arm-muted)] lg:min-h-0">Más opciones</summary>
            <div className="mt-2">
              <FormPasarARecojo codigo={codigo} volver={volver} />
            </div>
          </details>
        </div>
      );

    case "pedir_delivery":
      return (
        <div className="space-y-3">
          {cotizacion && (
            <p className="rounded-xl bg-[var(--arm-bg)] px-3.5 py-2.5 text-sm text-[var(--arm-ink)]">
              <strong>{cotizacion.transportista ?? "Delivery"}</strong> · {bs(cotizacion.costoClienteBs)} ·{" "}
              {cotizacion.modalidadPago === "directo"
                ? "El cliente paga directo al repartidor."
                : "Envío pagado a la tienda: usted paga al repartidor."}
            </p>
          )}
          <FormPedirDelivery
            codigo={codigo}
            transportista={cotizacion?.transportista}
            montoTexto={bs(cotizacion?.costoClienteBs)}
            volver={volver}
          />
        </div>
      );

    case "preparar":
      return (
        <FormAvanzarEntrega
          codigo={codigo}
          esperado={entregaEstado}
          etiquetaSiguiente="Preparando"
          textoBoton="Empezar a preparar"
          volver={volver}
        />
      );

    case "lista_para_recoger":
      return (
        <FormAvanzarEntrega
          codigo={codigo}
          esperado={entregaEstado}
          etiquetaSiguiente="Listo para recoger"
          textoBoton="Marcar listo para recoger"
          volver={volver}
        />
      );

    case "marcar_salida":
      return (
        <FormDespacharEnvio
          codigo={codigo}
          transportistaInicial={cotizacion?.transportista ?? ""}
          volver={volver}
        />
      );

    case "confirmar_envio":
      if (!envioAbierto) {
        return (
          <FormAvanzarEntrega
            codigo={codigo}
            esperado={entregaEstado}
            etiquetaSiguiente="Entregado"
            textoBoton="Marcar como entregado"
            volver={volver}
          />
        );
      }
      return (
        <FormEntregarEnvio
          envioId={envioAbierto.id}
          codigo={codigo}
          transportista={envioAbierto.transportista}
        />
      );

    case "entregar":
      return (
        <FormAvanzarEntrega
          codigo={codigo}
          esperado={entregaEstado}
          etiquetaSiguiente="Entregado"
          textoBoton="Marcar como entregado"
          volver={volver}
        />
      );

    default:
      return (
        <div className="space-y-2">
          <p className="rounded-xl bg-[var(--arm-pend-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--arm-pend-soft-ink)]">
            {paso.titulo}
          </p>
          {mostrarEnlaceDetalle && (
            <Link
              href={`/panel/pedidos/${codigo}`}
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-semibold text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            >
              Abrir pedido
            </Link>
          )}
        </div>
      );
  }
}
