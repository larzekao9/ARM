import { Suspense } from "react";
import type { Metadata } from "next";
import { cargarTienda, metadataTienda } from "@/controllers/tienda";
import { Cuadricula } from "@/views/tienda/cuadricula";
import { Encabezado } from "@/views/tienda/encabezado";
import { Pie } from "@/views/tienda/pie";

type Props = {
  params: Promise<{ negocio: string }>;
  searchParams: Promise<{ q?: string; pagina?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { negocio } = await params;
  return metadataTienda(negocio);
}

export default function TiendaPortada(props: Props) {
  return (
    <Suspense fallback={<p className="p-8 text-center text-sm text-[var(--arm-muted)]">Cargando tienda…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ params, searchParams }: Props) {
  const { negocio } = await params;
  const { q = "", pagina } = await searchParams;
  const vista = await cargarTienda(negocio, { q, pagina: Number(pagina) || 1 });

  const urlPagina = (p: number) => {
    const sp = new URLSearchParams();
    if (vista.q) sp.set("q", vista.q);
    if (p > 1) sp.set("pagina", String(p));
    const qs = sp.toString();
    return `/tienda/${encodeURIComponent(vista.negocio.slug)}${qs ? `?${qs}` : ""}`;
  };

  return (
    <>
      <Encabezado negocio={vista.negocio} categorias={vista.categorias} q={vista.q} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-base font-semibold text-[var(--arm-ink)]">
            {vista.q ? `Resultados para «${vista.q}»` : "Todos los productos"}
          </h1>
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
          mensajeVacio={vista.q ? `No encontramos productos para «${vista.q}».` : "Aún no hay productos disponibles."}
        />
      </main>
      <Pie negocio={vista.negocio} />
    </>
  );
}
