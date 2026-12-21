import Link from "next/link";
import type { ProductoPublicoResumen } from "@/models/catalogo";

function formatearPrecio(moneda: string, monto: number): string {
  return `${moneda} ${monto.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function TarjetaProducto({
  slug,
  moneda,
  producto,
}: {
  slug: string;
  moneda: string;
  producto: ProductoPublicoResumen;
}) {
  const href = `/tienda/${encodeURIComponent(slug)}/p/${encodeURIComponent(producto.codigo)}`;
  const inicial = (producto.nombre.trim()[0] ?? "P").toUpperCase();

  return (
    <Link
      href={href}
      className="group flex flex-col overflow-hidden rounded-2xl border border-[var(--arm-border)] bg-[var(--arm-surface)] transition-colors hover:border-[var(--arm-brand)]"
    >
      <div className="relative aspect-square w-full overflow-hidden bg-[var(--arm-surface-muted)]">
        {producto.foto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/tienda/${encodeURIComponent(slug)}/foto/${producto.foto}`}
            alt={producto.nombre}
            width={400}
            height={400}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
        ) : (
          <div
            aria-hidden="true"
            className="grid h-full w-full place-items-center text-3xl font-semibold text-[var(--arm-muted)]"
          >
            {inicial}
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <p className="line-clamp-2 text-sm font-medium leading-snug text-[var(--arm-ink)]">{producto.nombre}</p>
        {producto.marca && <p className="truncate text-xs text-[var(--arm-muted)]">{producto.marca}</p>}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-1 pt-1">
          <span className="tabular-nums text-sm font-semibold text-[var(--arm-ink)]">
            {formatearPrecio(moneda, producto.precioBs)}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
              producto.disponible
                ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand)]"
                : "bg-neutral-200 text-neutral-700"
            }`}
          >
            {producto.disponible ? "Disponible" : "Agotado"}
          </span>
        </div>
      </div>
    </Link>
  );
}
