import { and, asc, eq, getTableColumns } from "drizzle-orm";
import { Suspense } from "react";
import { db, schema } from "@/db";
import { hayControlDeStock } from "@/mastra/datos";
import { guardarProducto } from "../acciones";
import { MenuPanel, bs, sesionConPermiso } from "../ui";

export const metadata = { title: "Catálogo · Nova" };
type Props = { searchParams: Promise<{ q?: string; ok?: string; error?: string; pag?: string }> };

export default function Catalogo(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const POR_PAGINA = 30;
const campo = "w-full rounded border border-neutral-300 px-2 py-1 text-sm";

async function Contenido({ searchParams }: Props) {
  const s = await sesionConPermiso("catalogo");
  const { q = "", ok, error, pag } = await searchParams;
  const todos = await db
    .select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(and(eq(schema.productos.tenantId, s.tenantId), eq(schema.productos.activo, true)))
    .orderBy(asc(schema.categorias.nombre), asc(schema.productos.nombre));
  const palabras = norm(q).split(/\s+/).filter(Boolean);
  const filtrados = todos.filter((p) => palabras.every((w) => norm(`${p.id} ${p.nombre} ${p.marca} ${p.categoria}`).includes(w)));
  const pagina = Math.max(1, Math.floor(Number(pag)) || 1);
  const filas = filtrados.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const volver = `/panel/catalogo?q=${encodeURIComponent(q)}&pag=${pagina}`;

  return (
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-5xl space-y-6 p-6 text-neutral-900">
        <header>
          <h1 className="text-xl font-semibold">Catálogo</h1>
          <p className="text-sm text-neutral-500">
            Corrija precios, descripciones y mayoreo. Un precio nuevo vale para pedidos nuevos; los ya hechos conservan el suyo. El stock se maneja en <a className="underline" href="/panel/inventario">Inventario</a>. Para cargar muchos productos use <a className="underline" href="/mi-negocio">Configurar mi negocio</a>.
          </p>
        </header>
        <MenuPanel activa="catalogo" rol={s.rol} />
        {error && <p className="rounded bg-red-100 p-3 text-sm text-red-800">{error}</p>}
        {ok && <p className="rounded bg-emerald-100 p-3 text-sm text-emerald-800">Guardado ({ok}).</p>}
        <form method="get" className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Buscar por nombre, marca, categoría o código" className="w-80 rounded border border-neutral-300 px-3 py-1.5 text-sm" />
          <button className="rounded bg-neutral-800 px-4 py-1.5 text-sm text-white">Buscar</button>
          <span className="self-center text-xs text-neutral-500">{filtrados.length} productos</span>
        </form>

        <div className="space-y-2">
          {filas.map((p) => (
            <details key={p.id} className="rounded-lg bg-white shadow-sm">
              <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <span>
                  <strong>{p.nombre}</strong> <span className="text-xs text-neutral-500">· {p.id} · {p.marca || "sin marca"} · {p.categoria}</span>
                </span>
                <span>
                  {bs(p.precioBs)} <span className="text-xs text-neutral-500">· {hayControlDeStock(p.stock) ? `stock ${p.stock}` : "sin control"}</span>
                </span>
              </summary>
              <form action={guardarProducto.bind(null, p.id)} className="grid gap-3 border-t p-3 sm:grid-cols-2">
                <input type="hidden" name="volver" value={volver} />
                <label className="text-xs text-neutral-600 sm:col-span-2">
                  Nombre
                  <input name="nombre" defaultValue={p.nombre} required className={campo} />
                </label>
                <label className="text-xs text-neutral-600">
                  Marca
                  <input name="marca" defaultValue={p.marca} className={campo} />
                </label>
                <label className="text-xs text-neutral-600">
                  Categoría
                  <input name="categoria" defaultValue={p.categoria} className={campo} />
                </label>
                <label className="text-xs text-neutral-600">
                  Precio (Bs)
                  <input name="precio" type="number" step="0.01" min="0.01" defaultValue={p.precioBs} required className={campo} />
                </label>
                <label className="text-xs text-neutral-600">
                  Precio de mayoreo desde (unidades)
                  <input name="mayoreo" type="number" min="1" step="1" defaultValue={p.mayoreoDesdeUnidades} required className={campo} />
                </label>
                <label className="text-xs text-neutral-600 sm:col-span-2">
                  Descripción
                  <textarea name="descripcion" defaultValue={p.descripcion} rows={2} maxLength={600} className={campo} />
                </label>
                <div className="sm:col-span-2">
                  <button className="rounded bg-neutral-800 px-4 py-1.5 text-sm text-white">Guardar cambios</button>
                </div>
              </form>
            </details>
          ))}
          {filas.length === 0 && <p className="rounded bg-white p-4 text-sm text-neutral-500">No hay productos con ese filtro.</p>}
        </div>

        <div className="flex gap-2 text-sm">
          {pagina > 1 && <a className="rounded bg-white px-3 py-1 shadow-sm" href={`/panel/catalogo?q=${encodeURIComponent(q)}&pag=${pagina - 1}`}>← Anteriores</a>}
          {pagina * POR_PAGINA < filtrados.length && <a className="rounded bg-white px-3 py-1 shadow-sm" href={`/panel/catalogo?q=${encodeURIComponent(q)}&pag=${pagina + 1}`}>Siguientes →</a>}
        </div>
      </main>
    </div>
  );
}
