import { Suspense } from "react";
import type { Metadata } from "next";
import { cargarProducto, metadataProducto } from "@/controllers/tienda";
import { Encabezado } from "@/views/tienda/encabezado";
import { FichaProducto } from "@/views/tienda/ficha-producto";
import { Pie } from "@/views/tienda/pie";

type Props = {
  params: Promise<{ negocio: string; producto: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { negocio, producto } = await params;
  return metadataProducto(negocio, producto);
}

export default function TiendaProducto(props: Props) {
  return (
    <Suspense fallback={<p className="p-8 text-center text-sm text-[var(--arm-muted)]">Cargando producto…</p>}>
      <Contenido {...props} />
    </Suspense>
  );
}

async function Contenido({ params }: Props) {
  const { negocio, producto } = await params;
  const vista = await cargarProducto(negocio, producto);

  return (
    <>
      <Encabezado negocio={vista.negocio} categorias={vista.categorias} categoriaActiva={vista.producto.categoriaSlugUrl} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <FichaProducto negocio={vista.negocio} producto={vista.producto} />
      </main>
      <Pie negocio={vista.negocio} />
    </>
  );
}
