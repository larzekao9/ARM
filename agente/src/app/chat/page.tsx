import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { arm } from "@/arm-cliente";
import { chatDePruebaActivo } from "../api/chat/acceso";
import AccesoChat from "./acceso";

export const metadata = { title: "Nova · chat" };

/** Entrada al chat: el cliente escribe su nombre y teléfono y elige el negocio. Los negocios salen del ARM (solo los publicados). */
async function Contenido() {
  await connection();
  if (!chatDePruebaActivo()) notFound();
  let negocios: Awaited<ReturnType<typeof arm.listarNegociosDisponibles>> = [];
  let error = "";
  try {
    negocios = await arm.listarNegociosDisponibles();
  } catch {
    error = "No pude consultar la lista de negocios (¿está encendido el ARM?).";
  }
  return <AccesoChat negocios={negocios} errorInicial={error} />;
}

export default function PaginaChat() {
  return (
    <Suspense fallback={null}>
      <Contenido />
    </Suspense>
  );
}
