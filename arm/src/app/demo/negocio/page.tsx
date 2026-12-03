import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { db, schema } from "@/models/db";
import { leerCatalogo, leerTarifas } from "@/models/datos";
import { cargarNegocio } from "@/models/negocio";
import { plantillaDe } from "@nova/comun/rubros";

export const metadata = { title: "Ficha pública del negocio · ARM" };

/** Números largos (cuentas, teléfonos) se muestran enmascarados: esta página es pública y solo de lectura. */
const ocultarNumeros = (t: string) => t.replace(/\d[\d\s-]{5,}\d/g, (n) => `••••${n.replace(/\D/g, "").slice(-4)}`);

const Tarjeta = ({ titulo, nota, children }: { titulo: string; nota?: string; children: React.ReactNode }) => (
  <section className="rounded-xl border border-[var(--arm-border)] bg-white p-4">
    <h2 className="text-base font-semibold text-[#111917]">{titulo}</h2>
    {nota && <p className="mb-2 text-xs text-[var(--arm-muted)]">{nota}</p>}
    <div className="mt-2 text-sm text-[#2c3834]">{children}</div>
  </section>
);

async function Contenido() {
  await connection();
  const tenant = process.env.NOVA_DEMO_TENANT;
  if (!tenant) notFound();
  const chatDemoUrl = `${(process.env.NOVA_PUBLIC_URL ?? process.env.NOVA_URL ?? "http://localhost:3200").replace(/\/+$/, "")}/demo`;

  const [n, catalogo, tarifas, fuentes, fragmentos] = await Promise.all([
    cargarNegocio(tenant),
    leerCatalogo(tenant),
    leerTarifas(tenant),
    db
      .select()
      .from(schema.fuentesConocimiento)
      .where(and(eq(schema.fuentesConocimiento.tenantId, tenant), eq(schema.fuentesConocimiento.estado, "publicado")))
      .orderBy(asc(schema.fuentesConocimiento.id)),
    db
      .select()
      .from(schema.fragmentos)
      .where(eq(schema.fragmentos.tenantId, tenant))
      .orderBy(asc(schema.fragmentos.fuenteId), asc(schema.fragmentos.orden)),
  ]);
  const plantilla = plantillaDe(n.negocio?.rubro, n.plantilla);
  const porCategoria = new Map<string, number>();
  for (const p of catalogo) porCategoria.set(p.categoria, (porCategoria.get(p.categoria) ?? 0) + 1);
  const est = n.agente.estilo;

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0b5d4b] p-4 text-white">
        <div>
          <h1 className="text-lg font-semibold">{n.negocio.nombre}</h1>
          <p className="text-xs text-emerald-100">Así está configurado el negocio en el ARM · vista pública de solo lectura</p>
        </div>
        <a href={chatDemoUrl} className="rounded-lg bg-white/15 px-3 py-1.5 text-sm font-medium hover:bg-white/25">
          ← Volver al chat de Nova
        </a>
      </header>

      <div className="grid gap-3 md:grid-cols-2">
        <Tarjeta titulo="El negocio" nota="RF-01 · identidad oficial del comercio">
          <p><b>Rubro:</b> {n.negocio.rubro}</p>
          <p><b>Ciudad:</b> {n.negocio.ciudad}</p>
          <p><b>Moneda:</b> {n.negocio.moneda}</p>
          <p><b>Estado:</b> {n.estado === "publicado" ? "Publicado" : n.estado}</p>
          <p><b>Plantilla de rubro:</b> {plantilla.nombre ?? "general"}</p>
        </Tarjeta>

        <Tarjeta titulo="El agente" nota="RF-01 · personalidad y trato">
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

        <Tarjeta titulo="Formas de pago" nota="RF-04 · Nova nunca confirma pagos: los valida una persona (cuentas enmascaradas)">
          <ul className="space-y-1">
            {n.metodos_pago.map((m, i) => (
              <li key={i}><b>{m.nombre}:</b> {ocultarNumeros(m.detalle)}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-[var(--arm-muted)]">Pagos válidos a nombre de: {n.destinatarios_validos.join(", ")}</p>
        </Tarjeta>

        <Tarjeta titulo="Entrega y envío" nota="RF-13 · tarifas calculadas por el ARM">
          <p>{n.entrega?.delivery === false ? "Solo recojo en tienda." : "Recojo en tienda o delivery por zona:"}</p>
          <ul className="mt-1 grid grid-cols-2 gap-x-3">
            {tarifas.zonas.map((z) => (
              <li key={z.id} className="tabular-nums">{z.nombre}: Bs {z.costo_bs}</li>
            ))}
          </ul>
        </Tarjeta>

        <Tarjeta titulo="Reglas comerciales" nota="RF-11 · decisiones reservadas a personas">
          <p><b>Mayoreo:</b> {n.politicas.mayoreo}</p>
          <p><b>Descuentos:</b> {n.politicas.descuentos}</p>
          <p><b>Pago:</b> {n.politicas.pago}</p>
          <p className="mt-1 text-xs text-[var(--arm-muted)]">Mayoreo, reclamos, devoluciones y descuentos requieren intervención humana.</p>
        </Tarjeta>
      </div>

      <Tarjeta titulo={`Políticas del negocio (${fuentes.length})`} nota="RF-02 · fuentes publicadas que Nova consulta">
        <div className="space-y-2">
          {fuentes.map((f) => (
            <details key={f.id} className="rounded-lg border border-[var(--arm-border)] bg-[#f8faf9] px-3 py-2">
              <summary className="cursor-pointer font-medium text-[#111917]">{f.titulo}</summary>
              <p className="whitespace-pre-wrap pt-2 text-sm text-[#2c3834]">
                {fragmentos.filter((x) => x.fuenteId === f.id).map((x) => x.texto).join("\n")}
              </p>
            </details>
          ))}
        </div>
      </Tarjeta>

      <Tarjeta titulo={`Catálogo (${catalogo.length} productos)`} nota="RF-02 · precios y existencias reales en base de datos">
        <p className="mb-2 text-xs text-[var(--arm-muted)]">{[...porCategoria].map(([c, k]) => `${c} (${k})`).join(" · ")}</p>
        <div className="max-h-[28rem] overflow-auto rounded-lg border border-[var(--arm-border)]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#f2f5f3] text-[#2c3834]">
              <tr>
                <th className="p-2">Producto</th>
                <th className="p-2">Marca</th>
                <th className="p-2">Categoría</th>
                <th className="p-2 text-right">Precio (Bs)</th>
                <th className="p-2 text-right">Stock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--arm-border)]">
              {catalogo.map((p) => (
                <tr key={p.id}>
                  <td className="p-2 font-medium text-[#111917]">{p.nombre}</td>
                  <td className="p-2 text-[#2c3834]">{p.marca}</td>
                  <td className="p-2 text-[#2c3834]">{p.categoria}</td>
                  <td className="tabular-nums p-2 text-right font-medium text-[#111917]">{p.precio_bs}</td>
                  <td className={`tabular-nums p-2 text-right ${p.stock === 0 ? "font-semibold text-red-700" : "text-[#2c3834]"}`}>
                    {p.stock === 0 ? "Agotado" : p.stock}
                  </td>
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
    <main className="min-h-dvh bg-[var(--arm-bg)]">
      <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando ficha…</p>}>
        <Contenido />
      </Suspense>
    </main>
  );
}
