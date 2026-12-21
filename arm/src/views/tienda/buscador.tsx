import Link from "next/link";

export function Buscador({ slug, q = "" }: { slug: string; q?: string }) {
  const base = `/tienda/${encodeURIComponent(slug)}`;
  return (
    <form method="get" action={base} className="flex w-full gap-2">
      <input
        type="search"
        name="q"
        defaultValue={q}
        maxLength={60}
        aria-label="Buscar productos"
        placeholder="Buscar productos o marcas…"
        className="min-h-10 w-full rounded-xl border border-[var(--arm-border)] bg-[var(--arm-surface)] px-3.5 py-2 text-sm text-[var(--arm-ink)] placeholder:text-[var(--arm-muted)] focus:border-[var(--arm-brand)] focus:outline-none"
      />
      <button
        type="submit"
        className="min-h-10 shrink-0 cursor-pointer rounded-xl bg-[var(--arm-brand)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--arm-brand-hover)]"
      >
        Buscar
      </button>
      {q && (
        <Link
          href={base}
          className="inline-flex min-h-10 shrink-0 items-center rounded-xl border border-[var(--arm-border)] bg-[var(--arm-surface)] px-3 py-2 text-xs font-medium text-[var(--arm-muted)] hover:text-[var(--arm-ink)]"
        >
          Limpiar
        </Link>
      )}
    </form>
  );
}
