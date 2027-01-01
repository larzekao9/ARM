"use client";

import { Simbolo, useBs, useLocal } from "@/views/panel/moneda";
import { useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import { leerNumero, tieneMasDeDosDecimales } from "@nova/comun/numeros";
import { registrarVentaMostradorPanel } from "@/controllers/panel";
import { alertaDescuento } from "@/controllers/revision-montos";
import { useAvisos } from "@/views/panel/avisos";
import { CampoDinero } from "@/views/panel/campo-dinero";
import { BotonSubmit } from "@/views/panel/controles";
import { nuevaClaveIdempotencia } from "@/views/panel/idempotencia";
import { DialogoRevision, type Revision } from "@/views/panel/revisar";
import { SelectorProductos, type LineaProducto, type ProductoOpcion } from "@/views/panel/selector-productos";

export type ClienteOpcion = {
  resourceId: string;
  etiqueta: string;
};

type Metodo = "efectivo" | "qr" | "transferencia";

const METODOS: Array<{ valor: Metodo; texto: string; frase: string }> = [
  { valor: "efectivo", texto: "Efectivo", frase: "en efectivo" },
  { valor: "qr", texto: "QR", frase: "con QR" },
  { valor: "transferencia", texto: "Transferencia", frase: "por transferencia" },
];

export function FormVentaMostrador({
  productos,
  clientes,
  puedeDescuento,
}: {
  productos: ProductoOpcion[];
  clientes: ClienteOpcion[];
  puedeDescuento: boolean;
}) {
  const { moneda } = useLocal();
  const bs = useBs();
  const { avisar } = useAvisos();
  const [lineas, setLineas] = useState<LineaProducto[]>([]);
  const [metodo, setMetodo] = useState<Metodo>("efectivo");
  const [resourceId, setResourceId] = useState("");
  const [mostrarDescuento, setMostrarDescuento] = useState(false);
  const [descuentoTexto, setDescuentoTexto] = useState("");
  const [motivoDescuento, setMotivoDescuento] = useState("");
  const [pendiente, startTransition] = useTransition();
  const [revision, setRevision] = useState<Revision | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const buscadorRef = useRef<HTMLInputElement>(null);
  const claveIdemRef = useRef<string | null>(null);

  const porId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);
  const subtotal = useMemo(
    () => lineas.reduce((acc, l) => acc + (porId.get(l.productoId)?.precioBs ?? 0) * l.cantidad, 0),
    [lineas, porId],
  );
  const descuentoLeido = useMemo(() => {
    const limpio = descuentoTexto.trim();
    if (!limpio) return null;
    return leerNumero(limpio);
  }, [descuentoTexto]);
  const descuentoNum = useMemo(() => {
    if (!descuentoLeido || tieneMasDeDosDecimales(descuentoLeido.valor)) return 0;
    return Math.round(descuentoLeido.valor * 100) / 100;
  }, [descuentoLeido]);
  const total = Math.max(0, subtotal - descuentoNum);
  const fraseMetodo = METODOS.find((m) => m.valor === metodo)?.frase ?? "en efectivo";

  const construirFormData = (confirmado: boolean, claveIdem: string) => {
    const fd = new FormData();
    fd.set("metodoPago", metodo);
    fd.set("resourceId", resourceId);
    fd.set("idempotencia", claveIdem);
    if (puedeDescuento && descuentoTexto.trim()) {
      fd.set("descuentoBs", descuentoTexto.trim());
      if (descuentoNum > 0) fd.set("motivoDescuento", motivoDescuento.trim());
    }
    if (confirmado) fd.set("confirmado", "si");
    for (const l of lineas) {
      fd.append("productoId", l.productoId);
      fd.append("cantidad", String(l.cantidad));
    }
    return fd;
  };

  const enviar = (confirmado = false) => {
    if (!claveIdemRef.current) claveIdemRef.current = nuevaClaveIdempotencia();
    const fd = construirFormData(confirmado, claveIdemRef.current);
    startTransition(async () => {
      try {
        const res = await registrarVentaMostradorPanel(fd);
        claveIdemRef.current = null;
        if (!res.ok && res.requiereConfirmacion) {
          setRevision({
            titulo: `Cobrar ${bs(total)} ${fraseMetodo}`,
            filas: [
              ["Subtotal", bs(subtotal)],
              ["Descuento", bs(descuentoNum)],
              ["Total a cobrar", bs(total)],
            ],
            alerta: res.mensaje,
            confirmar: `Cobrar ${bs(total)}`,
          });
          return;
        }
        setRevision(null);
        avisar(res);
        if (res.ok) {
          setLineas([]);
          setMetodo("efectivo");
          setResourceId("");
          setMostrarDescuento(false);
          setDescuentoTexto("");
          setMotivoDescuento("");
        } else if (res.campo === "productoId") {
          buscadorRef.current?.focus();
        } else if (res.campo && formRef.current) {
          formRef.current.querySelector<HTMLElement>(`[name="${CSS.escape(res.campo)}"]`)?.focus();
        }
      } catch (e) {
        unstable_rethrow(e);
        setRevision(null);
        avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se guardó antes de repetir." });
      }
    });
  };

  const manejarSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pendiente || lineas.length === 0) return;

    if (puedeDescuento && descuentoTexto.trim()) {
      if (!descuentoLeido || tieneMasDeDosDecimales(descuentoLeido.valor)) {
        avisar({
          ok: false,
          mensaje: !descuentoLeido ? "Escriba un descuento válido." : "El descuento admite como máximo 2 decimales.",
        });
        formRef.current?.querySelector<HTMLElement>('[name="descuentoBs"]')?.focus();
        return;
      }
    }

    if (puedeDescuento && descuentoNum > 0 && !motivoDescuento.trim()) {
      avisar({ ok: false, mensaje: "Escriba el motivo del descuento." });
      formRef.current?.querySelector<HTMLElement>('[name="motivoDescuento"]')?.focus();
      return;
    }

    const alerta = puedeDescuento ? alertaDescuento({ subtotalBs: subtotal, descuentoBs: descuentoNum }, moneda) : null;
    if (alerta) {
      setRevision({
        titulo: `Cobrar ${bs(total)} ${fraseMetodo}`,
        filas: [
          ["Subtotal", bs(subtotal)],
          ["Descuento", bs(descuentoNum)],
          ["Total a cobrar", bs(total)],
        ],
        alerta,
        confirmar: `Cobrar ${bs(total)}`,
      });
      return;
    }

    enviar(false);
  };

  return (
    <>
      <form
        ref={formRef}
        onSubmit={manejarSubmit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "submit") {
            e.preventDefault();
          }
        }}
        className="space-y-5"
      >
        <SelectorProductos productos={productos} lineas={lineas} alCambiar={setLineas} buscadorRef={buscadorRef} />

        <div className="space-y-2">
          <p className="text-sm font-medium text-[var(--arm-ink)]">Cómo paga el cliente</p>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Método de pago">
            {METODOS.map((m) => {
              const activo = metodo === m.valor;
              return (
                <button
                  key={m.valor}
                  type="button"
                  aria-pressed={activo}
                  onClick={() => setMetodo(m.valor)}
                  className={`min-h-12 cursor-pointer rounded-xl border px-1 py-2 text-[13px] font-semibold transition-colors sm:px-3 sm:text-sm focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] ${
                    activo
                      ? "border-[var(--arm-brand)] bg-[var(--arm-brand)] text-white"
                      : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                  }`}
                >
                  {m.texto}
                </button>
              );
            })}
          </div>
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-[var(--arm-ink)]">Cliente (opcional)</span>
          <select
            name="resourceId"
            value={resourceId}
            onChange={(e) => setResourceId(e.target.value)}
            className="min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            <option value="">Cliente de mostrador</option>
            {clientes.map((c) => (
              <option key={c.resourceId} value={c.resourceId}>
                {c.etiqueta}
              </option>
            ))}
          </select>
        </label>

        {puedeDescuento && (
          <div className="space-y-3 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3.5">
            <button
              type="button"
              aria-expanded={mostrarDescuento}
              onClick={() => {
                if (mostrarDescuento) {
                  setDescuentoTexto("");
                  setMotivoDescuento("");
                }
                setMostrarDescuento(!mostrarDescuento);
              }}
              className="min-h-11 cursor-pointer text-sm font-semibold text-[var(--arm-brand)] hover:underline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
            >
              {mostrarDescuento ? "Quitar descuento" : "+ Agregar descuento"}
            </button>

            {mostrarDescuento && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block text-sm font-medium text-[var(--arm-ink)]">Descuento (<Simbolo />)</span>
                  <CampoDinero
                    name="descuentoBs"
                    permiteCero
                    etiquetaError="monto"
                    value={descuentoTexto}
                    onChange={setDescuentoTexto}
                    placeholder="0,00"
                  />
                </label>
                {descuentoNum > 0 && (
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-[var(--arm-ink)]">Motivo del descuento *</span>
                    <input
                      name="motivoDescuento"
                      type="text"
                      required
                      value={motivoDescuento}
                      onChange={(e) => setMotivoDescuento(e.target.value)}
                      placeholder="Ej. cliente frecuente"
                      className="min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arm-border)] pt-3">
          {lineas.length > 0 ? (
            <div>
              <p className="text-xs text-[var(--arm-muted)]">Total a cobrar</p>
              <p className="text-2xl font-bold tabular-nums text-[var(--arm-ink)]">{bs(total)}</p>
            </div>
          ) : (
            <p className="text-sm text-[var(--arm-muted)]">Agregue al menos un producto para cobrar.</p>
          )}
          <BotonSubmit
            pendiente={pendiente}
            disabled={lineas.length === 0}
            cargandoTexto="Cobrando…"
            className="w-full sm:w-auto"
          >
            {lineas.length === 0 ? "Elija un producto" : `Cobrar ${bs(total)} ${fraseMetodo}`}
          </BotonSubmit>
        </div>
      </form>

      <DialogoRevision
        revision={revision}
        pendiente={pendiente}
        alVolver={() => setRevision(null)}
        alConfirmar={() => enviar(true)}
      />
    </>
  );
}
