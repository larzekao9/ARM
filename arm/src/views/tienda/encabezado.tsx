import Link from "next/link";
import type { CategoriaPublica } from "@/models/catalogo";
import type { NegocioVista } from "@/controllers/tienda";
import { Buscador } from "./buscador";

export function Encabezado({
  negocio,
  categorias,
  categoriaActiva,
  q = "",
}: {
  negocio: NegocioVista;
  categorias: CategoriaPublica[];
  categoriaActiva?: string;
  q?: string;
}) {
  const base = `/tienda/${encodeURIComponent(negocio.slug)}`;
  return (
    <header className="border-b border-[var(--arm-border)] bg-[var(--arm-surface)]">
      <div className="mx-auto max-w-6xl space-y-3 px-4 py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href={base} className="text-lg font-semibold tracking-tight text-[var(--arm-ink)] hover:text-[var(--arm-brand)]">
            {negocio.nombre}
          </Link>
          <div className="w-full sm:max-w-md">
            <Buscador slug={negocio.slug} q={q} />
          </div>
        </div>

        {categorias.length > 0 && (
          <nav aria-label="Categorías" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            <Link
              href={base}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                !categoriaActiva
                  ? "bg-[var(--arm-brand)] text-white"
                  : "border border-[var(--arm-border)] bg-[var(--arm-surface)] text-[var(--arm-ink)] hover:bg-[var(--arm-surface-muted)]"
              }`}
            >
              Todo
            </Link>
            {categorias.map((c) => {
              const activa = categoriaActiva === c.slugUrl;
              return (
                <Link
                  key={c.slugUrl}
                  href={`${base}/c/${encodeURIComponent(c.slugUrl)}`}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    activa
                      ? "bg-[var(--arm-brand)] text-white"
                      : "border border-[var(--arm-border)] bg-[var(--arm-surface)] text-[var(--arm-ink)] hover:bg-[var(--arm-surface-muted)]"
                  }`}
                >
                  {c.nombre}
                  <span className={`tabular-nums ml-1.5 ${activa ? "text-white/80" : "text-[var(--arm-muted)]"}`}>
                    {c.total}
                  </span>
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </header>
  );
}
