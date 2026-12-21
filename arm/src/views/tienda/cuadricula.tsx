import Link from "next/link";
import type { ProductoPublicoResumen } from "@/models/catalogo";
import { TarjetaProducto } from "./tarjeta-producto";

export function Cuadricula({
  slug,
  moneda,
  productos,
  pagina,
  totalPaginas,
  urlPagina,
  mensajeVacio = "No hay productos para mostrar.",
}: {
  slug: string;
  moneda: string;
  productos: ProductoPublicoResumen[];
  pagina: number;
  totalPaginas: number;
  urlPagina: (p: number) => string;
  mensajeVacio?: string;
}) {
  if (productos.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--arm-border)] bg-[var(--arm-surface)] p-10 text-center">
        <p className="text-sm font-medium text-[var(--arm-ink)]">{mensajeVacio}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4">
        {productos.map((p) => (
          <TarjetaProducto key={p.codigo} slug={slug} moneda={moneda} producto={p} />
        ))}
      </div>

      {totalPaginas > 1 && (
        <nav aria-label="Paginación" className="flex items-center justify-between gap-3 pt-2 text-sm">
          <div>
            {pagina > 1 && (
              <Link
                href={urlPagina(pagina - 1)}
                className="inline-flex min-h-10 items-center rounded-xl border border-[var(--arm-border)] bg-[var(--arm-surface)] px-3.5 py-2 font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-surface-muted)]"
              >
                ← Anterior
              </Link>
            )}
          </div>
          <span className="tabular-nums text-xs text-[var(--arm-muted)]">
            Página {pagina} de {totalPaginas}
          </span>
          <div>
            {pagina < totalPaginas && (
              <Link
                href={urlPagina(pagina + 1)}
                className="inline-flex min-h-10 items-center rounded-xl border border-[var(--arm-border)] bg-[var(--arm-surface)] px-3.5 py-2 font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-surface-muted)]"
              >
                Siguiente →
              </Link>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
