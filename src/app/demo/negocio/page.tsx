import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { db, schema } from "@/db";
import { leerCatalogo, leerTarifas } from "@/mastra/datos";
import { cargarNegocio } from "@/mastra/negocio";
import { plantillaDe } from "@/mastra/rubros";

export const metadata = { title: "ElectroHogar · configuración del negocio" };

/** Números largos (cuentas, teléfonos) se muestran enmascarados: esta página es pública y solo de lectura. */
const ocultarNumeros = (t: string) => t.replace(/\d[\d\s-]{5,}\d/g, (n) => `••••${n.replace(/\D/g, "").slice(-4)}`);

const Tarjeta = ({ titulo, nota, children }: { titulo: string; nota?: string; children: React.ReactNode }) => (
  <section className="rounded-xl bg-white p-4 shadow-sm">
    <h2 className="text-base font-semibold text-neutral-900">{titulo}</h2>
    {nota && <p className="mb-2 text-xs text-neutral-500">{nota}</p>}
    <div className="mt-2 text-sm text-neutral-800">{children}</div>
  </section>
);

async function Contenido() {
  await connection();
  const tenant = process.env.NOVA_DEMO_TENANT;
  if (!tenant) notFound();
  const [n, catalogo, tarifas, fuentes, fragmentos] = await Promise.all([
    cargarNegocio(tenant),
    leerCatalogo(tenant),
    leerTarifas(tenant),
    db.select().from(schema.fuentesConocimiento).where(and(eq(schema.fuentesConocimiento.tenantId, tenant), eq(schema.fuentesConocimiento.estado, "publicado"))).orderBy(asc(schema.fuentesConocimiento.id)),
    db.select().from(schema.fragmentos).where(eq(schema.fragmentos.tenantId, tenant)).orderBy(asc(schema.fragmentos.fuenteId), asc(schema.fragmentos.orden)),
  ]);
  const plantilla = plantillaDe(n.negocio?.rubro, n.plantilla);
  const porCategoria = new Map<string, number>();
  for (const p of catalogo) porCategoria.set(p.categoria, (porCategoria.get(p.categoria) ?? 0) + 1);
  const est = n.agente.estilo;

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#075e54] p-4 text-white">
        <div>
          <h1 className="text-lg font-semibold">{n.negocio.nombre}</h1>
          <p className="text-xs text-emerald-100">Así está configurado el negocio y su agente · vista de solo lectura</p>
        </div>
        <a href="/demo" className="rounded bg-white/15 px-3 py-1 text-sm hover:bg-white/25">← Volver al chat</a>
      </header>

      <div className="grid gap-3 md:grid-cols-2">
        <Tarjeta titulo="El negocio" nota="RF-01 · el agente sabe para quién trabaja">
          <p><b>Rubro:</b> {n.negocio.rubro}</p>
          <p><b>Ciudad:</b> {n.negocio.ciudad}</p>
          <p><b>Moneda:</b> {n.negocio.moneda}</p>
          <p><b>Estado:</b> {n.estado === "publicado" ? "publicado" : n.estado}</p>
          <p><b>Plantilla de rubro:</b> {plantilla.nombre ?? "general"}</p>
        </Tarjeta>

        <Tarjeta titulo="El agente" nota="RF-01 · identidad, tono y estilo">
          <p><b>Nombre:</b> {n.agente.nombre}</p>
          <p><b>Tono:</b> {n.agente.tono}</p>
          {est?.formalidad && <p><b>Trato:</b> {est.formalidad === "usted" ? "de usted" : "de tú"}</p>}
          {est?.detalle && <p><b>Detalle de respuestas:</b> {est.detalle}</p>}
          {est?.saludo && <p><b>Saludo:</b> «{est.saludo}»</p>}
        </Tarjeta>

        <Tarjeta titulo="Horario y ubicación">
          <p><b>Horario:</b> {n.horario_atencion.texto}</p>
          {n.ubicacion?.direccion && <p><b>Dirección:</b> {n.ubicacion.direccion}</p>}
          <p><b>Recojo en tienda:</b> {tarifas.recojo.direccion}</p>
        </Tarjeta>

        <Tarjeta titulo="Formas de pago" nota="RF-04 · el agente nunca confirma un pago: lo aprueba una persona (los números se ocultan aquí)">
          <ul className="space-y-1">
            {n.metodos_pago.map((m, i) => (
              <li key={i}><b>{m.nombre}:</b> {ocultarNumeros(m.detalle)}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-neutral-500">Pagos válidos a nombre de: {n.destinatarios_validos.join(", ")}</p>
        </Tarjeta>

        <Tarjeta titulo="Entrega y envío" nota="RF-13 · las tarifas salen de la base de datos, nunca del modelo">
          <p>{n.entrega?.delivery === false ? "Solo recojo en tienda." : "Recojo en tienda o delivery por zona:"}</p>
          <ul className="mt-1 grid grid-cols-2 gap-x-3">
            {tarifas.zonas.map((z) => (
              <li key={z.id}>{z.nombre}: Bs {z.costo_bs}</li>
            ))}
          </ul>
        </Tarjeta>

        <Tarjeta titulo="Reglas comerciales" nota="RF-11 · lo que decide una persona">
          <p><b>Mayoreo:</b> {n.politicas.mayoreo}</p>
          <p><b>Descuentos:</b> {n.politicas.descuentos}</p>
          <p><b>Pago:</b> {n.politicas.pago}</p>
          <p className="mt-1 text-xs text-neutral-500">Mayoreo, reclamos y descuentos pasan a una persona; el agente deja de contestar.</p>
        </Tarjeta>
      </div>

      <Tarjeta titulo={`Políticas del negocio (${fuentes.length})`} nota="RF-02 · el agente busca aquí y cita la política real; si no hay política, dice que no tiene el dato">
        <div className="space-y-2">
          {fuentes.map((f) => (
            <details key={f.id} className="rounded bg-neutral-50 px-2 py-1">
              <summary className="cursor-pointer font-medium">{f.titulo}</summary>
              <p className="whitespace-pre-wrap pt-1 text-neutral-700">{fragmentos.filter((x) => x.fuenteId === f.id).map((x) => x.texto).join("\n")}</p>
            </details>
          ))}
        </div>
      </Tarjeta>

      <Tarjeta titulo={`Catálogo (${catalogo.length} productos)`} nota="RF-02 · precios y stock reales de la base de datos; Nova solo los comunica">
        <p className="mb-2 text-xs text-neutral-600">{[...porCategoria].map(([c, k]) => `${c} (${k})`).join(" · ")}</p>
        <div className="max-h-[28rem] overflow-auto rounded border border-neutral-200">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-neutral-100">
              <tr><th className="p-1.5">Producto</th><th className="p-1.5">Marca</th><th className="p-1.5">Categoría</th><th className="p-1.5 text-right">Precio (Bs)</th><th className="p-1.5 text-right">Stock</th></tr>
            </thead>
            <tbody>
              {catalogo.map((p) => (
                <tr key={p.id} className="border-t border-neutral-100">
                  <td className="p-1.5">{p.nombre}</td><td className="p-1.5">{p.marca}</td><td className="p-1.5">{p.categoria}</td>
                  <td className="p-1.5 text-right">{p.precio_bs}</td><td className={`p-1.5 text-right ${p.stock === 0 ? "text-red-600" : ""}`}>{p.stock === 0 ? "agotado" : p.stock}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tarjeta>
    </div>
  );
}

export default function Negocio() {
  return (
    <main className="min-h-dvh bg-[#efeae2]">
      <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
        <Contenido />
      </Suspense>
    </main>
  );
}
