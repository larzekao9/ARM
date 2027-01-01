import { Suspense } from "react";
import { cargarPlanesAdmin } from "@/controllers/admin/datos";
import { exigirAdmin } from "@/controllers/admin/sesion";
import { FormEditarPlan } from "@/views/admin/formularios";
import { MarcoAdmin } from "@/views/admin/marco";

export const metadata = { title: "Planes · Administración" };

export default function PlanesAdmin() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando planes…</p>}>
      <Contenido />
    </Suspense>
  );
}

async function Contenido() {
  const admin = await exigirAdmin();
  const planes = await cargarPlanesAdmin();

  return (
    <MarcoAdmin
      activa="planes"
      admin={admin}
      titulo="Planes"
      subtitulo="Edite precios y topes. Los cambios se aplican a los negocios del plan."
    >
      <div className="space-y-4">
        {planes.map((p) => (
          <FormEditarPlan key={p.id} plan={p} negocios={p.negocios} />
        ))}
      </div>
    </MarcoAdmin>
  );
}
