import type { NegocioVista } from "@/controllers/tienda";

export function Pie({ negocio }: { negocio: NegocioVista }) {
  return (
    <footer className="mt-auto border-t border-[var(--arm-border)] bg-[var(--arm-surface)]">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-[var(--arm-muted)] sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-semibold text-[var(--arm-ink)]">{negocio.nombre}</p>
          {negocio.horarioTexto && <p>Horario: {negocio.horarioTexto}</p>}
          {negocio.direccion && <p>Dirección: {negocio.direccion}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {negocio.mapaLink && (
            <a
              href={negocio.mapaLink}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[var(--arm-brand)] hover:underline"
            >
              Ver ubicación en mapa
            </a>
          )}
          {negocio.whatsapp && (
            <a
              href={`https://wa.me/${negocio.whatsapp.replace(/\D/g, "")}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-emerald-700 hover:underline"
            >
              WhatsApp de la tienda
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}
