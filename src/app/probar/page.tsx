import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { count } from "drizzle-orm";
import { db, schema } from "@/db";
import { sesionActual } from "@/panel/sesion";
import Conversacion from "../chat/conversacion";

export const metadata = { title: "Probar mi agente · Nova" };

async function Contenido() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  const [n] = await db.select({ nombre: schema.negocios.nombre, estado: schema.negocios.estado }).from(schema.negocios).where(eq(schema.negocios.tenantId, s.tenantId));
  const [{ productos }] = await db.select({ productos: count() }).from(schema.productos).where(eq(schema.productos.tenantId, s.tenantId));
  return (
    <div className="relative">
      <Link href="/mi-negocio" className="fixed left-3 top-3 z-10 rounded bg-white/90 px-3 py-1 text-xs text-neutral-800 shadow">← Volver a mi negocio</Link>
      <Conversacion
        endpoint="/api/probar"
        titulo={`${n?.nombre ?? "Su negocio"} · probando a su agente`}
        subtitulo={productos === 0 ? "⚠ aún no hay productos publicados: cargue su catálogo para probar" : n?.estado === "publicado" ? "su agente está publicado" : "vista previa: aún no está publicado"}
        claveSesion={`nova-probar-${s.tenantId}`}
      />
    </div>
  );
}

export default function Probar() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}
