import Link from "next/link";
import { Suspense } from "react";
import { ImportarExcelWizard } from "@/views/panel/importar-excel";
import { MarcoPanel, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Traer lista de Excel · ARM" };

export default function ImportarCatalogoPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando importador…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const s = await sesionConPermiso("catalogo");
  return (
    <MarcoPanel
      activa="catalogo"
      sesion={s}
      titulo="Traer lista de Excel"
      subtitulo={
        <>
          Cargue o actualice varios productos con la lista que ya tiene, en Excel o CSV.{" "}
          <Link href="/panel/catalogo" className="font-medium text-[var(--arm-brand)] underline">
            Volver a Catálogo
          </Link>
        </>
      }
    >
      <ImportarExcelWizard />
    </MarcoPanel>
  );
}
