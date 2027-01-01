import Link from "next/link";

export default function NotFound() {
  return (
    <div className="panel-arm flex min-h-dvh flex-col items-center justify-center bg-[var(--arm-bg)] px-4 py-12 text-center text-[var(--arm-ink)]">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--arm-border)] bg-white p-6">
        <p className="text-sm font-semibold text-[var(--arm-muted)]">Página no encontrada</p>
        <h1 className="text-2xl font-bold text-[var(--arm-ink)]">No encontramos esta dirección</h1>
        <p className="text-sm text-[var(--arm-muted)]">
          Es posible que el enlace esté incompleto o que el pedido ya no exista en este negocio.
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <Link
            href="/panel"
            className="inline-flex min-h-11 items-center rounded-lg bg-[var(--arm-brand)] px-5 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            Ir a Hoy
          </Link>
        </div>
      </div>
    </div>
  );
}
