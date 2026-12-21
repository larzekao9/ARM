import Link from "next/link";
import { Suspense } from "react";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { hayControlDeStock } from "@/models/datos";
import { MAX_FOTOS_POR_PRODUCTO, fotosDeProductos } from "@/models/catalogo";
import { crearProductoPanel, guardarProducto, mostrarAClientes, quitarFotoProductoPanel, subirFotoProductoPanel } from "../../../controllers/panel";
import { BotonSubmit } from "../../../views/panel/controles";
import { SubirFotosLote } from "../../../views/panel/fotos-lote";
import { AvisoBanner, MarcoPanel, bs, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Catálogo y precios · ARM" };
type Props = { searchParams: Promise<{ q?: string; cat?: string; ok?: string; error?: string; pag?: string; sinFoto?: string }> };

export default function Catalogo(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando catálogo…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const POR_PAGINA = 30;
const campo =
  "mt-1 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917] focus:border-[#0b5d4b] focus:outline-none";

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("catalogo");
  const { q = "", cat = "", ok, error, pag, sinFoto } = await searchParams;
  const soloSinFoto = sinFoto === "1";
  const todos = await productosActivosCatalogo(s.tenantId);
  const fotos = await fotosDeProductos(s.tenantId, todos.map((p) => p.id));

  const visiblesSinFoto = todos.filter((p) => p.visibleClientes && (fotos.get(p.id)?.length ?? 0) === 0).length;
  const categorias = [...new Set(todos.map((p) => p.categoria))].sort((a, b) => a.localeCompare(b, "es"));
  const palabras = norm(q).split(/\s+/).filter(Boolean);
  const filtrados = todos.filter(
    (p) =>
      (!cat || p.categoria === cat) &&
      (!soloSinFoto || (p.visibleClientes && (fotos.get(p.id)?.length ?? 0) === 0)) &&
      palabras.every((w) => norm(`${p.id} ${p.nombre} ${p.marca} ${p.categoria}`).includes(w)),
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
  const volver = urlLista(pagina);

  return (
    <MarcoPanel
      activa="catalogo"
      sesion={s}
      titulo="Catálogo y precios"
      subtitulo={
        <>
          Agregue productos nuevos o ajuste precios, nombres y descripciones. Un cambio de precio aplica a pedidos nuevos; los anteriores conservan su monto. Para existencias vaya a{" "}
          <Link className="font-medium text-[#0b5d4b] underline" href="/panel/inventario">
            Inventario
          </Link>{" "}
          .
        </>
      }
    >
      {error && <AvisoBanner tipo="error" texto={error} />}
      {ok && <AvisoBanner tipo="ok" texto={`Cambios guardados en el producto ${ok}.`} />}

      {/* Alta rápida de un producto suelto (F3) */}
      <details open={Boolean(error && !todos.some((p) => p.id === ok))} className="rounded-xl border border-[var(--arm-border)] bg-white">
        <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-sm font-semibold text-[#111917] select-none">
          <span>+ Agregar producto nuevo al catálogo</span>
          <span className="text-xs font-normal text-[var(--arm-muted)]">Sin subir Excel · disponible al instante</span>
        </summary>
        <form action={crearProductoPanel} className="grid gap-3 border-t border-[var(--arm-border)] bg-[#f8faf9] p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-medium text-[#2c3834]">
            Código único (SKU)
            <input
              name="id"
              required
              pattern="[A-Za-z0-9_\-]{2,40}"
              placeholder="Ej. TAL-001"
              className={campo}
            />
          </label>
          <label className="text-xs font-medium text-[#2c3834] sm:col-span-2">
            Nombre comercial
            <input name="nombre" required placeholder="Ej. Taladro percutor 750W" className={campo} />
          </label>
          <label className="text-xs font-medium text-[#2c3834]">
            Categoría
            <input name="categoria" required list="lista-categorias" placeholder="Ej. Herramientas" className={campo} />
            <datalist id="lista-categorias">
              {categorias.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <label className="text-xs font-medium text-[#2c3834]">
            Marca
            <input name="marca" placeholder="Ej. Bosch (opcional)" className={campo} />
          </label>
          <label className="text-xs font-medium text-[#2c3834]">
            Precio de venta (Bs)
            <input name="precio" type="number" step="0.01" min="0.01" required placeholder="0.00" className={campo} />
          </label>
          <label className="text-xs font-medium text-[#2c3834]">
            Stock inicial
            <input name="stock" type="number" step="1" min="0" defaultValue={0} required className={campo} />
          </label>
          <label className="text-xs font-medium text-[#2c3834]">
            Alerta de stock mínimo
            <input name="stock_minimo" type="number" step="1" min="0" defaultValue={3} className={campo} />
          </label>
          <label className="text-xs font-medium text-[#2c3834]">
            Mayoreo desde (unid.)
            <input name="mayoreo" type="number" step="1" min="1" defaultValue={10} className={campo} />
          </label>
          <label className="text-xs font-medium text-[#2c3834] sm:col-span-2 lg:col-span-3">
            Descripción / especificaciones para el cliente
            <input name="descripcion" maxLength={500} placeholder="Detalles clave del producto" className={campo} />
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-[#2c3834] sm:col-span-2 lg:col-span-4">
            <input name="visible" type="checkbox" defaultChecked className="size-4" />
            Mostrar a los clientes (si lo desmarca, solo queda en su inventario y mostrador)
          </label>
          <div className="flex items-end sm:col-span-2 lg:col-span-4">
            <BotonSubmit cargandoTexto="Creando producto…">Publicar producto</BotonSubmit>
          </div>
        </form>
      </details>

      {/* Subida de fotos en lote */}
      <details className="rounded-xl border border-[var(--arm-border)] bg-white">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-sm font-semibold text-[#111917] select-none">
          <span>Subir fotos en lote por código</span>
          <span className="tabular-nums text-xs font-normal text-[var(--arm-muted)]">
            {visiblesSinFoto === 0
              ? "Todos los productos visibles tienen foto"
              : `${visiblesSinFoto} ${visiblesSinFoto === 1 ? "producto visible sin foto" : "productos visibles sin foto"}`}
          </span>
        </summary>
        <SubirFotosLote />
      </details>

      {/* Buscador y filtro por categoría */}
      <form method="get" className="flex flex-wrap items-center gap-2">
        {soloSinFoto && <input type="hidden" name="sinFoto" value="1" />}
        <input
          name="q"
          defaultValue={q}
          aria-label="Buscar en catálogo"
          placeholder="Buscar por nombre, código, marca o categoría…"
          className="min-h-10 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917] sm:w-80"
        />
        {categorias.length > 1 && (
          <select
            name="cat"
            defaultValue={cat}
            aria-label="Filtrar por categoría"
            className="min-h-10 rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[#111917]"
          >
            <option value="">Todas las categorías ({todos.length})</option>
            {categorias.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
        <button type="submit" className="min-h-10 cursor-pointer rounded-lg bg-[#0b5d4b] px-4 py-2 text-sm font-medium text-white hover:bg-[#084739]">
          Filtrar
        </button>
        <Link
          href={urlLista(1, !soloSinFoto)}
          className={`min-h-10 inline-flex items-center rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
            soloSinFoto
              ? "bg-amber-100 text-amber-950 ring-1 ring-amber-300"
              : "border border-[var(--arm-border)] bg-white text-[#2c3834] hover:bg-[#eef1ef]"
          }`}
        >
          {visiblesSinFoto} {visiblesSinFoto === 1 ? "producto visible sin foto" : "productos visibles sin foto"}
        </Link>
        {(q || cat || soloSinFoto) && (
          <Link href="/panel/catalogo" className="min-h-10 inline-flex items-center rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm text-[var(--arm-muted)] hover:text-[#111917]">
            Limpiar
          </Link>
        )}
        <span className="tabular-nums ml-auto text-xs font-medium text-[var(--arm-muted)]">
          {filtrados.length} {filtrados.length === 1 ? "producto activo" : "productos activos"}
        </span>
      </form>

      {/* Lista editable */}
      <div className="space-y-2">
        {filas.map((p) => (
          <details key={p.id} className="group rounded-xl border border-[var(--arm-border)] bg-white transition-colors open:border-[#0b5d4b]">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="flex min-w-0 items-center gap-3">
                {fotos.get(p.id)?.[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={urlFoto(fotos.get(p.id)![0].imagenRef)} alt={fotos.get(p.id)![0].alt ?? p.nombre} className="size-12 shrink-0 rounded-lg border border-[var(--arm-border)] object-cover" />
                ) : (
                  <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-dashed border-[var(--arm-border)] text-[10px] text-[var(--arm-muted)]">Sin foto</span>
                )}
                <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#111917]">{p.nombre}</span>
                  <span className="rounded bg-[#f0f3f1] px-1.5 py-0.5 font-mono text-xs text-[#2c3834]">{p.id}</span>
                  {!p.visibleClientes && <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-[11px] font-medium text-neutral-700">Oculto a clientes</span>}
                </div>
                <p className="mt-0.5 text-xs text-[var(--arm-muted)]">
                  {p.categoria} · {p.marca || "Sin marca"}
                  {p.descripcion ? ` · ${p.descripcion.slice(0, 70)}${p.descripcion.length > 70 ? "…" : ""}` : ""}
                </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="tabular-nums font-semibold text-[#111917]">{bs(p.precioBs)}</p>
                  <p className="tabular-nums text-xs text-[var(--arm-muted)]">
                    {hayControlDeStock(p.stock) ? (p.stock === 0 ? "Agotado (0)" : `Stock: ${p.stock}`) : "Sin control de stock"}
                  </p>
                </div>
                <span className="rounded-lg border border-[var(--arm-border)] px-2.5 py-1 text-xs font-medium text-[#2c3834] group-open:bg-[#e6f3ef] group-open:text-[#0b5d4b]">
                  Editar
                </span>
              </div>
            </summary>

            <div className="border-t border-[var(--arm-border)] bg-white p-4">
              <p className="text-xs font-medium text-[#2c3834]">
                Fotos del producto ({(fotos.get(p.id) ?? []).length} de {MAX_FOTOS_POR_PRODUCTO}) · la primera es la principal
              </p>
              {(fotos.get(p.id) ?? []).length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-3">
                  {(fotos.get(p.id) ?? []).map((f) => (
                    <li key={f.id} className="w-24">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={urlFoto(f.imagenRef)} alt={f.alt ?? p.nombre} className="size-24 rounded-lg border border-[var(--arm-border)] object-cover" />
                      <form action={quitarFotoProductoPanel.bind(null, f.id)} className="mt-1">
                        <input type="hidden" name="volver" value={volver} />
                        <BotonSubmit cargandoTexto="Quitando…" confirmar="¿Quitar esta foto?">Quitar</BotonSubmit>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
              {(fotos.get(p.id) ?? []).length < MAX_FOTOS_POR_PRODUCTO && (
                <form action={subirFotoProductoPanel.bind(null, p.id)} className="mt-3 flex flex-wrap items-end gap-3">
                  <input type="hidden" name="volver" value={volver} />
                  <label className="text-xs font-medium text-[#2c3834]">
                    Subir foto (JPG, PNG o WEBP, hasta 5 MB)
                    <input name="foto" type="file" accept="image/jpeg,image/png,image/webp" multiple required className={campo} />
                  </label>
                  <label className="text-xs font-medium text-[#2c3834]">
                    Descripción de la foto (opcional)
                    <input name="alt" maxLength={160} className={campo} />
                  </label>
                  <BotonSubmit cargandoTexto="Subiendo…">Subir foto</BotonSubmit>
                </form>
              )}
            </div>

            <form action={mostrarAClientes.bind(null, p.id, !p.visibleClientes)} className="flex flex-wrap items-center gap-3 border-t border-[var(--arm-border)] p-4">
              <p className="text-xs text-[#2c3834]">{p.visibleClientes ? "Los clientes ven este producto." : "Los clientes no ven este producto."}</p>
              <BotonSubmit chico variante="secundario" cargandoTexto="…">{p.visibleClientes ? "Ocultar a clientes" : "Mostrar a clientes"}</BotonSubmit>
            </form>

            <form action={guardarProducto.bind(null, p.id)} className="grid gap-3 border-t border-[var(--arm-border)] bg-[#f8faf9] p-4 sm:grid-cols-2">
              <input type="hidden" name="volver" value={volver} />
              <label className="text-xs font-medium text-[#2c3834] sm:col-span-2">
                Nombre comercial
                <input name="nombre" defaultValue={p.nombre} required className={campo} />
              </label>
              <label className="text-xs font-medium text-[#2c3834]">
                Marca
                <input name="marca" defaultValue={p.marca} className={campo} />
              </label>
              <label className="text-xs font-medium text-[#2c3834]">
                Categoría
                <input name="categoria" defaultValue={p.categoria} required className={campo} />
              </label>
              <label className="text-xs font-medium text-[#2c3834]">
                Precio de venta (Bs)
                <input name="precio" type="number" step="0.01" min="0.01" defaultValue={p.precioBs} required className={campo} />
              </label>
              <label className="text-xs font-medium text-[#2c3834]">
                Mayoreo a partir de (unidades)
                <input name="mayoreo" type="number" min="1" step="1" defaultValue={p.mayoreoDesdeUnidades} required className={campo} />
              </label>
              <label className="text-xs font-medium text-[#2c3834] sm:col-span-2">
                Descripción
                <textarea name="descripcion" defaultValue={p.descripcion} rows={2} maxLength={600} className={campo} />
              </label>
              <div className="flex items-center justify-between gap-2 sm:col-span-2">
                <Link href={`/panel/inventario?q=${encodeURIComponent(p.id)}`} className="text-xs font-medium text-[#0b5d4b] underline">
                  Ajustar stock o descontinuar en Inventario →
                </Link>
                <BotonSubmit cargandoTexto="Guardando…">Guardar cambios</BotonSubmit>
              </div>
            </form>
          </details>
        ))}

        {filas.length === 0 && (
          <div className="rounded-xl border border-[var(--arm-border)] bg-white p-8 text-center">
            <p className="text-sm font-medium text-[#111917]">No se encontraron productos con ese criterio.</p>
            <p className="mt-1 text-xs text-[var(--arm-muted)]">Pruebe con otra palabra o agregue un producto nuevo arriba.</p>
          </div>
        )}
      </div>

      {/* Paginación */}
      {(pagina > 1 || pagina * POR_PAGINA < filtrados.length) && (
        <div className="flex items-center justify-between text-sm">
          <div>
            {pagina > 1 && (
              <Link
                className="inline-flex min-h-9 items-center rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-1.5 font-medium hover:bg-[#f2f5f3]"
                href={urlLista(pagina - 1)}
              >
                ← Página anterior
              </Link>
            )}
          </div>
          <span className="tabular-nums text-xs text-[var(--arm-muted)]">
            Página {pagina} de {Math.max(1, Math.ceil(filtrados.length / POR_PAGINA))}
          </span>
          <div>
            {pagina * POR_PAGINA < filtrados.length && (
              <Link
                className="inline-flex min-h-9 items-center rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-1.5 font-medium hover:bg-[#f2f5f3]"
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
