import { Suspense } from "react";
import type { Metadata } from "next";
import { cargarCategoria, metadataCategoria } from "@/controllers/tienda";
import { Cuadricula } from "@/views/tienda/cuadricula";
import { Encabezado } from "@/views/tienda/encabezado";
import { Pie } from "@/views/tienda/pie";

type Props = {
  params: Promise<{ negocio: string; categoria: string }>;
  searchParams: Promise<{ pagina?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { negocio, categoria } = await params;
  return metadataCategoria(negocio, categoria);
}

export default function TiendaCategoria(props: Props) {
  return (
    <Suspense fallback={<p className="p-8 text-center text-sm text-[var(--arm-muted)]">Cargando categoría…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ params, searchParams }: Props) {
  const { negocio, categoria } = await params;
  const { pagina } = await searchParams;
  const vista = await cargarCategoria(negocio, categoria, Number(pagina) || 1);

  const baseCat = `/tienda/${encodeURIComponent(vista.negocio.slug)}/c/${encodeURIComponent(vista.categoriaActual.slugUrl)}`;
  const urlPagina = (p: number) => (p > 1 ? `${baseCat}?pagina=${p}` : baseCat);

  return (
    <>
      <Encabezado negocio={vista.negocio} categorias={vista.categorias} categoriaActiva={vista.categoriaActual.slugUrl} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-lg font-semibold text-[var(--arm-ink)]">{vista.categoriaActual.nombre}</h1>
          <span className="tabular-nums text-xs text-[var(--arm-muted)]">
            {vista.total} {vista.total === 1 ? "producto" : "productos"}
          </span>
        </div>
        <Cuadricula
          slug={vista.negocio.slug}
          moneda={vista.negocio.moneda}
          productos={vista.productos}
          pagina={vista.pagina}
          totalPaginas={vista.totalPaginas}
          urlPagina={urlPagina}
        />
      </main>
      <Pie negocio={vista.negocio} />
    </>
  );
}
