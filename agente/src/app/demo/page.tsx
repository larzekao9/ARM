import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import Conversacion from "@nova/chat-ui";

export const metadata = { title: "ElectroHogar · asistente virtual" };

/** Chat PÚBLICO de demostración para mostrar el agente a un cliente. Solo existe si NOVA_DEMO_TENANT está definido. */
async function Contenido() {
  await connection();
  if (!process.env.NOVA_DEMO_TENANT) notFound();
  return <Conversacion endpoint="/demo/api" titulo="ElectroHogar Santa Cruz" subtitulo="asistente virtual" claveSesion="nova-demo-publico" ejemplo="Hola, busco una licuadora" verTraza conversacionPorVisita enlaceNegocio={`${process.env.ARM_PUBLIC_URL?.trim().replace(/\/+$/, "") ?? ""}/demo/negocio`} />;
}

export default function PaginaDemo() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}
