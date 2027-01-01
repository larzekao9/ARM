"use client";

import { useBs } from "@/views/panel/moneda";
import { useMemo, useState, type RefObject } from "react";
import { coincideBusqueda } from "@/views/panel/buscar";

export type ProductoOpcion = {
  id: string;
  nombre: string;
  precioBs: number;
  stock: number;
  controlado: boolean;
  fotoUrl?: string | null;
};

export type LineaProducto = {
  productoId: string;
  cantidad: number;
  cantidadTexto: string;
};

/**
 * Selector controlado de productos para venta de mostrador y pedido manual.
 * Empieza vacío; el buscador muestra hasta 8 productos como botones con foto, precio y stock.
 */
export function SelectorProductos({
  productos,
  lineas,
  alCambiar,
  buscadorRef,
}: {
  productos: ProductoOpcion[];
  lineas: LineaProducto[];
  alCambiar: (nuevas: LineaProducto[]) => void;
  buscadorRef?: RefObject<HTMLInputElement | null>;
}) {
  const bs = useBs();
  const [busqueda, setBusqueda] = useState("");
  const disponibles = useMemo(() => productos.filter((p) => !p.controlado || p.stock > 0), [productos]);
  const porId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);

  const resultados = useMemo(() => {
    const lista = busqueda.trim()
      ? disponibles.filter((p) => coincideBusqueda(busqueda, `${p.id} ${p.nombre}`))
      : disponibles;
    return lista.slice(0, 8);
  }, [disponibles, busqueda]);

  const subtotal = useMemo(
    () =>
      lineas.reduce((acc, l) => {
        const p = porId.get(l.productoId);
        return acc + (p ? p.precioBs * l.cantidad : 0);
      }, 0),
    [lineas, porId],
  );

  const agregarProducto = (p: ProductoOpcion) => {
    const existente = lineas.find((l) => l.productoId === p.id);
    const max = p.controlado ? p.stock : 9999;
    if (existente) {
      const nuevaCant = Math.min(max, existente.cantidad + 1);
      alCambiar(
        lineas.map((l) =>
          l.productoId === p.id ? { ...l, cantidad: nuevaCant, cantidadTexto: String(nuevaCant) } : l,
        ),
      );
      return;
    }
    alCambiar([...lineas, { productoId: p.id, cantidad: 1, cantidadTexto: "1" }]);
  };

  const cambiarCantidad = (productoId: string, delta: number) => {
    const prod = porId.get(productoId);
    const max = prod?.controlado ? Math.max(1, prod.stock) : 9999;
    alCambiar(
      lineas.map((l) => {
        if (l.productoId !== productoId) return l;
        const n = Math.max(1, Math.min(max, l.cantidad + delta));
        return { ...l, cantidad: n, cantidadTexto: String(n) };
      }),
    );
  };

  const escribirCantidad = (productoId: string, texto: string) => {
    const soloDigitos = texto.replace(/[^\d]/g, "");
    const prod = porId.get(productoId);
    const max = prod?.controlado ? Math.max(1, prod.stock) : 9999;
    alCambiar(
      lineas.map((l) => {
        if (l.productoId !== productoId) return l;
        if (soloDigitos === "") {
          return { ...l, cantidadTexto: "" };
        }
        const n = Math.max(1, Math.min(max, Math.floor(Number(soloDigitos))));
        return { ...l, cantidad: n, cantidadTexto: soloDigitos };
      }),
    );
  };

  const normalizarCantidad = (productoId: string) => {
    const prod = porId.get(productoId);
    const max = prod?.controlado ? Math.max(1, prod.stock) : 9999;
    alCambiar(
      lineas.map((l) => {
        if (l.productoId !== productoId) return l;
        const parsed = Math.floor(Number(l.cantidadTexto));
        const n = Number.isFinite(parsed) && parsed >= 1 ? Math.min(max, parsed) : l.cantidad;
        return { ...l, cantidad: n, cantidadTexto: String(n) };
      }),
    );
  };

  const quitar = (productoId: string) => {
    alCambiar(lineas.filter((l) => l.productoId !== productoId));
  };

  if (disponibles.length === 0) {
    return (
      <p className="rounded-xl bg-[var(--arm-pend-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--arm-pend-soft-ink)]">
        No hay productos activos con stock disponible.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-[var(--arm-ink)]">Buscar producto para agregar</span>
          <input
            ref={buscadorRef}
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault(); // está dentro del formulario de cobro: sin esto, Enter registra la venta
              if (busqueda.trim() && resultados.length === 1) agregarProducto(resultados[0]);
            }}
            placeholder="Escriba nombre o código…"
            className="min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3.5 py-2 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          />
        </label>

        {resultados.length === 0 ? (
          <p className="text-sm text-[var(--arm-muted)]">No hay productos que coincidan con «{busqueda}».</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {resultados.map((p) => {
              const enLista = lineas.find((l) => l.productoId === p.id);
              const alLimite = Boolean(p.controlado && enLista && enLista.cantidad >= p.stock);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={alLimite}
                  onClick={() => agregarProducto(p)}
                  className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-[var(--arm-border)] bg-white p-2.5 text-left transition-colors hover:border-[var(--arm-brand)] hover:bg-[var(--arm-brand-soft)]/40 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {p.fotoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.fotoUrl}
                      alt={p.nombre}
                      className="h-11 w-11 shrink-0 rounded-lg border border-[var(--arm-border)] object-cover"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--arm-bg)] text-xs font-semibold text-[var(--arm-muted)]"
                    >
                      {p.nombre.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[var(--arm-ink)]">{p.nombre}</p>
                    <p className="text-xs text-[var(--arm-muted)]">
                      <span className="tabular-nums font-semibold text-[var(--arm-ink)]">{bs(p.precioBs)}</span>
                      {p.controlado ? ` · Stock ${p.stock}` : ""}
                      {enLista ? ` · Elegido: ${enLista.cantidad}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-[var(--arm-brand-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--arm-brand-soft-ink)]">
                    +1
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Productos seleccionados */}
      {lineas.length > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] p-3">
          <p className="text-sm font-semibold text-[var(--arm-ink)]">
            Productos elegidos ({lineas.reduce((s, l) => s + l.cantidad, 0)})
          </p>
          <ul className="space-y-2">
            {lineas.map((l) => {
              const prod = porId.get(l.productoId);
              if (!prod) return null;
              const max = prod.controlado ? Math.max(1, prod.stock) : 9999;
              return (
                <li
                  key={l.productoId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--arm-border)] bg-white p-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[var(--arm-ink)]">{prod.nombre}</p>
                    <p className="text-xs text-[var(--arm-muted)] tabular-nums">
                      {bs(prod.precioBs)} c/u · Subtotal {bs(prod.precioBs * l.cantidad)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={`Restar uno de ${prod.nombre}`}
                      disabled={l.cantidad <= 1}
                      onClick={() => cambiarCantidad(l.productoId, -1)}
                      className="min-h-11 min-w-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white text-lg font-semibold text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:opacity-40"
                    >
                      −
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`Cantidad de ${prod.nombre}`}
                      value={l.cantidadTexto}
                      onChange={(e) => escribirCantidad(l.productoId, e.target.value)}
                      onBlur={() => normalizarCantidad(l.productoId)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        e.currentTarget.blur();
                      }}
                      className="min-h-11 w-16 rounded-lg border border-[var(--arm-control)] bg-white px-2 text-center text-base font-semibold tabular-nums text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
                    />
                    <button
                      type="button"
                      aria-label={`Sumar uno de ${prod.nombre}`}
                      disabled={l.cantidad >= max}
                      onClick={() => cambiarCantidad(l.productoId, 1)}
                      className="min-h-11 min-w-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white text-lg font-semibold text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:opacity-40"
                    >
                      +
                    </button>
                    <button
                      type="button"
                      onClick={() => quitar(l.productoId)}
                      aria-label={`Quitar ${prod.nombre}`}
                      className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-3 text-sm font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
                    >
                      Quitar
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between border-t border-[var(--arm-border)] pt-2">
            <span className="text-sm text-[var(--arm-muted)]">Subtotal estimado</span>
            <strong className="text-lg font-bold tabular-nums text-[var(--arm-ink)]">{bs(subtotal)}</strong>
          </div>
        </div>
      )}
    </div>
  );
}
