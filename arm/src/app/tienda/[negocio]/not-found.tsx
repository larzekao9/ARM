export default function TiendaNoEncontrada() {
  return (
    <main className="mx-auto flex flex-1 max-w-lg flex-col items-center justify-center px-6 py-16 text-center">
      <p className="font-mono text-xs font-semibold uppercase tracking-widest text-[var(--arm-muted)]">404</p>
      <h1 className="mt-2 text-2xl font-semibold text-[var(--arm-ink)]">Página no encontrada</h1>
      <p className="mt-2 text-sm text-[var(--arm-muted)]">
        Este enlace no está disponible o el producto ya no forma parte del catálogo.
      </p>
    </main>
  );
}
