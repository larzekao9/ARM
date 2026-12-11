"use client";

import { useState } from "react";

export type ProductoOpcion = {
  id: string;
  nombre: string;
  precioBs: number;
  stock: number;
  controlado: boolean;
};

type Linea = { key: number; productoId: string; cantidad: number };

/**
 * Selector dinámico de productos y cantidades para formularios de venta de mostrador y pedido manual.
 * El subtotal mostrado es solo orientativo: el servidor siempre recalcula los montos desde el catálogo.
 */
export function SelectorProductos({ productos }: { productos: ProductoOpcion[] }) {
  const disponibles = productos.filter((p) => !p.controlado || p.stock > 0);
  const [lineas, setLineas] = useState<Linea[]>([{ key: 1, productoId: disponibles[0]?.id ?? "", cantidad: 1 }]);
  const [sigKey, setSigKey] = useState(2);

  const porId = new Map(productos.map((p) => [p.id, p]));
  const subtotal = lineas.reduce((acc, l) => {
    const p = porId.get(l.productoId);
    return acc + (p ? p.precioBs * (Number.isFinite(l.cantidad) && l.cantidad > 0 ? l.cantidad : 0) : 0);
  }, 0);

  const agregar = () => {
    setLineas((prev) => [...prev, { key: sigKey, productoId: disponibles[0]?.id ?? "", cantidad: 1 }]);
    setSigKey((k) => k + 1);
  };

  const quitar = (key: number) => {
    setLineas((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  };

  const actualizar = (key: number, patch: Partial<Linea>) => {
    setLineas((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  if (disponibles.length === 0) {
    return <p className="text-xs text-amber-800">No hay productos activos con stock disponible.</p>;
  }

  return (
    <div className="space-y-2">
      <div className="space-y-2">
        {lineas.map((l) => {
          const prod = porId.get(l.productoId);
          return (
            <div key={l.key} className="flex flex-wrap items-center gap-2">
              <select
                name="productoId"
                value={l.productoId}
                onChange={(e) => actualizar(l.key, { productoId: e.target.value })}
                required
                className="min-w-56 flex-1 rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none"
              >
                {disponibles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre} ({p.id}) · Bs {p.precioBs.toFixed(2)}
                    {p.controlado ? ` · stock ${p.stock}` : ""}
                  </option>
                ))}
              </select>
              <input
                name="cantidad"
                type="number"
                min={1}
                max={prod?.controlado ? Math.max(1, prod.stock) : 9999}
                value={l.cantidad}
                onChange={(e) => actualizar(l.key, { cantidad: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                required
                aria-label="Cantidad"
                className="w-24 rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm tabular-nums text-[#111917] focus:border-[#0b5d4b] focus:outline-none"
              />
              {lineas.length > 1 && (
                <button
                  type="button"
                  onClick={() => quitar(l.key)}
                  className="rounded-lg border border-[var(--arm-border)] bg-white px-2.5 py-2 text-xs text-neutral-600 hover:bg-red-50 hover:text-red-700"
                >
                  Quitar
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={agregar}
          className="rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-xs font-medium text-[#0b5d4b] hover:bg-[#eef1ef]"
        >
          + Agregar otro producto
        </button>
        <p className="text-xs text-[var(--arm-muted)]">
          Subtotal estimado: <strong className="text-sm tabular-nums text-[#111917]">Bs {subtotal.toFixed(2)}</strong>
        </p>
      </div>
    </div>
  );
}
