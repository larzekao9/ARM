import { Suspense } from "react";
import { cargarPanelOfertas } from "@/controllers/ofertas";
import { PanelOfertas } from "../../../views/panel/ofertas";
import { MarcoPanel, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Ofertas · ARM" };

export default function OfertasPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando ofertas…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const s = await sesionConPermiso("ofertas");
  const datos = await cargarPanelOfertas(s.tenantId);

  return (
    <MarcoPanel
      activa="ofertas"
      sesion={s}
      titulo="Ofertas y descuentos"
      subtitulo="El ARM aplica estas ofertas al cotizar y crear pedidos; el agente solo informa lo publicado aquí."
    >
      <PanelOfertas
        ofertas={datos.ofertas}
        productos={datos.productos}
        categorias={datos.categorias}
      />
    </MarcoPanel>
  );
}
