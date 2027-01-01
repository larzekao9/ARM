"use client";

import { Simbolo, useBs, useLocal } from "@/views/panel/moneda";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import {
  anularVentaPanel,
  aprobar,
  aprobarDevolucionPanel,
  atenderClientePanel,
  avanzarEntregaPanel,
  cancelarPedidoPanel,
  cerrarTareaDevolucionPanel,
  cotizarDeliveryPanel,
  despacharEnvioPanel,
  entregarEnvioPanel,
  incidenciaEnvioPanel,
  pasarARecojoPanel,
  pedirDeliveryPanel,
  rechazar,
  rechazarDevolucionPanel,
  recibirDevolucionPanel,
  reembolsarPedidoPanel,
  reintentarEventoPanel,
  tomarClientePanel,
} from "@/controllers/panel";
import {
  MOTIVOS_RECHAZO_DEVOLUCION,
  MOTIVOS_RECHAZO_PAGO,
  alertaEnvio,
  validarMotivo,
} from "@/controllers/revision-montos";
import { formatearPrecioInput, leerNumero, tieneMasDeDosDecimales } from "@nova/comun/numeros";
import { useAvisos } from "@/views/panel/avisos";
import { CampoDinero } from "@/views/panel/campo-dinero";
import { BotonSubmit } from "@/views/panel/controles";
import { nuevaClaveIdempotencia } from "@/views/panel/idempotencia";
import { DialogoRevision, type Revision } from "@/views/panel/revisar";
import { FormAccion } from "@/views/panel/formularios/form-accion";

const ERROR_RED = "No se pudo confirmar. Revise si se guardó antes de repetir.";
const CAMPO =
  "min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

export function FormAprobarPago({
  comprobanteId,
  pedidoCodigo,
  montoTexto,
  esEnvio = false,
  alerta,
  volver,
}: {
  comprobanteId: number;
  pedidoCodigo: string;
  montoTexto: string;
  esEnvio?: boolean;
  alerta?: string;
  volver?: string;
}) {
  return (
    <FormAccion
      accion={(fd) => aprobar(comprobanteId, fd)}
      ocultos={volver ? { volver } : undefined}
      revision={{
        titulo: esEnvio ? `Aprobar pago del envío de ${pedidoCodigo}` : `Aprobar pago de ${pedidoCodigo}`,
        filas: [
          ["Pedido", pedidoCodigo],
          [esEnvio ? "Monto del envío" : "Total del pedido", montoTexto],
        ],
        alerta,
        consecuencia: "Se marcará como pagado y se avisará al cliente si corresponde.",
        confirmar: "Aprobar pago",
      }}
    >
      {({ pendiente }) => (
        <BotonSubmit pendiente={pendiente} cargandoTexto="Aprobando…">
          {esEnvio ? "Aprobar pago del envío" : "Aprobar pago"}
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormRechazarPago({
  comprobanteId,
  pedidoCodigo,
  volver,
}: {
  comprobanteId: number;
  pedidoCodigo: string;
  volver?: string;
}) {
  const { avisar } = useAvisos();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  const pedirRevision = (e: FormEvent) => {
    e.preventDefault();
    const v = validarMotivo(motivo);
    if (!v.ok) {
      avisar({ ok: false, mensaje: v.mensaje });
      inputRef.current?.focus();
      return;
    }
    setRevision({
      titulo: `Rechazar pago de ${pedidoCodigo}`,
      filas: [
        ["Pedido", pedidoCodigo],
        ["Motivo", v.valor],
      ],
      consecuencia: "El cliente podrá enviar otro comprobante.",
      confirmar: "Rechazar pago",
      peligroso: true,
    });
  };

  const confirmar = () => {
    const fd = new FormData();
    fd.set("motivo", motivo.trim());
    if (volver) fd.set("volver", volver);
    startTransition(async () => {
      try {
        const res = await rechazar(comprobanteId, fd);
        setRevision(null);
        avisar(res);
        if (res.ok) {
          setMotivo("");
          setAbierto(false);
        }
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-4 py-2 text-sm font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
      >
        Rechazar
      </button>
    );
  }

  return (
    <>
      <form onSubmit={pedirRevision} className="w-full space-y-2.5 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3">
        <p className="text-sm font-medium text-[var(--arm-ink)]">Motivo del rechazo</p>
        <div className="flex flex-wrap gap-1.5">
          {MOTIVOS_RECHAZO_PAGO.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={motivo === m}
              onClick={() => setMotivo(m)}
              className={`min-h-11 lg:min-h-9 cursor-pointer rounded-lg border px-3 text-sm lg:text-xs font-medium focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] ${
                motivo === m
                  ? "border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                  : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)]"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <input
          ref={inputRef}
          name="motivo"
          type="text"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="O escriba otro motivo…"
          aria-label="Motivo del rechazo"
          className={CAMPO}
        />
        <div className="flex flex-wrap gap-2">
          <BotonSubmit variante="peligro" pendiente={pendiente} cargandoTexto="Rechazando…">
            Continuar y rechazar
          </BotonSubmit>
          <button
            type="button"
            onClick={() => setAbierto(false)}
            className="min-h-11 cursor-pointer rounded-lg px-3 text-sm font-medium text-[var(--arm-muted)] hover:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Cancelar
          </button>
        </div>
      </form>
      <DialogoRevision revision={revision} pendiente={pendiente} alVolver={() => setRevision(null)} alConfirmar={confirmar} />
    </>
  );
}

export function FormCotizarEnvio({
  codigo,
  subtotalBs,
  recientes,
  transportistaInicial = "",
  costoInicial = "",
  volver,
}: {
  codigo: string;
  subtotalBs: number;
  recientes: number[];
  transportistaInicial?: string;
  costoInicial?: string;
  volver?: string;
}) {
  const { moneda } = useLocal();
  const bs = useBs();
  const { avisar } = useAvisos();
  const [transportista, setTransportista] = useState(transportistaInicial);
  const [costoCliente, setCostoCliente] = useState(costoInicial);
  const [costoReal, setCostoReal] = useState("");
  const [tiempoEstimado, setTiempoEstimado] = useState("");
  const [notaTienda, setNotaTienda] = useState("");
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  const ejecutar = (confirmado: boolean) => {
    const fd = new FormData();
    fd.set("transportista", transportista.trim());
    fd.set("costo_cliente", costoCliente.trim());
    if (costoReal.trim()) fd.set("costo_real", costoReal.trim());
    if (tiempoEstimado.trim()) fd.set("tiempo_estimado", tiempoEstimado.trim());
    if (notaTienda.trim()) fd.set("nota_tienda", notaTienda.trim());
    if (volver) fd.set("volver", volver);
    if (confirmado) fd.set("confirmado", "si");

    startTransition(async () => {
      try {
        const res = await cotizarDeliveryPanel(codigo, fd);
        if (!res.ok && res.requiereConfirmacion) {
          const costoNum = leerNumero(costoCliente.trim())?.valor ?? 0;
          setRevision({
            titulo: `Cobrar ${bs(costoNum)} por el envío`,
            filas: [
              ["Pedido", codigo],
              ["Empresa / repartidor", transportista.trim()],
              ["Cobrar al cliente", bs(costoNum)],
            ],
            alerta: res.mensaje,
            consecuencia: "Se enviará la cotización al cliente para que elija cómo pagar.",
            confirmar: `Cotizar ${bs(costoNum)}`,
          });
          return;
        }
        setRevision(null);
        avisar(res);
        if (!res.ok && res.campo && formRef.current) {
          formRef.current.querySelector<HTMLElement>(`[name="${CSS.escape(res.campo)}"]`)?.focus();
        }
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  const pedirRevision = (e: FormEvent) => {
    e.preventDefault();
    if (!transportista.trim()) {
      avisar({ ok: false, mensaje: "Escriba el nombre de la empresa o repartidor." });
      formRef.current?.querySelector<HTMLElement>('[name="transportista"]')?.focus();
      return;
    }
    const costoRaw = costoCliente.trim();
    if (!costoRaw) {
      avisar({ ok: false, mensaje: "Escriba el monto del envío." });
      formRef.current?.querySelector<HTMLElement>('[name="costo_cliente"]')?.focus();
      return;
    }
    const costoLeido = leerNumero(costoRaw);
    if (!costoLeido || tieneMasDeDosDecimales(costoLeido.valor)) {
      avisar({ ok: false, mensaje: !costoLeido ? "Escriba un monto de envío válido." : "El monto admite como máximo 2 decimales." });
      formRef.current?.querySelector<HTMLElement>('[name="costo_cliente"]')?.focus();
      return;
    }
    const costoNum = Math.round(costoLeido.valor * 100) / 100;

    let realNum: number | null = null;
    if (costoReal.trim()) {
      const realLeido = leerNumero(costoReal.trim());
      if (!realLeido || tieneMasDeDosDecimales(realLeido.valor)) {
        avisar({ ok: false, mensaje: !realLeido ? "El costo real no es válido." : "El costo real admite como máximo 2 decimales." });
        formRef.current?.querySelector<HTMLElement>('[name="costo_real"]')?.focus();
        return;
      }
      realNum = Math.round(realLeido.valor * 100) / 100;
    }
    const alerta = alertaEnvio({
      costoBs: costoNum,
      costoRealBs: realNum,
      subtotalBs,
      recientes,
    }, moneda);
    const filas: Array<[string, string]> = [
      ["Pedido", codigo],
      ["Empresa / repartidor", transportista.trim()],
      ["Cobrar al cliente", bs(costoNum)],
    ];
    if (realNum !== null) filas.push(["Costo real", bs(realNum)]);
    if (tiempoEstimado.trim()) filas.push(["Tiempo estimado", tiempoEstimado.trim()]);

    setRevision({
      titulo: `Cobrar ${bs(costoNum)} por el envío`,
      filas,
      alerta: alerta ?? undefined,
      consecuencia: "Se avisará al cliente para que elija cómo pagar el envío.",
      confirmar: `Cotizar ${bs(costoNum)}`,
    });
  };

  return (
    <>
      <form ref={formRef} onSubmit={pedirRevision} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="block text-sm font-medium text-[var(--arm-ink)]">Empresa o repartidor *</span>
            <input
              name="transportista"
              required
              value={transportista}
              onChange={(e) => setTransportista(e.target.value)}
              placeholder="Ej. PedidosYa, Yango, moto propia"
              className={CAMPO}
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-[var(--arm-ink)]">Precio al cliente (<Simbolo />) *</span>
            <CampoDinero
              name="costo_cliente"
              permiteCero
              etiquetaError="monto"
              required
              value={costoCliente}
              onChange={setCostoCliente}
              placeholder="Ej. 25"
            />
          </label>
        </div>
        <details className="rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] px-3.5 py-2">
          <summary className="flex min-h-11 cursor-pointer items-center py-1.5 text-sm font-medium text-[var(--arm-muted)] lg:min-h-0">
            Datos opcionales (costo real, tiempo, nota)
          </summary>
          <div className="mt-2 grid grid-cols-1 gap-3 pb-1 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-[var(--arm-muted)]">Costo real (<Simbolo />)</span>
              <CampoDinero
                name="costo_real"
                permiteCero
                etiquetaError="monto"
                value={costoReal}
                onChange={setCostoReal}
                placeholder="Opcional"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-[var(--arm-muted)]">Tiempo estimado</span>
              <input
                name="tiempo_estimado"
                value={tiempoEstimado}
                onChange={(e) => setTiempoEstimado(e.target.value)}
                placeholder="Ej. 45 min"
                className={CAMPO}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-[var(--arm-muted)]">Nota interna</span>
              <input
                name="nota_tienda"
                value={notaTienda}
                onChange={(e) => setNotaTienda(e.target.value)}
                placeholder="Opcional"
                className={CAMPO}
              />
            </label>
          </div>
        </details>
        <BotonSubmit pendiente={pendiente} cargandoTexto="Enviando cotización…">
          Cotizar envío
        </BotonSubmit>
      </form>
      <DialogoRevision
        revision={revision}
        pendiente={pendiente}
        alVolver={() => setRevision(null)}
        alConfirmar={() => ejecutar(true)}
      />
    </>
  );
}

export function FormPedirDelivery({
  codigo,
  transportista,
  montoTexto,
  volver,
}: {
  codigo: string;
  transportista?: string | null;
  montoTexto?: string | null;
  volver?: string;
}) {
  const filas: Array<[string, string]> = [["Pedido", codigo]];
  if (transportista) filas.push(["Empresa", transportista]);
  if (montoTexto) filas.push(["Envío", montoTexto]);
  return (
    <FormAccion
      accion={(fd) => pedirDeliveryPanel(codigo, fd)}
      ocultos={volver ? { volver } : undefined}
      revision={{
        titulo: `Marcar delivery de ${codigo} como pedido`,
        filas,
        consecuencia: "Se avisará al cliente que el delivery ya fue solicitado.",
        confirmar: "Confirmar delivery pedido",
      }}
    >
      {({ pendiente }) => (
        <BotonSubmit pendiente={pendiente} cargandoTexto="Guardando…">
          Ya pedí el delivery
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormAvanzarEntrega({
  codigo,
  esperado,
  etiquetaSiguiente,
  textoBoton,
  variante = "primario",
  volver,
}: {
  codigo: string;
  esperado: string;
  etiquetaSiguiente: string;
  textoBoton: string;
  variante?: "primario" | "secundario";
  volver?: string;
}) {
  const avisa =
    etiquetaSiguiente === "En camino" ||
    etiquetaSiguiente === "Listo para recoger" ||
    etiquetaSiguiente === "Entregado";
  return (
    <FormAccion
      accion={(fd) => avanzarEntregaPanel(codigo, esperado, fd)}
      ocultos={volver ? { volver } : undefined}
      revision={{
        titulo: `Marcar ${codigo} como «${etiquetaSiguiente}»`,
        filas: [
          ["Pedido", codigo],
          ["Nuevo estado", etiquetaSiguiente],
        ],
        consecuencia: avisa ? "Se avisará al cliente." : undefined,
        confirmar: textoBoton,
      }}
    >
      {({ pendiente }) => (
        <BotonSubmit variante={variante} pendiente={pendiente} cargandoTexto="Guardando…">
          {textoBoton}
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormDespacharEnvio({
  codigo,
  transportistaInicial = "",
  volver,
}: {
  codigo: string;
  transportistaInicial?: string;
  volver?: string;
}) {
  const { avisar } = useAvisos();
  const [transportista, setTransportista] = useState(transportistaInicial);
  const [nroGuia, setNroGuia] = useState("");
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();

  const pedirRevision = (e: FormEvent) => {
    e.preventDefault();
    if (!transportista.trim()) {
      avisar({ ok: false, mensaje: "Escriba el nombre del transportista." });
      return;
    }
    const filas: Array<[string, string]> = [
      ["Pedido", codigo],
      ["Transportista", transportista.trim()],
    ];
    if (nroGuia.trim()) filas.push(["Guía", nroGuia.trim()]);
    setRevision({
      titulo: `Marcar salida de ${codigo}`,
      filas,
      consecuencia: "El pedido pasará a «En camino» y se avisará al cliente.",
      confirmar: "Marcar en camino",
    });
  };

  const confirmar = () => {
    const fd = new FormData();
    fd.set("transportista", transportista.trim());
    if (nroGuia.trim()) fd.set("nro_guia", nroGuia.trim());
    if (volver) fd.set("volver", volver);
    startTransition(async () => {
      try {
        const res = await despacharEnvioPanel(codigo, fd);
        setRevision(null);
        avisar(res);
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  return (
    <>
      <form onSubmit={pedirRevision} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="block text-sm font-medium text-[var(--arm-ink)]">Transportista *</span>
            <input
              name="transportista"
              required
              value={transportista}
              onChange={(e) => setTransportista(e.target.value)}
              placeholder="Ej. Yango, moto propia"
              className={CAMPO}
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-[var(--arm-ink)]">Número de guía (opcional)</span>
            <input
              name="nro_guia"
              value={nroGuia}
              onChange={(e) => setNroGuia(e.target.value)}
              placeholder="Opcional"
              className={CAMPO}
            />
          </label>
        </div>
        <BotonSubmit pendiente={pendiente} cargandoTexto="Despachando…">
          Marcar salida (En camino)
        </BotonSubmit>
      </form>
      <DialogoRevision revision={revision} pendiente={pendiente} alVolver={() => setRevision(null)} alConfirmar={confirmar} />
    </>
  );
}

export function FormEntregarEnvio({
  envioId,
  codigo,
  transportista,
}: {
  envioId: number;
  codigo: string;
  transportista?: string;
}) {
  const filas: Array<[string, string]> = [["Pedido", codigo]];
  if (transportista) filas.push(["Transportista", transportista]);
  return (
    <FormAccion
      accion={() => entregarEnvioPanel(envioId, codigo)}
      revision={{
        titulo: `Confirmar entrega de ${codigo}`,
        filas,
        consecuencia: "Si ya se entregaron todos los productos, el pedido quedará completado.",
        confirmar: "Confirmar entregado",
      }}
    >
      {({ pendiente }) => (
        <BotonSubmit pendiente={pendiente} cargandoTexto="Guardando…">
          Confirmar entregado
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormIncidenciaEnvio({ envioId, codigo }: { envioId: number; codigo: string }) {
  return (
    <FormAccion accion={(fd) => incidenciaEnvioPanel(envioId, codigo, fd)} resetAlExito className="flex flex-wrap gap-2">
      {({ pendiente }) => (
        <>
          <input
            name="incidencia"
            required
            placeholder="Describa la incidencia…"
            aria-label="Incidencia del envío"
            className={`${CAMPO} flex-1 min-w-44`}
          />
          <BotonSubmit chico variante="secundario" pendiente={pendiente} cargandoTexto="Guardando…">
            Registrar incidencia
          </BotonSubmit>
        </>
      )}
    </FormAccion>
  );
}

export function FormPasarARecojo({ codigo, volver }: { codigo: string; volver?: string }) {
  return (
    <FormAccion
      accion={(fd) => pasarARecojoPanel(codigo, fd)}
      ocultos={volver ? { volver } : undefined}
      revision={{
        titulo: `Pasar ${codigo} a recojo en tienda`,
        filas: [["Pedido", codigo]],
        consecuencia: "Se cancelará la cotización de delivery y el cliente recogerá en tienda.",
        confirmar: "Pasar a recojo",
      }}
    >
      {({ pendiente }) => (
        <BotonSubmit variante="secundario" pendiente={pendiente} cargandoTexto="Cambiando…">
          Pasar a recojo en tienda
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormComprobantePedidoYaPagado({
  comprobanteId,
  pedidoCodigo,
  montoTexto,
  volver,
}: {
  comprobanteId: number;
  pedidoCodigo: string;
  montoTexto: string;
  volver?: string;
}) {
  const { avisar } = useAvisos();
  const [modo, setModo] = useState<"repetido" | "duplicado" | null>(null);
  const [pendiente, startTransition] = useTransition();

  const revision: Revision | null =
    modo === "repetido"
      ? {
          titulo: `Descartar comprobante repetido de ${pedidoCodigo}`,
          filas: [
            ["Pedido", pedidoCodigo],
            ["Motivo", "Comprobante repetido"],
          ],
          consecuencia: "El pedido seguirá pagado y no se enviará aviso al cliente.",
          confirmar: "Es el mismo pago repetido",
        }
      : modo === "duplicado"
        ? {
            titulo: `Registrar pago duplicado de ${pedidoCodigo}`,
            filas: [
              ["Pedido", pedidoCodigo],
              ["Monto a devolver", montoTexto],
            ],
            consecuencia: "Quedará una tarea pendiente en «Hoy» para recordar devolver este pago.",
            confirmar: "Pagó dos veces",
            peligroso: true,
          }
        : null;

  const confirmar = () => {
    if (!modo) return;
    const fd = new FormData();
    fd.set("motivo", modo === "duplicado" ? "Pago duplicado: se devolverá" : "Comprobante repetido");
    if (modo === "duplicado") fd.set("pago_repetido", "si");
    if (volver) fd.set("volver", volver);
    startTransition(async () => {
      try {
        const res = await rechazar(comprobanteId, fd);
        setModo(null);
        avisar(res);
      } catch (err) {
        unstable_rethrow(err);
        setModo(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setModo("repetido")}
          className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-4 py-2 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        >
          Es el mismo pago repetido
        </button>
        <button
          type="button"
          onClick={() => setModo("duplicado")}
          className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-4 py-2 text-sm font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        >
          Pagó dos veces
        </button>
      </div>
      <DialogoRevision revision={revision} pendiente={pendiente} alVolver={() => setModo(null)} alConfirmar={confirmar} />
    </>
  );
}

export function FormResolverTareaDevolucion({ tareaId }: { tareaId: number }) {
  return (
    <FormAccion accion={() => cerrarTareaDevolucionPanel(tareaId)}>
      {({ pendiente }) => (
        <BotonSubmit variante="secundario" pendiente={pendiente} cargandoTexto="Guardando…">
          Ya lo resolví
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormCancelarPedido({ codigo, motivoInicial = "" }: { codigo: string; motivoInicial?: string }) {
  const { avisar } = useAvisos();
  const [motivo, setMotivo] = useState(motivoInicial);
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();

  const pedirRevision = (e: FormEvent) => {
    e.preventDefault();
    const v = validarMotivo(motivo);
    if (!v.ok) {
      avisar({ ok: false, mensaje: v.mensaje });
      return;
    }
    setRevision({
      titulo: `Cancelar el pedido ${codigo}`,
      filas: [
        ["Pedido", codigo],
        ["Motivo", v.valor],
      ],
      consecuencia: "Se liberará el stock reservado y se avisará al cliente.",
      confirmar: "Cancelar pedido",
      peligroso: true,
    });
  };

  const confirmar = () => {
    const fd = new FormData();
    fd.set("motivo", motivo.trim());
    startTransition(async () => {
      try {
        const res = await cancelarPedidoPanel(codigo, fd);
        setRevision(null);
        avisar(res);
        if (res.ok) setMotivo("");
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  return (
    <>
      <form onSubmit={pedirRevision} className="space-y-2.5">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-[var(--arm-ink)]">Motivo de cancelación *</span>
          <input
            name="motivo"
            required
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ej. El cliente pidió cancelar por teléfono"
            className={CAMPO}
          />
        </label>
        <BotonSubmit variante="peligro" pendiente={pendiente} cargandoTexto="Cancelando…">
          Cancelar pedido
        </BotonSubmit>
      </form>
      <DialogoRevision revision={revision} pendiente={pendiente} alVolver={() => setRevision(null)} alConfirmar={confirmar} />
    </>
  );
}

export function FormAprobarDevolucion({
  devolucionId,
  pedidoCodigo,
  montoTexto,
  volver,
}: {
  devolucionId: number;
  pedidoCodigo: string;
  montoTexto: string;
  volver?: string;
}) {
  return (
    <FormAccion
      accion={(fd) => aprobarDevolucionPanel(devolucionId, fd)}
      ocultos={volver ? { volver } : undefined}
      revision={{
        titulo: `Aprobar devolución de ${pedidoCodigo}`,
        filas: [
          ["Pedido", pedidoCodigo],
          ["Monto estimado", montoTexto],
        ],
        consecuencia: "Se avisará al cliente para que entregue el producto.",
        confirmar: "Aprobar devolución",
      }}
    >
      {({ pendiente }) => (
        <BotonSubmit pendiente={pendiente} cargandoTexto="Aprobando…">
          Aprobar devolución
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormRechazarDevolucion({
  devolucionId,
  pedidoCodigo,
  volver,
}: {
  devolucionId: number;
  pedidoCodigo: string;
  volver?: string;
}) {
  const { avisar } = useAvisos();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  const pedirRevision = (e: FormEvent) => {
    e.preventDefault();
    const v = validarMotivo(motivo);
    if (!v.ok) {
      avisar({ ok: false, mensaje: v.mensaje });
      inputRef.current?.focus();
      return;
    }
    setRevision({
      titulo: `Rechazar devolución de ${pedidoCodigo}`,
      filas: [
        ["Pedido", pedidoCodigo],
        ["Motivo", v.valor],
      ],
      consecuencia: "Se avisará al cliente con el motivo indicado.",
      confirmar: "Rechazar devolución",
      peligroso: true,
    });
  };

  const confirmar = () => {
    const fd = new FormData();
    fd.set("motivo", motivo.trim());
    if (volver) fd.set("volver", volver);
    startTransition(async () => {
      try {
        const res = await rechazarDevolucionPanel(devolucionId, fd);
        setRevision(null);
        avisar(res);
        if (res.ok) {
          setMotivo("");
          setAbierto(false);
        }
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-4 py-2 text-sm font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
      >
        Rechazar
      </button>
    );
  }

  return (
    <>
      <form onSubmit={pedirRevision} className="w-full space-y-2.5 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3">
        <p className="text-sm font-medium text-[var(--arm-ink)]">Motivo del rechazo</p>
        <div className="flex flex-wrap gap-1.5">
          {MOTIVOS_RECHAZO_DEVOLUCION.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={motivo === m}
              onClick={() => setMotivo(m)}
              className={`min-h-11 lg:min-h-9 cursor-pointer rounded-lg border px-3 text-sm lg:text-xs font-medium focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] ${
                motivo === m
                  ? "border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                  : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)]"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <input
          ref={inputRef}
          name="motivo"
          type="text"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="O escriba otro motivo…"
          aria-label="Motivo del rechazo de devolución"
          className={CAMPO}
        />
        <div className="flex flex-wrap gap-2">
          <BotonSubmit variante="peligro" pendiente={pendiente} cargandoTexto="Rechazando…">
            Continuar y rechazar
          </BotonSubmit>
          <button
            type="button"
            onClick={() => setAbierto(false)}
            className="min-h-11 cursor-pointer rounded-lg px-3 text-sm font-medium text-[var(--arm-muted)] hover:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Cancelar
          </button>
        </div>
      </form>
      <DialogoRevision revision={revision} pendiente={pendiente} alVolver={() => setRevision(null)} alConfirmar={confirmar} />
    </>
  );
}

export function FormRecibirDevolucion({
  devolucionId,
  pedidoCodigo,
  volver,
}: {
  devolucionId: number;
  pedidoCodigo: string;
  volver?: string;
}) {
  const { avisar } = useAvisos();
  const [reintegrar, setReintegrar] = useState(true);
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();

  const pedirRevision = (e: FormEvent) => {
    e.preventDefault();
    setRevision({
      titulo: `Recibir devolución de ${pedidoCodigo}`,
      filas: [
        ["Pedido", pedidoCodigo],
        ["Stock", reintegrar ? "Volverá al inventario" : "No se suma al inventario"],
      ],
      confirmar: "Confirmar recepción",
    });
  };

  const confirmar = () => {
    const fd = new FormData();
    if (reintegrar) fd.set("reintegrar_stock", "si");
    if (volver) fd.set("volver", volver);
    startTransition(async () => {
      try {
        const res = await recibirDevolucionPanel(devolucionId, fd);
        setRevision(null);
        avisar(res);
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  return (
    <>
      <form onSubmit={pedirRevision} className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-[var(--arm-ink)]">
          <input
            type="checkbox"
            checked={reintegrar}
            onChange={(e) => setReintegrar(e.target.checked)}
            className="h-5 w-5 rounded border-[var(--arm-control)]"
          />
          <span>Reintegrar al stock</span>
        </label>
        <BotonSubmit pendiente={pendiente} cargandoTexto="Registrando…">
          Marcar recibida
        </BotonSubmit>
      </form>
      <DialogoRevision revision={revision} pendiente={pendiente} alVolver={() => setRevision(null)} alConfirmar={confirmar} />
    </>
  );
}

export function FormReembolso({
  codigo,
  sugeridoBs,
  devolucionId,
}: {
  codigo: string;
  sugeridoBs: number;
  devolucionId?: number | null;
}) {
  const bs = useBs();
  const { avisar } = useAvisos();
  const [monto, setMonto] = useState(sugeridoBs > 0 ? formatearPrecioInput(sugeridoBs) : "");
  const [metodo, setMetodo] = useState("transferencia");
  const [referencia, setReferencia] = useState("");
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();
  const claveIdemRef = useRef<string | null>(null);

  const pedirRevision = (e: FormEvent) => {
    e.preventDefault();
    const leido = leerNumero(monto.trim());
    if (!leido || leido.valor <= 0) {
      avisar({ ok: false, mensaje: "Escriba un monto mayor que 0." });
      return;
    }
    if (tieneMasDeDosDecimales(leido.valor)) {
      avisar({ ok: false, mensaje: "El monto admite como máximo 2 decimales." });
      return;
    }
    const montoNum = Math.round(leido.valor * 100) / 100;
    const filas: Array<[string, string]> = [
      ["Pedido", codigo],
      ["Monto", bs(montoNum)],
      ["Método", metodo],
    ];
    if (referencia.trim()) filas.push(["Referencia", referencia.trim()]);
    setRevision({
      titulo: `Registrar reembolso de ${bs(montoNum)}`,
      filas,
      confirmar: `Registrar ${bs(montoNum)}`,
    });
  };

  const confirmar = () => {
    if (!claveIdemRef.current) claveIdemRef.current = nuevaClaveIdempotencia();
    const fd = new FormData();
    fd.set("monto", monto.trim());
    fd.set("metodo", metodo);
    fd.set("idempotencia", claveIdemRef.current);
    if (referencia.trim()) fd.set("referencia", referencia.trim());
    if (devolucionId) fd.set("devolucion_id", String(devolucionId));
    startTransition(async () => {
      try {
        const res = await reembolsarPedidoPanel(codigo, fd);
        claveIdemRef.current = null;
        setRevision(null);
        avisar(res);
        if (res.ok) setReferencia("");
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  return (
    <>
      <form onSubmit={pedirRevision} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="block text-sm font-medium text-[var(--arm-ink)]">Monto (<Simbolo />) *</span>
          <CampoDinero
            name="monto"
            etiquetaError="monto"
            required
            value={monto}
            onChange={setMonto}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-[var(--arm-ink)]">Método</span>
          <select value={metodo} onChange={(e) => setMetodo(e.target.value)} className={CAMPO}>
            <option value="transferencia">Transferencia</option>
            <option value="qr">QR</option>
            <option value="efectivo">Efectivo</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-[var(--arm-ink)]">Referencia</span>
          <input
            name="referencia"
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
            placeholder="Nro. de operación (opcional)"
            className={CAMPO}
          />
        </label>
        <div className="sm:col-span-3">
          <BotonSubmit pendiente={pendiente} cargandoTexto="Registrando…">
            Registrar reembolso
          </BotonSubmit>
        </div>
      </form>
      <DialogoRevision revision={revision} pendiente={pendiente} alVolver={() => setRevision(null)} alConfirmar={confirmar} />
    </>
  );
}

export function FormAtencionCliente({
  tareaId,
  modo,
}: {
  tareaId: number;
  modo: "tomar" | "atender";
}) {
  return (
    <FormAccion accion={() => (modo === "tomar" ? tomarClientePanel(tareaId) : atenderClientePanel(tareaId))}>
      {({ pendiente }) => (
        <BotonSubmit
          variante={modo === "tomar" ? "primario" : "secundario"}
          pendiente={pendiente}
          cargandoTexto="Guardando…"
        >
          {modo === "tomar" ? "Tomar atención" : "Marcar resuelta"}
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

const MOTIVOS_ANULAR_VENTA = ["Error de cobro", "El cliente se arrepintió", "Producto equivocado"] as const;

export function FormAnularVenta({ codigo, totalTexto }: { codigo: string; totalTexto: string }) {
  const { avisar } = useAvisos();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, startTransition] = useTransition();
  const dlgRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const abrir = () => {
    setError(null);
    setAbierto(true);
    dlgRef.current?.showModal();
  };

  const cerrar = () => {
    setError(null);
    setAbierto(false);
    dlgRef.current?.close();
  };

  const confirmar = (e: FormEvent) => {
    e.preventDefault();
    const v = validarMotivo(motivo);
    if (!v.ok) {
      setError(v.mensaje);
      inputRef.current?.focus();
      return;
    }
    setError(null);
    const fd = new FormData();
    fd.set("motivo", v.valor);
    startTransition(async () => {
      try {
        const res = await anularVentaPanel(codigo, fd);
        if (res.ok) {
          setMotivo("");
          cerrar();
          avisar(res);
        } else {
          setError(res.mensaje);
          inputRef.current?.focus();
        }
      } catch (err) {
        unstable_rethrow(err);
        setError(ERROR_RED);
        inputRef.current?.focus();
      }
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-3 text-sm lg:text-xs font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
      >
        Anular
      </button>
      <dialog
        ref={dlgRef}
        onCancel={(e) => {
          e.preventDefault();
          if (!pendiente) cerrar();
        }}
        onClick={(e) => {
          if (e.target === dlgRef.current && !pendiente) cerrar();
        }}
        aria-labelledby={`titulo-anular-${codigo}`}
        className="m-auto w-[min(92vw,440px)] rounded-2xl border border-[var(--arm-border)] bg-white p-0 text-[var(--arm-ink)] shadow-xl backdrop:bg-black/45"
      >
        {abierto && (
          <form onSubmit={confirmar} noValidate className="space-y-4 p-5">
            <h2 id={`titulo-anular-${codigo}`} className="text-lg font-semibold text-[var(--arm-ink)]">
              Anular venta {codigo}
            </h2>
            <p className="text-sm text-[var(--arm-muted)]">
              Total: <strong className="text-[var(--arm-ink)]">{totalTexto}</strong>. Se repondrá el stock y la venta quedará marcada como anulada.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {MOTIVOS_ANULAR_VENTA.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={motivo === m}
                  onClick={() => {
                    setMotivo(m);
                    setError(null);
                  }}
                  className={`min-h-11 lg:min-h-9 cursor-pointer rounded-lg border px-3 text-sm lg:text-xs font-medium focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] ${
                    motivo === m
                      ? "border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                      : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)]"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-[var(--arm-ink)]">Motivo de anulación *</span>
              <input
                ref={inputRef}
                name="motivo"
                required
                value={motivo}
                onChange={(e) => {
                  setMotivo(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Ej. Error de cobro"
                className={CAMPO}
              />
            </label>
            {error && (
              <p role="alert" className="rounded-lg border border-[var(--arm-danger)] bg-[var(--arm-danger-soft)] px-3 py-2 text-sm font-medium text-[var(--arm-danger-ink)]">
                {error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={pendiente}
                onClick={cerrar}
                className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
              >
                Volver y corregir
              </button>
              <BotonSubmit variante="peligro_lleno" pendiente={pendiente} cargandoTexto="Anulando…">
                Anular venta
              </BotonSubmit>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}

export function FormReintentarEvento({ eventoId }: { eventoId: string }) {
  return (
    <FormAccion accion={() => reintentarEventoPanel(eventoId)}>
      {({ pendiente }) => (
        <BotonSubmit chico variante="secundario" pendiente={pendiente} cargandoTexto="Reintentando…">
          Reintentar
        </BotonSubmit>
      )}
    </FormAccion>
  );
}
