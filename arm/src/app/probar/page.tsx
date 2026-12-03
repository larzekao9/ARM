import { count, eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { db, schema } from "@/models/db";
import { sesionActual } from "@/controllers/sesion";
import Conversacion from "@nova/chat-ui";

export const metadata = { title: "Simulador de atención · ARM + Nova" };

async function Contenido() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  const [n] = await db
    .select({ nombre: schema.negocios.nombre, estado: schema.negocios.estado })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, s.tenantId));
  const [{ productos }] = await db
    .select({ productos: count() })
    .from(schema.productos)
    .where(eq(schema.productos.tenantId, s.tenantId));

  const publicado = n?.estado === "publicado";

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--arm-bg)]">
      <div className="border-b border-[var(--arm-border)] bg-white px-4 py-2.5">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Link
              href="/panel"
              className="inline-flex min-h-8 items-center rounded-lg border border-[var(--arm-border)] bg-white px-2.5 py-1 font-medium text-[#111917] hover:bg-[#f2f5f3]"
            >
              ← Panel operativo
            </Link>
            <Link
              href="/mi-negocio"
              className="inline-flex min-h-8 items-center rounded-lg border border-[var(--arm-border)] bg-white px-2.5 py-1 font-medium text-[#2c3834] hover:bg-[#f2f5f3]"
            >
              Configurar negocio
            </Link>
          </div>
          <div className="flex items-center gap-2">
            {productos === 0 ? (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-medium text-amber-900">
                Sin productos publicados en catálogo
              </span>
            ) : (
              <span className="tabular-nums text-[var(--arm-muted)]">{productos} productos activos</span>
            )}
            <span
              className={`rounded-full px-2.5 py-0.5 font-medium ${
                publicado ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"
              }`}
            >
              {publicado ? "Agente publicado" : "Modo vista previa"}
            </span>
          </div>
        </div>
      </div>

      <div className="flex-1">
        <Conversacion
          endpoint="/api/probar"
          titulo={`${n?.nombre ?? "Su negocio"} · Simulador de cliente`}
          subtitulo={
            productos === 0
              ? "Cargue al menos un producto en Catálogo o Configurar negocio para probar cotizaciones reales"
              : "Escriba como cliente para verificar precios, envíos, pedidos y postventa"
          }
          claveSesion={`nova-probar-${s.tenantId}`}
        />
      </div>
    </div>
  );
}

export default function Probar() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Abriendo simulador…</p>}>
      <Contenido />
    </Suspense>
  );
}
