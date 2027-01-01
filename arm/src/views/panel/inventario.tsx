"use client";

import { useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import {
  descontinuar,
  guardarStockMinimoPanel,
  mostrarAClientes,
  moverStock,
  reactivar,
} from "@/controllers/panel";
import { useAvisos } from "@/views/panel/avisos";
import { BotonSubmit } from "@/views/panel/controles";
import { FormAccion } from "@/views/panel/formularios/form-accion";

export type ProductoInventario = {
  id: string;
  nombre: string;
  categoria: string;
  marca: string;
  stock: number;
  stockMinimo: number;
  apartado: number;
  activo: boolean;
  visible: boolean;
  controlado: boolean;
};

type TipoMov = "entrada" | "salida" | "ajuste";
type PanelAbierto = "stock" | "mas" | null;

const MOVIMIENTOS: Record<
  TipoMov,
  { boton: string; pregunta: string; confirmar: string; motivos: readonly string[] }
> = {
  entrada: {
    boton: "+ Llegó",
    pregunta: "¿Cuántas unidades llegaron?",
    confirmar: "Sumar al stock",
    motivos: ["Compra a proveedor", "Devolución de cliente"],
  },
  salida: {
    boton: "− Salió",
    pregunta: "¿Cuántas unidades salieron?",
    confirmar: "Restar del stock",
    motivos: ["Venta en tienda", "Producto dañado", "Devuelto al proveedor"],
  },
  ajuste: {
    boton: "Contar",
    pregunta: "¿Cuántas unidades hay en realidad?",
    confirmar: "Guardar conteo",
    motivos: ["Conteo físico", "Corrección de error"],
  },
};

const CAMPO =
  "min-h-11 rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";
const BOTON =
  "min-h-11 lg:min-h-9 cursor-pointer rounded-lg border px-3.5 text-sm lg:text-xs font-medium transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

export function FilaProducto({ p, pocos }: { p: ProductoInventario; pocos: boolean }) {
  const { avisar } = useAvisos();
  const [panel, setPanel] = useState<PanelAbierto>(null);
  const [tipo, setTipo] = useState<TipoMov>("entrada");
  const [cantidad, setCantidad] = useState("");
  const [motivo, setMotivo] = useState<string>(MOVIMIENTOS.entrada.motivos[0]);
  const [pendienteAccion, startAccion] = useTransition();

  const abrirPanel = (siguiente: PanelAbierto) => {
    const nuevo = panel === siguiente ? null : siguiente;
    setPanel(nuevo);
    if (nuevo === "stock") {
      setTipo("entrada");
      setCantidad("");
      setMotivo(MOVIMIENTOS.entrada.motivos[0]);
    }
  };

  const elegirTipo = (t: TipoMov) => {
    setTipo(t);
    setCantidad("");
    setMotivo(MOVIMIENTOS[t].motivos[0]);
  };

  const mov = MOVIMIENTOS[tipo];
  const n = cantidad === "" ? null : Number(cantidad);
  const quedaran =
    n === null || !Number.isFinite(n)
      ? null
      : tipo === "entrada"
        ? p.stock + n
        : tipo === "salida"
          ? p.stock - n
          : n;
  const agotado = p.controlado && p.stock === 0;
  const tono = agotado
    ? "text-[var(--arm-danger)]"
    : pocos
      ? "text-[var(--arm-pend-soft-ink)]"
      : "text-[var(--arm-ink)]";

  return (
    <li className="px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-44 flex-1">
          <p className="text-base font-semibold text-[var(--arm-ink)]">
            {p.nombre}
            {p.activo && !p.visible && (
              <span className="ml-2 inline-block whitespace-nowrap rounded-full bg-[var(--arm-surface-muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--arm-muted)]">
                Oculto a clientes
              </span>
            )}
          </p>
          <p className="text-sm text-[var(--arm-muted)]">
            {p.marca || "Sin marca"} · {p.categoria} · <span className="font-mono text-xs">{p.id}</span>
          </p>
        </div>

        <div className="flex items-center gap-4">
          <div className="min-w-24 text-right sm:text-left">
            {p.controlado ? (
              <>
                <p className={`tabular-nums text-2xl font-bold leading-tight ${tono}`}>{p.stock}</p>
                <p className={`text-xs ${agotado || pocos ? `font-semibold ${tono}` : "text-[var(--arm-muted)]"}`}>
                  {agotado ? "Agotado" : pocos ? "Quedan pocos" : "disponibles"}
                </p>
                {p.apartado > 0 && <p className="text-xs text-[var(--arm-muted)]">+ {p.apartado} en pedidos</p>}
              </>
            ) : (
              <p className="text-xs text-[var(--arm-muted)]">Sin control de stock</p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {p.activo && p.controlado && (
              <button
                type="button"
                aria-expanded={panel === "stock"}
                onClick={() => abrirPanel("stock")}
                className={`${BOTON} ${
                  panel === "stock"
                    ? "border-[var(--arm-brand)] bg-[var(--arm-brand)] text-white"
                    : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                }`}
              >
                Cambiar stock
              </button>
            )}
            {p.activo ? (
              <button
                type="button"
                aria-expanded={panel === "mas"}
                aria-label={`Más opciones de ${p.nombre}`}
                onClick={() => abrirPanel("mas")}
                className={`${BOTON} border-transparent text-[var(--arm-muted)] hover:bg-[var(--arm-bg)]`}
              >
                Más ···
              </button>
            ) : (
              <button
                type="button"
                disabled={pendienteAccion}
                onClick={() =>
                  startAccion(async () => {
                    try {
                      avisar(await reactivar(p.id));
                    } catch (err) {
                      unstable_rethrow(err);
                      avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se guardó antes de repetir." });
                    }
                  })
                }
                className={`${BOTON} border-[var(--arm-control)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]`}
              >
                Reactivar
              </button>
            )}
          </div>
        </div>
      </div>

      {panel === "stock" && p.activo && p.controlado && (
        <div className="mt-3 space-y-3 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3.5">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de movimiento">
            {(Object.keys(MOVIMIENTOS) as TipoMov[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={tipo === m}
                onClick={() => elegirTipo(m)}
                className={`${BOTON} ${
                  tipo === m
                    ? "border-[var(--arm-brand)] bg-[var(--arm-brand)] text-white"
                    : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)]"
                }`}
              >
                {MOVIMIENTOS[m].boton}
              </button>
            ))}
          </div>

          <FormAccion
            accion={(fd) => moverStock(p.id, fd)}
            ocultos={{ tipo }}
            alExito={() => {
              setCantidad("");
              setPanel(null);
            }}
            className="space-y-3"
          >
            {({ pendiente }) => (
              <>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-sm font-medium text-[var(--arm-ink)]">
                    <span className="mb-1 block">{mov.pregunta}</span>
                    <input
                      name="cantidad"
                      type="number"
                      min={tipo === "ajuste" ? 0 : 1}
                      max={tipo === "salida" ? p.stock : undefined}
                      step={1}
                      required
                      value={cantidad}
                      onChange={(e) => setCantidad(e.target.value)}
                      className={`${CAMPO} tabular-nums w-36`}
                    />
                  </label>
                  {quedaran !== null && (
                    <p className={`pb-2.5 text-sm ${quedaran < 0 ? "font-semibold text-[var(--arm-danger)]" : "text-[var(--arm-ink)]"}`}>
                      {quedaran < 0 ? (
                        `Solo hay ${p.stock}.`
                      ) : (
                        <>
                          Quedarán <strong className="tabular-nums">{quedaran}</strong>
                        </>
                      )}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-[var(--arm-ink)]">Motivo</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {mov.motivos.map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={motivo === m}
                        onClick={() => setMotivo(m)}
                        className={`${BOTON} ${
                          motivo === m
                            ? "border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                            : "border-[var(--arm-control)] bg-white text-[var(--arm-ink)]"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                    <input
                      name="motivo"
                      value={motivo}
                      onChange={(e) => setMotivo(e.target.value)}
                      required={tipo !== "entrada"}
                      aria-label="Motivo del movimiento"
                      placeholder="u otro motivo"
                      className={`${CAMPO} min-w-52 flex-1 sm:flex-none sm:w-64`}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <BotonSubmit chico pendiente={pendiente} cargandoTexto="Guardando…">
                    {mov.confirmar}
                  </BotonSubmit>
                  <button
                    type="button"
                    onClick={() => setPanel(null)}
                    className={`${BOTON} border-transparent text-[var(--arm-muted)]`}
                  >
                    Cancelar
                  </button>
                </div>
              </>
            )}
          </FormAccion>
        </div>
      )}

      {panel === "mas" && (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3.5">
          {p.controlado ? (
            <FormAccion accion={(fd) => guardarStockMinimoPanel(p.id, fd)} className="flex flex-wrap items-end gap-2">
              {({ pendiente }) => (
                <>
                  <label className="text-sm font-medium text-[var(--arm-ink)]">
                    <span className="mb-1 block">Avisarme cuando queden (0 = avisar con 3)</span>
                    <input
                      name="stock_minimo"
                      type="number"
                      min={0}
                      step={1}
                      defaultValue={p.stockMinimo}
                      className={`${CAMPO} tabular-nums w-32`}
                    />
                  </label>
                  <BotonSubmit chico variante="secundario" pendiente={pendiente} cargandoTexto="…">
                    Guardar aviso
                  </BotonSubmit>
                </>
              )}
            </FormAccion>
          ) : (
            <span />
          )}

          <div className="flex flex-wrap gap-2">
            <FormAccion accion={() => mostrarAClientes(p.id, !p.visible)}>
              {({ pendiente }) => (
                <BotonSubmit chico variante="secundario" pendiente={pendiente} cargandoTexto="…">
                  {p.visible ? "Ocultar a clientes" : "Mostrar a clientes"}
                </BotonSubmit>
              )}
            </FormAccion>

            <FormAccion
              accion={() => descontinuar(p.id)}
              revision={{
                titulo: `Dejar de vender «${p.nombre}»`,
                filas: [
                  ["Producto", p.nombre],
                  ["Código", p.id],
                ],
                consecuencia: "Los pedidos anteriores se conservan y podrá reactivarlo si lo necesita.",
                confirmar: "Dejar de vender",
                peligroso: true,
              }}
            >
              {({ pendiente }) => (
                <BotonSubmit chico variante="peligro" pendiente={pendiente} cargandoTexto="…">
                  Dejar de vender
                </BotonSubmit>
              )}
            </FormAccion>
          </div>
        </div>
      )}
    </li>
  );
}
