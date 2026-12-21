import Link from "next/link";
import { enlaceWhatsApp, type NegocioVista, type ProductoPublicoConOferta } from "@/controllers/tienda";

function formatearPrecio(moneda: string, monto: number): string {
  return `${moneda} ${monto.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function hastaTexto(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `hasta el ${dd}/${mm}`;
}

export function FichaProducto({ negocio, producto }: { negocio: NegocioVista; producto: ProductoPublicoConOferta }) {
  const base = `/tienda/${encodeURIComponent(negocio.slug)}`;
  const inicial = (producto.nombre.trim()[0] ?? "P").toUpperCase();
  const atributos = Object.entries(producto.atributos);
  const waHref = enlaceWhatsApp(negocio.whatsapp, producto.codigo);
  const oferta = producto.oferta ?? null;

  return (
    <article className="space-y-6">
      <nav aria-label="Ubicación" className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--arm-muted)]">
        <Link href={base} className="hover:text-[var(--arm-brand)] hover:underline">
          {negocio.nombre}
        </Link>
        <span aria-hidden="true">/</span>
        <Link
          href={`${base}/c/${encodeURIComponent(producto.categoriaSlugUrl)}`}
          className="hover:text-[var(--arm-brand)] hover:underline"
        >
          {producto.categoria}
        </Link>
        <span aria-hidden="true">/</span>
        <span className="font-mono text-[var(--arm-ink)]">{producto.codigo}</span>
      </nav>

      <div className="grid gap-6 md:grid-cols-2 md:items-start">
        {/* Galería (scroll-snap, sin librería) */}
        <div className="space-y-2">
          {producto.fotos.length > 0 ? (
            <>
              <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto rounded-2xl border border-[var(--arm-border)] bg-[var(--arm-surface)]">
                {producto.fotos.map((f, i) => (
                  <div key={f.archivo} className="aspect-square w-full shrink-0 snap-center bg-[var(--arm-surface-muted)]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`${base}/foto/${f.archivo}`}
                      alt={f.alt || producto.nombre}
                      width={640}
                      height={640}
                      loading={i === 0 ? "eager" : "lazy"}
                      className="h-full w-full object-cover"
                    />
                  </div>
                ))}
              </div>
              {producto.fotos.length > 1 && (
                <p className="text-center text-xs text-[var(--arm-muted)]">
                  Deslice para ver las {producto.fotos.length} fotos
                </p>
              )}
            </>
          ) : (
            <div
              aria-hidden="true"
              className="grid aspect-square w-full place-items-center rounded-2xl border border-[var(--arm-border)] bg-[var(--arm-surface-muted)] text-6xl font-semibold text-[var(--arm-muted)]"
            >
              {inicial}
            </div>
          )}
        </div>

        {/* Datos y acción */}
        <div className="space-y-5 rounded-2xl border border-[var(--arm-border)] bg-[var(--arm-surface)] p-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-[var(--arm-surface-muted)] px-2 py-0.5 font-mono text-xs text-[var(--arm-muted)]">
                {producto.codigo}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  producto.disponible
                    ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand)]"
                    : "bg-neutral-200 text-neutral-700"
                }`}
              >
                {producto.disponible ? "Disponible" : "Agotado"}
              </span>
            </div>
            <h1 className="text-xl font-semibold leading-tight text-[var(--arm-ink)] sm:text-2xl">{producto.nombre}</h1>
            {producto.marca && <p className="text-sm text-[var(--arm-muted)]">{producto.marca}</p>}
          </div>

          <div className="space-y-1">
            {oferta && oferta.precio_oferta_bs != null ? (
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="tabular-nums text-base text-[var(--arm-muted)] line-through">
                  {formatearPrecio(negocio.moneda, producto.precioBs)}
                </span>
                <span className="tabular-nums text-2xl font-bold text-[var(--arm-brand)]">
                  {formatearPrecio(negocio.moneda, oferta.precio_oferta_bs)}
                </span>
              </div>
            ) : (
              <p className="tabular-nums text-2xl font-bold text-[var(--arm-ink)]">
                {formatearPrecio(negocio.moneda, producto.precioBs)}
              </p>
            )}
            {oferta && (
              <p className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-amber-600 px-2.5 py-0.5 font-semibold text-white">
                  {oferta.etiqueta}
                </span>
                {oferta.termina && (
                  <span className="text-[var(--arm-muted)]">{hastaTexto(oferta.termina)}</span>
                )}
              </p>
            )}
          </div>

          <div>
            {producto.disponible ? (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 sm:w-auto sm:min-w-60"
              >
                Pedir por WhatsApp
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex min-h-12 w-full cursor-not-allowed items-center justify-center rounded-xl bg-neutral-200 px-5 py-3 text-sm font-semibold text-neutral-600 sm:w-auto sm:min-w-60"
              >
                Agotado
              </button>
            )}
          </div>

          {producto.descripcion && (
            <div className="space-y-1.5 border-t border-[var(--arm-border)] pt-4">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--arm-muted)]">Descripción</h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--arm-ink)]">{producto.descripcion}</p>
            </div>
          )}

          {atributos.length > 0 && (
            <div className="space-y-2 border-t border-[var(--arm-border)] pt-4">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--arm-muted)]">Especificaciones</h2>
              <table className="w-full text-left text-sm">
                <tbody className="divide-y divide-[var(--arm-border)]">
                  {atributos.map(([clave, valor]) => (
                    <tr key={clave}>
                      <th className="py-2 pr-3 font-medium capitalize text-[var(--arm-muted)]">{clave}</th>
                      <td className="py-2 text-[var(--arm-ink)]">{valor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {producto.variantes.length > 0 && (
            <div className="space-y-2 border-t border-[var(--arm-border)] pt-4">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--arm-muted)]">Opciones</h2>
              <ul className="divide-y divide-[var(--arm-border)] rounded-xl border border-[var(--arm-border)]">
                {producto.variantes.map((v) => (
                  <li key={v.nombre} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                    <div>
                      <p className="font-medium text-[var(--arm-ink)]">{v.nombre}</p>
                      <p className="tabular-nums text-xs text-[var(--arm-muted)]">
                        {formatearPrecio(negocio.moneda, v.precioBs)}
                      </p>
                    </div>
                    {v.disponible ? (
                      <a
                        href={enlaceWhatsApp(negocio.whatsapp, producto.codigo, v.nombre)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                      >
                        Pedir
                      </a>
                    ) : (
                      <span className="rounded-full bg-neutral-200 px-2.5 py-0.5 text-xs font-medium text-neutral-700">
                        Agotado
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
