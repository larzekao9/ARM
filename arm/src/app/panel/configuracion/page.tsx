import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { leerConfiguracion } from "@/models/negocio";
import { listarFuentes } from "@/models/conocimiento";
import { horarioVacio } from "@/models/configuracion";
import { fotosDeProductos, urlPublicaTienda } from "@/models/catalogo";
import { leerPlan, leerSuscripcion, listarAccesosSoporteNegocio } from "@/models/plataforma";
import { estadoNegocioNova } from "@/services/plataforma-nova";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { publicarPolitica } from "../../../controllers/configuracion";
import { BotonEliminarPolitica, FormCambiarClave, FormEditarPolitica, FormEntrega, FormHorario, FormNegocio, FormPagos, FormPais, FormPolitica, FormTienda, FormUbicacion } from "../../../views/panel/configuracion";
import { BotonSubmit } from "../../../views/panel/controles";
import { MarcoPanel, fechaCorta, sesionConPermiso } from "../../../views/panel/ui";

export const metadata = { title: "Configuración · ARM" };

export default function Configuracion() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando configuración…</p>}>
      <Contenido />
    </Suspense>
  );
}

function Bloque({ id, titulo, ayuda, children }: { id?: string; titulo: string; ayuda: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 rounded-2xl border border-[var(--arm-border)] bg-white p-5">
      <h2 className="text-base font-semibold text-[var(--arm-ink)]">{titulo}</h2>
      <p className="mb-4 text-sm text-[var(--arm-muted)]">{ayuda}</p>
      <div className="space-y-6">{children}</div>
    </section>
  );
}

async function Contenido() {
  const s = await sesionConPermiso("config");
  const c = await leerConfiguracion(s.tenantId);
  if (!c) redirect("/panel/login");
  const [politicas, productos, accesosSoporte, suscripcion, nova] = await Promise.all([
    listarFuentes(s.tenantId),
    productosActivosCatalogo(s.tenantId),
    listarAccesosSoporteNegocio(s.tenantId, 20),
    leerSuscripcion(s.tenantId),
    estadoNegocioNova(s.tenantId),
  ]);
  const plan = await leerPlan(suscripcion.planId);
  const usadas = nova.ok ? nova.datos.conversaciones_mes : null;
  const fotos = await fotosDeProductos(s.tenantId, productos.map((p) => p.id));
  const visiblesSinFoto = productos.filter((p) => p.visibleClientes && (fotos.get(p.id)?.length ?? 0) === 0).length;
  const urlBase = urlPublicaTienda("x")?.replace(/\/tienda\/x$/, "") ?? null;

  return (
    <MarcoPanel activa="configuracion" sesion={s} titulo="Configuración" subtitulo="Los datos que el agente de WhatsApp lee de su negocio.">
      <div className="max-w-3xl space-y-5">
        <Bloque id="negocio" titulo="Negocio" ayuda="Nombre, rubro, dirección y horario.">
          <FormNegocio nombre={c.nombre} rubro={c.rubro} />
          <div id="pais" className="scroll-mt-20">
            <h3 className="mb-2 text-sm font-semibold text-[var(--arm-ink)]">País y moneda</h3>
            <FormPais pais={c.paisCodigo} moneda={c.moneda} productos={productos.length} />
          </div>
          <div id="direccion" className="scroll-mt-20">
            <h3 className="mb-2 text-sm font-semibold text-[var(--arm-ink)]">Dirección</h3>
            <FormUbicacion direccion={c.ubicacion?.direccion ?? ""} ciudad={c.ciudad} pais={c.pais} link={c.ubicacion?.link ?? ""} />
          </div>
          <div id="horario" className="scroll-mt-20">
            <h3 className="mb-2 text-sm font-semibold text-[var(--arm-ink)]">Horario de atención</h3>
            <FormHorario horario={c.horario ?? horarioVacio()} />
          </div>
        </Bloque>

        <Bloque id="cobro" titulo="Cobro" ayuda="Cómo le pagan. La validación del comprobante siempre la hace una persona.">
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
                    <span className={`ml-2 rounded-full px-2.5 py-0.5 text-xs font-medium ${p.estado === "publicado" ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]" : "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]"}`}>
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
                    <BotonEliminarPolitica id={p.id} titulo={p.titulo} />
                  </span>
                  <p className="max-h-48 w-full overflow-y-auto whitespace-pre-line break-words text-[var(--arm-muted)]">{p.texto}</p>
                  <FormEditarPolitica key={`${p.titulo}\n${p.texto}`} id={p.id} titulo={p.titulo} texto={p.texto} publicada={p.estado === "publicado"} />
                </li>
              ))}
            </ul>
          )}
          <FormPolitica />
        </Bloque>

        <Bloque id="tienda" titulo="Tienda web" ayuda="Página pública de catálogo para compartir por WhatsApp. Solo para mirar: los pedidos siguen en el chat.">
          <FormTienda
            activa={c.tienda.activa}
            slug={c.tienda.slug}
            whatsapp={c.tienda.whatsapp}
            urlBase={urlBase}
            visiblesSinFoto={visiblesSinFoto}
          />
        </Bloque>

        {plan && (
          <Bloque id="plan" titulo="Mi plan" ayuda="Lo que incluye su servicio. Para cambiarlo, escriba a soporte.">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-[var(--arm-muted)]">Plan</dt>
                <dd className="font-semibold">{plan.nombre}</dd>
              </div>
              <div>
                <dt className="text-[var(--arm-muted)]">Vence</dt>
                <dd className="font-semibold">{suscripcion.venceEn ? suscripcion.venceEn.split("-").reverse().join("/") : "Sin fecha de vencimiento"}</dd>
              </div>
              <div>
                <dt className="text-[var(--arm-muted)]">Productos</dt>
                <dd className="font-semibold">{productos.length} de {plan.maxProductos}</dd>
              </div>
              <div>
                <dt className="text-[var(--arm-muted)]">Conversaciones este mes</dt>
                <dd className="font-semibold">{usadas === null ? "Sin datos del agente ahora" : `${usadas} de ${plan.maxConversaciones}`}</dd>
              </div>
            </dl>
            {usadas !== null && plan.maxConversaciones > 0 && usadas >= plan.maxConversaciones * 0.8 && (
              <p className="text-sm font-medium text-[var(--arm-pend-soft-ink)]">
                {usadas >= plan.maxConversaciones
                  ? "Llegó al límite de su plan. Desde el 110 % los clientes nuevos pasan a una persona."
                  : "Está cerca del límite de conversaciones de su plan."}
              </p>
            )}
          </Bloque>
        )}

        <Bloque id="cuenta" titulo="Mi cuenta" ayuda="Cambie su clave de acceso. Al cambiarla se cerrarán las sesiones abiertas en otros equipos.">
          <FormCambiarClave email={s.usuario} esAdmin={s.rol === "admin"} />
        </Bloque>

        <Bloque id="soporte" titulo="Accesos de soporte" ayuda="Registro de cuándo y por qué soporte entró a mirar su panel (siempre en solo lectura).">
          {accesosSoporte.length === 0 ? (
            <p className="text-sm text-[var(--arm-muted)]">Nadie de soporte ha entrado a su cuenta.</p>
          ) : (
            <ul className="divide-y divide-[var(--arm-border)] text-sm">
              {accesosSoporte.map((a) => (
                <li key={a.id} className="py-2">
                  <strong>{a.adminNombre}</strong> · {fechaCorta(a.creado)}
                  <p className="text-xs text-[var(--arm-muted)]">{a.motivo}</p>
                </li>
              ))}
            </ul>
          )}
        </Bloque>
      </div>
    </MarcoPanel>
  );
}
