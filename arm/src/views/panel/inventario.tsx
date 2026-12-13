"use client";

import { useState } from "react";
import { descontinuar, guardarStockMinimoPanel, mostrarAClientes, moverStock, reactivar } from "../../controllers/panel";
import { BotonSubmit } from "./controles";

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

type Modo = "entrada" | "salida" | "ajuste" | "mas" | null;

const MOVIMIENTOS = {
  entrada: { boton: "+ Llegó", pregunta: "¿Cuántas unidades llegaron?", confirmar: "Sumar al stock", motivos: ["Compra a proveedor", "Devolución de cliente"] },
  salida: { boton: "− Salió", pregunta: "¿Cuántas unidades salieron?", confirmar: "Restar del stock", motivos: ["Venta en tienda", "Producto dañado", "Devuelto al proveedor"] },
  ajuste: { boton: "Contar", pregunta: "¿Cuántas unidades hay en realidad?", confirmar: "Guardar conteo", motivos: ["Conteo físico", "Corrección de error"] },
} as const;

const campo = "min-h-9 rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-sm text-[#111917]";
const boton = "min-h-9 cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors";

export function FilaProducto({ p, pocos }: { p: ProductoInventario; pocos: boolean }) {
  const [modo, setModo] = useState<Modo>(null);
  const [cantidad, setCantidad] = useState("");
  const [motivo, setMotivo] = useState("");

  const abrir = (m: Modo) => {
    setModo(modo === m ? null : m);
    setCantidad("");
    setMotivo(m && m !== "mas" ? MOVIMIENTOS[m].motivos[0] : "");
  };

  const mov = modo && modo !== "mas" ? MOVIMIENTOS[modo] : null;
  const n = cantidad === "" ? null : Number(cantidad);
  const quedaran = n === null ? null : modo === "entrada" ? p.stock + n : modo === "salida" ? p.stock - n : n;
  const agotado = p.controlado && p.stock === 0;
  const tono = agotado ? "text-red-700" : pocos ? "text-amber-700" : "text-[#111917]";

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-52 flex-1">
          <p className="font-medium text-[#111917]">
            {p.nombre}
            {p.activo && !p.visible && <span className="ml-2 inline-block whitespace-nowrap rounded-full bg-neutral-200 px-2 py-0.5 text-[11px] font-medium text-neutral-700">Oculto a clientes</span>}
          </p>
          <p className="text-xs text-[var(--arm-muted)]">
            {p.marca || "Sin marca"} · {p.categoria} · <span className="font-mono">{p.id}</span>
          </p>
        </div>

        <div className="w-32">
          {p.controlado ? (
            <>
              <p className={`tabular-nums text-xl font-semibold leading-tight ${tono}`}>{p.stock}</p>
              <p className={`text-xs ${agotado || pocos ? `font-medium ${tono}` : "text-[var(--arm-muted)]"}`}>{agotado ? "Agotado" : pocos ? "Quedan pocos" : "disponibles"}</p>
              {p.apartado > 0 && <p className="text-xs text-[var(--arm-muted)]">+ {p.apartado} en pedidos</p>}
            </>
          ) : (
            <p className="text-xs text-[var(--arm-muted)]">No se cuenta stock</p>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {p.activo && p.controlado &&
            (Object.keys(MOVIMIENTOS) as Array<keyof typeof MOVIMIENTOS>).map((m) => (
              <button
                key={m}
                type="button"
                aria-expanded={modo === m}
                onClick={() => abrir(m)}
                className={`${boton} ${modo === m ? "border-[#0b5d4b] bg-[#0b5d4b] text-white" : "border-[var(--arm-border)] bg-white text-[#111917] hover:bg-[#f0f3f1]"}`}
              >
                {MOVIMIENTOS[m].boton}
              </button>
            ))}
          {p.activo ? (
            <button type="button" aria-expanded={modo === "mas"} aria-label={`Más opciones de ${p.nombre}`} onClick={() => abrir("mas")} className={`${boton} border-transparent text-[var(--arm-muted)] hover:bg-[#f0f3f1]`}>
              Más ···
            </button>
          ) : (
            <form action={reactivar.bind(null, p.id)}>
              <BotonSubmit chico variante="secundario" cargandoTexto="…">Reactivar</BotonSubmit>
            </form>
          )}
        </div>
      </div>

      {mov && (
        <form action={moverStock.bind(null, p.id)} className="mt-3 space-y-3 rounded-xl bg-[#f6f8f7] p-3">
          <input type="hidden" name="tipo" value={modo ?? ""} />
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium text-[#2c3834]">
              <span className="mb-1 block">{mov.pregunta}</span>
              <input name="cantidad" type="number" min={modo === "ajuste" ? 0 : 1} max={modo === "salida" ? p.stock : undefined} step={1} required autoFocus value={cantidad} onChange={(e) => setCantidad(e.target.value)} className={`${campo} tabular-nums w-32`} />
            </label>
            {quedaran !== null && (
              <p className={`pb-2 text-sm ${quedaran < 0 ? "font-medium text-red-700" : "text-[#2c3834]"}`}>
                {quedaran < 0 ? `Solo hay ${p.stock}.` : <>Quedarán <strong className="tabular-nums">{quedaran}</strong></>}
              </p>
            )}
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-[#2c3834]">Motivo</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {mov.motivos.map((m) => (
                <button key={m} type="button" aria-pressed={motivo === m} onClick={() => setMotivo(m)} className={`${boton} ${motivo === m ? "border-[#0b5d4b] bg-[#e6f3ef] text-[#0b5d4b]" : "border-[var(--arm-border)] bg-white text-[#2c3834]"}`}>
                  {m}
                </button>
              ))}
              <input name="motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} required={modo !== "entrada"} aria-label="Motivo del movimiento" placeholder="u otro motivo" className={`${campo} w-56`} />
            </div>
          </div>
          <div className="flex gap-2">
            <BotonSubmit chico cargandoTexto="Guardando…">{mov.confirmar}</BotonSubmit>
            <button type="button" onClick={() => abrir(null)} className={`${boton} border-transparent text-[var(--arm-muted)]`}>Cancelar</button>
          </div>
        </form>
      )}

      {modo === "mas" && (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 rounded-xl bg-[#f6f8f7] p-3">
          {p.controlado ? (
            <form action={guardarStockMinimoPanel.bind(null, p.id)} className="flex items-end gap-2">
              <label className="text-xs font-medium text-[#2c3834]">
                <span className="mb-1 block">Avisarme cuando queden (0 = avisar con 3)</span>
                <input name="stock_minimo" type="number" min={0} step={1} defaultValue={p.stockMinimo} className={`${campo} tabular-nums w-32`} />
              </label>
              <BotonSubmit chico variante="secundario" cargandoTexto="…">Guardar aviso</BotonSubmit>
            </form>
          ) : (
            <span />
          )}
          <form action={mostrarAClientes.bind(null, p.id, !p.visible)}>
            <BotonSubmit chico variante="secundario" cargandoTexto="…">{p.visible ? "Ocultar a clientes" : "Mostrar a clientes"}</BotonSubmit>
          </form>
          <form action={descontinuar.bind(null, p.id)}>
            <BotonSubmit chico variante="peligro" cargandoTexto="…" confirmar={`¿Dejar de vender "${p.nombre}"? Los pedidos anteriores se conservan.`}>
              Dejar de vender
            </BotonSubmit>
          </form>
        </div>
      )}
    </li>
  );
}
