import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { leerConfiguracion } from "@/models/negocio";
import { listarFuentes } from "@/models/conocimiento";
import { horarioVacio } from "@/models/configuracion";
import { fotosDeProductos, urlPublicaTienda } from "@/models/catalogo";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { eliminarPolitica, publicarPolitica } from "../../../controllers/configuracion";
import { FormEditarPolitica, FormEntrega, FormHorario, FormNegocio, FormPagos, FormPolitica, FormTienda, FormUbicacion } from "../../../views/panel/configuracion";
import { BotonSubmit } from "../../../views/panel/controles";
import { MarcoPanel, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Configuración · ARM" };

export default function Configuracion() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando configuración…</p>}>
      <Contenido />
    </Suspense>
  );
}

function Bloque({ titulo, ayuda, children }: { titulo: string; ayuda: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
      <h2 className="text-base font-semibold text-[#111917]">{titulo}</h2>
      <p className="mb-4 text-xs text-[var(--arm-muted)]">{ayuda}</p>
      <div className="space-y-6">{children}</div>
    </section>
  );
}

async function Contenido() {
  const s = await sesionConPermiso("config");
  const c = await leerConfiguracion(s.tenantId);
  if (!c) redirect("/panel/login");
  const [politicas, productos] = await Promise.all([
    listarFuentes(s.tenantId),
    productosActivosCatalogo(s.tenantId),
  ]);
  const fotos = await fotosDeProductos(s.tenantId, productos.map((p) => p.id));
  const visiblesSinFoto = productos.filter((p) => p.visibleClientes && (fotos.get(p.id)?.length ?? 0) === 0).length;
  const urlBase = urlPublicaTienda("x")?.replace(/\/tienda\/x$/, "") ?? null;

  return (
    <MarcoPanel activa="configuracion" sesion={s} titulo="Configuración" subtitulo="Los datos que el agente de WhatsApp lee de su negocio.">
      <div className="max-w-3xl space-y-5">
        <Bloque titulo="Negocio" ayuda="Nombre, rubro, dirección y horario.">
          <FormNegocio nombre={c.nombre} rubro={c.rubro} />
          <div>
            <h3 className="mb-2 text-sm font-semibold text-[#111917]">Dirección</h3>
            <FormUbicacion direccion={c.ubicacion?.direccion ?? ""} ciudad={c.ciudad} pais={c.pais} link={c.ubicacion?.link ?? ""} />
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-[#111917]">Horario de atención</h3>
            <FormHorario horario={c.horario ?? horarioVacio()} />
          </div>
        </Bloque>

        <Bloque titulo="Cobro" ayuda="Cómo le pagan. La validación del comprobante siempre la hace una persona.">
          <FormPagos {...c.pagos} />
        </Bloque>

        <Bloque titulo="Entrega" ayuda="Cómo recibe el cliente su pedido.">
          <FormEntrega delivery={c.delivery} />
        </Bloque>

        <Bloque titulo="Políticas" ayuda="Garantías, devoluciones, descuentos y preguntas frecuentes. El agente solo usa las publicadas.">
          {politicas.length > 0 && (
            <ul className="space-y-2">
              {politicas.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm">
                  <span>
                    <strong>{p.titulo}</strong>
                    <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${p.estado === "publicado" ? "bg-emerald-50 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
                      {p.estado === "publicado" ? "Publicada" : "Borrador"}
                    </span>
                  </span>
                  <span className="flex gap-2">
                    {p.estado !== "publicado" && (
                      <form action={publicarPolitica}>
                        <input type="hidden" name="id" value={p.id} />
                        <BotonSubmit chico cargandoTexto="…">Publicar</BotonSubmit>
                      </form>
                    )}
                    <form action={eliminarPolitica}>
                      <input type="hidden" name="id" value={p.id} />
                      <BotonSubmit chico variante="peligro" confirmar={`¿Eliminar «${p.titulo}»?`} cargandoTexto="…">Eliminar</BotonSubmit>
                    </form>
                  </span>
                  <p className="max-h-48 w-full overflow-y-auto whitespace-pre-line break-words text-[var(--arm-muted)]">{p.texto}</p>
                  <FormEditarPolitica key={`${p.titulo}\n${p.texto}`} id={p.id} titulo={p.titulo} texto={p.texto} publicada={p.estado === "publicado"} />
                </li>
              ))}
            </ul>
          )}
          <FormPolitica />
        </Bloque>

        <Bloque titulo="Tienda web" ayuda="Página pública de catálogo para compartir por WhatsApp. Solo para mirar: los pedidos siguen en el chat.">
          <FormTienda
            activa={c.tienda.activa}
            slug={c.tienda.slug}
            whatsapp={c.tienda.whatsapp}
            urlBase={urlBase}
            visiblesSinFoto={visiblesSinFoto}
          />
        </Bloque>
      </div>
    </MarcoPanel>
  );
}
