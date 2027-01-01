import Link from "next/link";

export function ExcelInventario() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a
        href="/api/panel/inventario"
        className="inline-flex min-h-11 lg:min-h-9 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm lg:text-xs font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
      >
        Exportar a Excel
      </a>
      <Link
        href="/panel/catalogo/importar"
        className="inline-flex min-h-11 lg:min-h-9 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm lg:text-xs font-medium text-[var(--arm-brand)] hover:bg-[var(--arm-bg)]"
      >
        Traer lista de Excel
      </Link>
    </div>
  );
}
