"use client";

import { useBs } from "@/views/panel/moneda";
import { useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import { crearPedidoManualPanel } from "@/controllers/panel";
import { useAvisos } from "@/views/panel/avisos";
import { BotonSubmit } from "@/views/panel/controles";
import { nuevaClaveIdempotencia } from "@/views/panel/idempotencia";
import { SelectorProductos, type LineaProducto, type ProductoOpcion } from "@/views/panel/selector-productos";

export type ClientePedidoOpcion = {
  resourceId: string;
  etiqueta: string;
  direccion: string | null;
};

export function FormPedidoManual({
  productos,
  clientes,
}: {
  productos: ProductoOpcion[];
  clientes: ClientePedidoOpcion[];
}) {
  const bs = useBs();
  const { avisar } = useAvisos();
  const [lineas, setLineas] = useState<LineaProducto[]>([]);
  const [tipoEntrega, setTipoEntrega] = useState<"recojo" | "delivery">("recojo");
  const [resourceId, setResourceId] = useState("");
  const [direccion, setDireccion] = useState("");
  const [direccionPendiente, setDireccionPendiente] = useState(false);
  const [pendiente, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const buscadorRef = useRef<HTMLInputElement>(null);
  const claveIdemRef = useRef<string | null>(null);

  const porId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);
  const subtotal = useMemo(
    () => lineas.reduce((acc, l) => acc + (porId.get(l.productoId)?.precioBs ?? 0) * l.cantidad, 0),
    [lineas, porId],
  );
  const clienteSel = useMemo(() => clientes.find((c) => c.resourceId === resourceId) ?? null, [clientes, resourceId]);
  const esWhatsapp = resourceId.startsWith("wa:");

  const manejarSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pendiente || lineas.length === 0) return;

    if (tipoEntrega === "delivery") {
      const tieneDir = Boolean(direccion.trim() || clienteSel?.direccion?.trim());
      if (!tieneDir && !(esWhatsapp && direccionPendiente)) {
        avisar({ ok: false, mensaje: "Escriba la dirección de entrega." });
        formRef.current?.querySelector<HTMLElement>('[name="direccion"]')?.focus();
        return;
      }
    }

    if (!claveIdemRef.current) claveIdemRef.current = nuevaClaveIdempotencia();
    const fd = new FormData();
    fd.set("tipoEntrega", tipoEntrega);
    fd.set("resourceId", resourceId);
    fd.set("idempotencia", claveIdemRef.current);
    if (tipoEntrega === "delivery") {
      fd.set("direccion", direccion.trim());
      if (esWhatsapp && direccionPendiente) fd.set("direccionPendiente", "si");
    }
    for (const l of lineas) {
      fd.append("productoId", l.productoId);
      fd.append("cantidad", String(l.cantidad));
    }

    startTransition(async () => {
      try {
        const res = await crearPedidoManualPanel(fd);
        claveIdemRef.current = null;
        avisar(res);
        if (!res.ok && res.campo === "productoId") {
          buscadorRef.current?.focus();
        } else if (!res.ok && res.campo && formRef.current) {
          formRef.current.querySelector<HTMLElement>(`[name="${CSS.escape(res.campo)}"]`)?.focus();
        }
      } catch (err) {
        unstable_rethrow(err);
        avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se guardó antes de repetir." });
      }
    });
  };

  return (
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

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <p className="text-sm font-medium text-[var(--arm-ink)]">Tipo de entrega</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de entrega">
            {(["recojo", "delivery"] as const).map((t) => {
              const activo = tipoEntrega === t;
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={activo}
                  onClick={() => setTipoEntrega(t)}
                  className={`min-h-11 cursor-pointer rounded-xl border px-3 text-sm font-semibold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] ${
                    activo
                      ? "border-[var(--arm-brand)] bg-[var(--arm-brand)] text-white"
                      : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                  }`}
                >
                  {t === "recojo" ? "Recojo en tienda" : "Delivery"}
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
            onChange={(e) => {
              setResourceId(e.target.value);
              if (!e.target.value.startsWith("wa:")) setDireccionPendiente(false);
            }}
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
      </div>

      {tipoEntrega === "delivery" && (
        <div className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3.5">
          <label className="block space-y-1">
            <span className="text-sm font-medium text-[var(--arm-ink)]">Dirección de entrega</span>
            <input
              name="direccion"
              type="text"
              value={direccion}
              onChange={(e) => setDireccion(e.target.value)}
              disabled={esWhatsapp && direccionPendiente}
              placeholder={
                clienteSel?.direccion
                  ? `Guardada: ${clienteSel.direccion}`
                  : "Ej. Av. América #456, casi Libertador"
              }
              className="min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:opacity-60"
            />
          </label>
          {esWhatsapp && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-[var(--arm-ink)]">
              <input
                type="checkbox"
                checked={direccionPendiente}
                onChange={(e) => setDireccionPendiente(e.target.checked)}
                className="h-5 w-5 rounded border-[var(--arm-control)]"
              />
              <span>Pedírsela al cliente por WhatsApp</span>
            </label>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arm-border)] pt-3">
        {lineas.length > 0 ? (
          <div>
            <p className="text-xs text-[var(--arm-muted)]">Total estimado</p>
            <p className="text-2xl font-bold tabular-nums text-[var(--arm-ink)]">{bs(subtotal)}</p>
          </div>
        ) : (
          <p className="text-sm text-[var(--arm-muted)]">Agregue al menos un producto para crear el pedido.</p>
        )}
        <BotonSubmit
          pendiente={pendiente}
          disabled={lineas.length === 0}
          cargandoTexto="Creando pedido…"
          className="w-full sm:w-auto"
        >
          {lineas.length === 0 ? "Elija un producto" : `Crear pedido · ${bs(subtotal)}`}
        </BotonSubmit>
      </div>
    </form>
  );
}
