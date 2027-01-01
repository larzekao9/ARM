import Link from "next/link";
import { Suspense } from "react";
import { infoCatalogoPanel, productosActivosCatalogo } from "@/controllers/consultas";
import { MAX_FOTOS_POR_PRODUCTO, fotosDeProductos } from "@/models/catalogo";
import { hayControlDeStock } from "@/models/datos";
import { coincideBusqueda } from "@/views/panel/buscar";
import {
  FormCrearProducto,
  FormEditarProducto,
  FormFijarFotoPrincipal,
  FormMostrarAClientes,
  FormQuitarFoto,
  FormSubirFoto,
} from "@/views/panel/formularios/producto";
import { SubirFotosLote } from "@/views/panel/fotos-lote";
import { MarcoPanel, bs, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Catálogo y precios · ARM" };
type Props = { searchParams: Promise<{ q?: string; cat?: string; pag?: string; sinFoto?: string; duplicar?: string; nuevo?: string }> };

export default function Catalogo(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando catálogo…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const POR_PAGINA = 30;

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("catalogo");
  const { q = "", cat = "", pag, sinFoto, duplicar, nuevo } = await searchParams;
  const soloSinFoto = sinFoto === "1";
  const [todos, info] = await Promise.all([
    productosActivosCatalogo(s.tenantId),
    infoCatalogoPanel(s.tenantId),
  ]);
  const fotos = await fotosDeProductos(
    s.tenantId,
    todos.map((p) => p.id),
  );

  const visiblesSinFoto = todos.filter((p) => p.visibleClientes && (fotos.get(p.id)?.length ?? 0) === 0).length;
  const conteoCat = new Map<string, number>();
  for (const p of todos) conteoCat.set(p.categoria, (conteoCat.get(p.categoria) ?? 0) + 1);
  const categorias = [...conteoCat.keys()].sort((a, b) => a.localeCompare(b, "es"));
  const categoriasPopulares = [...conteoCat.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"))
    .map(([c]) => c);
  const baseDuplicar = duplicar ? todos.find((p) => p.id === duplicar) : undefined;
  const sinProductos = todos.length === 0;
  const abrirAlta = Boolean(baseDuplicar) || nuevo === "1" || sinProductos;
  const mostrarLimitePlan = info.maxProductos > 0 && todos.length / info.maxProductos >= 0.8;
  const filtrados = todos.filter(
    (p) =>
      (!cat || p.categoria === cat) &&
      (!soloSinFoto || (p.visibleClientes && (fotos.get(p.id)?.length ?? 0) === 0)) &&
      coincideBusqueda(q, `${p.id} ${p.nombre} ${p.marca} ${p.categoria}`),
  );
  const pagina = Math.max(1, Math.floor(Number(pag)) || 1);
  const filas = filtrados.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const urlFoto = (ref: string) => `/api/publico/fotos/${s.tenantId}/${ref.split("/").pop()}`;
  const urlLista = (p: number, sf = soloSinFoto) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (cat) params.set("cat", cat);
    if (sf) params.set("sinFoto", "1");
    if (p > 1) params.set("pag", String(p));
    const qs = params.toString();
    return `/panel/catalogo${qs ? `?${qs}` : ""}`;
  };

  return (
    <MarcoPanel
      activa="catalogo"
      sesion={s}
      titulo="Catálogo y precios"
      subtitulo={
        <>
          Agregue productos o ajuste precios y fotos. Un cambio de precio aplica solo a pedidos nuevos. También puede{" "}
          <Link className="font-medium text-[var(--arm-brand)] underline" href="/panel/catalogo/importar">
            traer su lista de Excel
          </Link>{" "}
          o ir a{" "}
          <Link className="font-medium text-[var(--arm-brand)] underline" href="/panel/inventario">
            Inventario
          </Link>
          .
        </>
      }
    >
      {/* Aviso informativo de límite del plan desde 80 % (nunca bloquea) */}
      {mostrarLimitePlan && (
        <div
          role="status"
          className="rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] px-4 py-2.5 text-sm font-medium text-[var(--arm-pend-soft-ink)]"
        >
          <span className="tabular-nums">
            {todos.length} de {info.maxProductos} productos de su plan.
          </span>
        </div>
      )}

      {/* Catálogo vacío: invitación clara sin filtros ni aviso engañoso de fotos */}
      {sinProductos && (
        <section className="space-y-3 rounded-xl border border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] p-5 text-[var(--arm-brand-soft-ink)]">
          <h2 className="text-base font-semibold">Agregue su primer producto</h2>
          <p className="text-sm">
            Puede cargar uno a mano abajo o subir toda su lista desde Excel en segundos.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href="#nuevo-producto"
              className="inline-flex min-h-11 items-center rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)]"
            >
              Agregue su primer producto
            </a>
            <Link
              href="/panel/catalogo/importar"
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-semibold text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            >
              Traer mi lista de Excel
            </Link>
          </div>
        </section>
      )}

      {/* Alta rápida */}
      <details id="nuevo-producto" open={abrirAlta} className="rounded-xl border border-[var(--arm-border)] bg-white">
        <summary className="flex min-h-12 cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
          <span>{baseDuplicar ? `+ Duplicando «${baseDuplicar.nombre}»` : "+ Agregar producto nuevo"}</span>
          <span className="text-sm font-normal text-[var(--arm-muted)]">Disponible al instante</span>
        </summary>
        <div className="border-t border-[var(--arm-border)] bg-[var(--arm-bg)]/50 p-4">
          <FormCrearProducto
            key={baseDuplicar ? `dup-${baseDuplicar.id}` : "nuevo"}
            categorias={categorias}
            categoriasPopulares={categoriasPopulares}
            controlaStock={info.controlaStock}
            inicial={
              baseDuplicar
                ? {
                    nombre: baseDuplicar.nombre,
                    precioBs: baseDuplicar.precioBs,
                    categoria: baseDuplicar.categoria,
                    marca: baseDuplicar.marca,
                    descripcion: baseDuplicar.descripcion,
                    stockMinimo: baseDuplicar.stockMinimo,
                    mayoreoDesdeUnidades: baseDuplicar.mayoreoDesdeUnidades,
                    visibleClientes: baseDuplicar.visibleClientes,
                  }
                : undefined
            }
          />
        </div>
      </details>

      {/* Muchas fotos a la vez (solo si ya hay productos) */}
      {!sinProductos && (
        <details id="subir-fotos" className="rounded-xl border border-[var(--arm-border)] bg-white">
          <summary className="flex min-h-12 cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-base font-semibold text-[var(--arm-ink)] select-none">
            <span>Subir varias fotos a la vez</span>
            <span className="tabular-nums text-sm font-normal text-[var(--arm-muted)]">
              {visiblesSinFoto === 0
                ? "Todos los productos visibles tienen foto"
                : `${visiblesSinFoto} ${visiblesSinFoto === 1 ? "producto visible sin foto" : "productos visibles sin foto"}`}
            </span>
          </summary>
          <SubirFotosLote
            productos={todos.map((p) => ({
              id: p.id,
              nombre: p.nombre,
              marca: p.marca,
              categoria: p.categoria,
            }))}
          />
        </details>
      )}

      {/* Buscador y filtros (solo si ya hay productos) */}
      {!sinProductos && (
      <form method="get" className="flex flex-wrap items-center gap-2">
        {soloSinFoto && <input type="hidden" name="sinFoto" value="1" />}
        <input
          name="q"
          type="search"
          defaultValue={q}
          aria-label="Buscar en catálogo"
          placeholder="Buscar por nombre, código o marca…"
          className="min-h-11 lg:min-h-10 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] sm:w-80 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        />
        {categorias.length > 1 && (
          <select
            name="cat"
            defaultValue={cat}
            aria-label="Filtrar por categoría"
            className="min-h-11 lg:min-h-10 rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          >
            <option value="">Todas las categorías ({todos.length})</option>
            {categorias.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
        <button
          type="submit"
          className="min-h-11 lg:min-h-10 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-medium text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        >
          Filtrar
        </button>
        <Link
          href={urlLista(1, !soloSinFoto)}
          className={`inline-flex min-h-11 lg:min-h-10 items-center rounded-lg px-3 text-sm lg:text-xs font-medium transition-colors ${
            soloSinFoto
              ? "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]"
              : "border border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
          }`}
        >
          {visiblesSinFoto} sin foto
        </Link>
        {(q || cat || soloSinFoto) && (
          <Link
            href="/panel/catalogo"
            className="inline-flex min-h-11 lg:min-h-10 items-center rounded-lg border border-[var(--arm-border)] bg-white px-3 text-sm text-[var(--arm-muted)] hover:text-[var(--arm-ink)]"
          >
            Limpiar
          </Link>
        )}
        <span className="tabular-nums ml-auto text-sm text-[var(--arm-muted)]">
          {filtrados.length} {filtrados.length === 1 ? "producto activo" : "productos activos"}
        </span>
      </form>
      )}

      {/* Lista editable */}
      <div className="space-y-2.5">
        {filas.map((p) => {
          const fotosProd = fotos.get(p.id) ?? [];
          return (
            <details
              key={`${p.id}-${p.precioBs}-${p.nombre}-${p.visibleClientes}`}
              className="group rounded-xl border border-[var(--arm-border)] bg-white transition-colors open:border-[var(--arm-brand)]"
            >
              <summary className="flex min-h-16 cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="flex min-w-0 items-center gap-3">
                  {fotosProd[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={urlFoto(fotosProd[0].imagenRef)}
                      alt={fotosProd[0].alt ?? p.nombre}
                      className="size-12 shrink-0 rounded-lg border border-[var(--arm-border)] object-cover"
                    />
                  ) : (
                    <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-dashed border-[var(--arm-border)] text-xs text-[var(--arm-muted)]">
                      Sin foto
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-[var(--arm-ink)]">{p.nombre}</span>
                      <span className="rounded bg-[var(--arm-bg)] px-1.5 py-0.5 font-mono text-xs text-[var(--arm-muted)]">
                        {p.id}
                      </span>
                      {!p.visibleClientes && (
                        <span className="rounded-full bg-[var(--arm-surface-muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--arm-muted)]">
                          Oculto a clientes
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-sm text-[var(--arm-muted)]">
                      {p.categoria} · {p.marca || "Sin marca"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <p className="tabular-nums text-lg font-bold text-[var(--arm-ink)]">{bs(p.precioBs)}</p>
                    <p className="tabular-nums text-xs text-[var(--arm-muted)]">
                      {hayControlDeStock(p.stock)
                        ? p.stock === 0
                          ? "Agotado"
                          : `Stock: ${p.stock}`
                        : "Sin control de stock"}
                    </p>
                  </div>
                  <span className="rounded-lg border border-[var(--arm-control)] px-3 py-1.5 text-xs font-semibold text-[var(--arm-ink)] group-open:border-[var(--arm-brand)] group-open:bg-[var(--arm-brand-soft)] group-open:text-[var(--arm-brand-soft-ink)]">
                    Editar
                  </span>
                </div>
              </summary>

              <div className="space-y-4 border-t border-[var(--arm-border)] p-4">
                {/* Fotos */}
                <div className="space-y-2">
                  <p className="text-sm font-medium text-[var(--arm-ink)]">
                    Fotos ({fotosProd.length} de {MAX_FOTOS_POR_PRODUCTO}) · la primera es la principal
                  </p>
                  {fotosProd.length > 0 && (
                    <ul className="flex flex-wrap gap-3">
                      {fotosProd.map((f, idx) => (
                        <li key={f.id} className="w-28 space-y-1.5">
                          <div className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={urlFoto(f.imagenRef)}
                              alt={f.alt ?? p.nombre}
                              className="size-28 rounded-lg border border-[var(--arm-border)] object-cover"
                            />
                            {idx === 0 && (
                              <span className="absolute left-1.5 top-1.5 rounded bg-[var(--arm-nav)] px-1.5 py-0.5 text-[11px] font-semibold text-white">
                                Principal
                              </span>
                            )}
                          </div>
                          <div className="flex flex-col gap-1">
                            {idx > 0 && <FormFijarFotoPrincipal imagenId={f.id} />}
                            <FormQuitarFoto imagenId={f.id} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {fotosProd.length < MAX_FOTOS_POR_PRODUCTO && <FormSubirFoto productoId={p.id} />}
                </div>

                {/* Visibilidad */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arm-border)] pt-3">
                  <p className="text-sm text-[var(--arm-muted)]">
                    {p.visibleClientes ? "Los clientes ven este producto." : "Los clientes no ven este producto."}
                  </p>
                  <FormMostrarAClientes productoId={p.id} visible={p.visibleClientes} />
                </div>

                {/* Datos y precio */}
                <div className="border-t border-[var(--arm-border)] pt-3">
                  <FormEditarProducto
                    producto={{
                      id: p.id,
                      nombre: p.nombre,
                      marca: p.marca,
                      categoria: p.categoria,
                      descripcion: p.descripcion,
                      precioBs: p.precioBs,
                      mayoreoDesdeUnidades: p.mayoreoDesdeUnidades,
                    }}
                    categorias={categorias}
                  />
                  <div className="mt-3 flex flex-wrap items-center gap-4">
                    <Link
                      href={`/panel/catalogo?duplicar=${encodeURIComponent(p.id)}#nuevo-producto`}
                      className="inline-flex min-h-10 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                    >
                      Duplicar
                    </Link>
                    <Link
                      href={`/panel/inventario?q=${encodeURIComponent(p.id)}`}
                      className="text-sm font-medium text-[var(--arm-brand)] underline"
                    >
                      Ajustar stock o dejar de vender en Inventario →
                    </Link>
                  </div>
                </div>
              </div>
            </details>
          );
        })}

        {!sinProductos && filas.length === 0 && (
          <div className="rounded-xl border border-[var(--arm-border)] bg-white p-8 text-center">
            <p className="text-base font-medium text-[var(--arm-ink)]">Ningún producto coincide con la búsqueda.</p>
            <p className="mt-1 text-sm text-[var(--arm-muted)]">Pruebe con otra palabra o limpie los filtros.</p>
          </div>
        )}
      </div>

      {/* Paginación */}
      {(pagina > 1 || pagina * POR_PAGINA < filtrados.length) && (
        <div className="flex items-center justify-between text-sm">
          <div>
            {pagina > 1 && (
              <Link
                className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 font-medium hover:bg-[var(--arm-bg)]"
                href={urlLista(pagina - 1)}
              >
                ← Página anterior
              </Link>
            )}
          </div>
          <span className="tabular-nums text-sm text-[var(--arm-muted)]">
            Página {pagina} de {Math.max(1, Math.ceil(filtrados.length / POR_PAGINA))}
          </span>
          <div>
            {pagina * POR_PAGINA < filtrados.length && (
              <Link
                className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 font-medium hover:bg-[var(--arm-bg)]"
                href={urlLista(pagina + 1)}
              >
                Siguiente página →
              </Link>
            )}
          </div>
        </div>
      )}
    </MarcoPanel>
  );
}
