import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { datosMiNegocio } from "@/controllers/consultas";
import { contarBorrador, listarBorrador } from "@/models/catalogo";
import { horarioVacio, type Horario } from "@/models/configuracion";
import { pendientesEnTexto } from "@/services/ia/configurador";
import { listarFuentes } from "@/models/conocimiento";
import { puede } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";
import { salir } from "../../controllers/panel";
import { BotonSubmit } from "../../views/panel/controles";
import { despublicar, eliminarConocimiento, publicar, publicarConocimiento } from "../../controllers/mi-negocio";
import Asistente from "../../views/mi-negocio/asistente";
import {
  BotonesCatalogo,
  FormConocimiento,
  FormEnvios,
  FormHorario,
  FormNegocio,
  FormPagos,
  FormSubirCatalogo,
  FormUbicacion,
  TablaBorrador,
} from "../../views/mi-negocio/formularios";

export const metadata = { title: "Configurar negocio · ARM" };

export default function MiNegocio() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando configuración…</p>}>
      <Contenido />
    </Suspense>
  );
}

function PasoConfig({
  numero,
  titulo,
  hecho,
  abierta,
  ayuda,
  opcional,
  children,
}: {
  numero: number;
  titulo: string;
  hecho: boolean;
  abierta?: boolean;
  ayuda: string;
  opcional?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open={abierta ?? !hecho}
      className="group rounded-xl border border-[var(--arm-border)] bg-white transition-colors open:border-[#0b5d4b]"
    >
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-5 py-4 select-none">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
              hecho ? "bg-emerald-100 text-emerald-800" : "bg-[#eef1ef] text-[#2c3834]"
            }`}
          >
            {numero}
          </span>
          <div>
            <span className="text-sm font-semibold text-[#111917]">{titulo}</span>
            <span className="mt-0.5 block text-xs text-[var(--arm-muted)]">{ayuda}</span>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
            hecho
              ? "bg-emerald-50 text-emerald-800"
              : opcional
              ? "bg-[#f0f3f1] text-[var(--arm-muted)]"
              : "bg-amber-100 text-amber-900"
          }`}
        >
          {hecho ? "Completado" : opcional ? "Opcional" : "Pendiente"}
        </span>
      </summary>
      <div className="border-t border-[var(--arm-border)] p-5">{children}</div>
    </details>
  );
}

async function Contenido() {
  const sesion = await sesionActual();
  if (!sesion) redirect("/panel/login");
  if (!puede(sesion.rol, "config")) redirect("/panel");

  const datos = await datosMiNegocio(sesion.tenantId);
  if (!datos) redirect("/panel/login");
  const { negocio: n, productos, zonas } = datos;
  const borrador = await listarBorrador(n.tenantId);
  const pendientes = await contarBorrador(n.tenantId);
  const fuentes = await listarFuentes(n.tenantId);

  const config = n.config as Record<string, any>;
  const ob = (n.onboarding ?? {}) as Record<string, boolean>;
  const ub = (n.ubicacion ?? { direccion: "", link: "", lat: null, lng: null }) as {
    direccion: string;
    link: string;
    lat: number | null;
    lng: number | null;
  };
  const horario = ((n.horario as Horario | null) ?? horarioVacio()) as Horario;

  const estado = {
    negocio: !!ob.negocio,
    horario: !!ob.horario,
    ubicacion: !!ob.ubicacion,
    catalogo: productos > 0,
    pagos: !!ob.pagos,
    envios: !!ob.envios,
  };
  const hechos = Object.values(estado).filter(Boolean).length;
  const total = Object.keys(estado).length;
  const puedePublicar = estado.negocio && estado.horario && estado.catalogo;
  const publicado = n.estado === "publicado";

  return (
    <div className="min-h-dvh bg-[var(--arm-bg)] text-[#111917]">
      {/* Barra superior unificada con el panel */}
      <header className="sticky top-0 z-20 border-b border-[var(--arm-border)] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/panel"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-xs font-medium text-[#111917] hover:bg-[#f2f5f3]"
            >
              ← Panel operativo
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold text-[#111917]">{n.nombre}</h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    publicado ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${publicado ? "bg-emerald-600" : "bg-amber-500"}`} />
                  {publicado ? "Negocio publicado" : "En preparación"}
                </span>
              </div>
              <p className="text-[11px] text-[var(--arm-muted)]">
                Plan {n.plan} · {sesion.usuario}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <form action={salir}>
              <button
                type="submit"
                className="min-h-9 cursor-pointer rounded-lg border border-[var(--arm-border)] px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
              >
                Salir
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-6">
        {/* Tarjeta de estado y publicación */}
        <section className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111917]">Configuración del negocio</h2>
              <p className="text-xs text-[var(--arm-muted)]">
                Todo lo que defina aquí es la información oficial de su negocio.
              </p>
            </div>
            <span className="tabular-nums rounded-full bg-[#eef1ef] px-3 py-1 text-xs font-semibold text-[#111917]">
              {hechos} de {total} pasos listos
            </span>
          </div>

          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#eef1ef]">
            <div className="h-full rounded-full bg-[#0b5d4b] transition-all" style={{ width: `${(hechos / total) * 100}%` }} />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--arm-border)] pt-4">
            <div className="text-xs text-[var(--arm-muted)]">
              {!publicado && !puedePublicar && (
                <span className="font-medium text-amber-800">
                  Para publicar necesita completar al menos: datos del negocio, horario y 1 producto en catálogo.
                </span>
              )}
              {!publicado && puedePublicar && (!estado.pagos || !estado.envios) && (
                <span className="font-medium text-amber-800">
                  Ya puede publicar, aunque le recomendamos configurar formas de pago y entrega para cerrar ventas completas.
                </span>
              )}
              {publicado && (
                <span className="font-medium text-emerald-800">
                  Su negocio está publicado.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {publicado ? (
                <form action={despublicar}>
                  <BotonSubmit
                    variante="peligro"
                    chico
                    confirmar="¿Pausar el negocio? Volverá a estado «En preparación» hasta que lo publique de nuevo."
                    cargandoTexto="Pausando…"
                  >
                    Pausar negocio
                  </BotonSubmit>
                </form>
              ) : (
                <form action={publicar}>
                  <BotonSubmit disabled={!puedePublicar} cargandoTexto="Publicando…">
                    Publicar mi negocio
                  </BotonSubmit>
                </form>
              )}
            </div>
          </div>
        </section>

        <Asistente pendientesIniciales={pendientesEnTexto(ob, productos > 0)} />

        <PasoConfig numero={1} titulo="Datos del negocio" hecho={estado.negocio} ayuda="Nombre comercial, rubro, ciudad y reglas operativas">
          <FormNegocio
            nombre={n.nombre}
            rubro={config.negocio?.rubro ?? ""}
            ciudad={config.negocio?.ciudad ?? ""}
            controlaStock={config.inventario?.controla_stock !== false}
            agenda={config.agenda?.activa !== false}
          />
        </PasoConfig>

        <PasoConfig numero={2} titulo="Horario de atención" hecho={estado.horario} ayuda="Días y franjas en que atiende su equipo y se permiten recojos">
          <FormHorario horario={horario} />
        </PasoConfig>

        <PasoConfig numero={3} titulo="Ubicación física" hecho={estado.ubicacion} ayuda="Dirección y enlace de mapa para clientes que recogen en tienda">
          <FormUbicacion direccion={ub.direccion} link={ub.link} lat={ub.lat} lng={ub.lng} />
        </PasoConfig>

        <PasoConfig numero={4} titulo="Carga masiva de catálogo" hecho={estado.catalogo} ayuda="Importación desde Excel, CSV o PDF con revisión en borrador">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-[#2c3834]">
              Productos publicados actualmente: <strong className="tabular-nums text-[#111917]">{productos}</strong>
            </p>
            <Link href="/panel/catalogo" className="text-xs font-medium text-[#0b5d4b] underline">
              Editar precios o crear producto suelto en Catálogo →
            </Link>
          </div>
          <FormSubirCatalogo />
          {pendientes > 0 && (
            <div className="mt-5 space-y-3 border-t border-[var(--arm-border)] pt-4">
              <h3 className="text-sm font-semibold text-[#111917]">Borrador por revisar ({pendientes})</h3>
              <p className="text-xs text-[var(--arm-muted)]">
                Revise lo extraído de su archivo antes de publicarlo. Los ítems sin precio válido no se publicarán.
              </p>
              <TablaBorrador
                filas={borrador.map((f) => ({
                  id: f.id,
                  nombre: f.nombre,
                  categoria: f.categoria,
                  precioBs: f.precioBs,
                  stock: f.stock,
                  avisos: f.avisos as string[],
                }))}
                total={pendientes}
              />
              <BotonesCatalogo pendientes={pendientes} />
            </div>
          )}
        </PasoConfig>

        <PasoConfig numero={5} titulo="Formas de pago" hecho={estado.pagos} ayuda="QR (titular y número de cuenta) o efectivo. La validación del comprobante siempre es humana">
          <FormPagos
            qr={((config.metodos_pago ?? []) as Array<{ tipo: string }>).some((m) => m.tipo === "qr")}
            titular={(config.cuenta_qr as { titular?: string } | undefined)?.titular ?? ((config.destinatarios_validos as string[]) ?? [])[0] ?? ""}
            cuenta={(config.cuenta_qr as { numero?: string } | undefined)?.numero ?? ""}
            efectivo={((config.metodos_pago ?? []) as Array<{ tipo: string }>).some((m) => m.tipo === "efectivo")}
            vigenteHasta={(config.cuenta_qr as { vigenteHasta?: string } | undefined)?.vigenteHasta}
            tieneImagen={!!(config.cuenta_qr as { imagenRef?: string } | undefined)?.imagenRef}
          />
        </PasoConfig>

        <PasoConfig numero={6} titulo="Modalidades y tarifas de entrega" hecho={estado.envios} ayuda="Recojo en tienda y tarifas fijas de delivery por zona">
          <FormEnvios delivery={config.entrega?.delivery ?? false} zonas={zonas.map((z) => ({ nombre: z.nombre, costo: z.costoBs }))} />
        </PasoConfig>

        <PasoConfig
          numero={7}
          titulo="Políticas, garantías y preguntas frecuentes"
          hecho={fuentes.some((x) => x.estado === "publicado")}
          abierta={false}
          opcional
          ayuda="Documentos con sus políticas de devoluciones y garantías"
        >
          {fuentes.length > 0 && (
            <ul className="mb-4 space-y-2">
              {fuentes.map((x) => (
                <li
                  key={x.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--arm-border)] bg-[#f8faf9] px-3 py-2 text-sm"
                >
                  <div>
                    <strong className="text-[#111917]">{x.titulo}</strong>{" "}
                    <span className="text-xs text-[var(--arm-muted)]">
                      · {x.fragmentos} fragmentos · {x.tipo}
                    </span>
                    <span
                      className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        x.estado === "publicado" ? "bg-emerald-50 text-emerald-800" : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      {x.estado === "publicado" ? "Publicado" : "Borrador"}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {x.estado !== "publicado" && (
                      <form action={publicarConocimiento}>
                        <input type="hidden" name="id" value={x.id} />
                        <BotonSubmit chico cargandoTexto="…">
                          Publicar
                        </BotonSubmit>
                      </form>
                    )}
                    <form action={eliminarConocimiento}>
                      <input type="hidden" name="id" value={x.id} />
                      <BotonSubmit chico variante="peligro" confirmar={`¿Eliminar "${x.titulo}"?`} cargandoTexto="…">
                        Eliminar
                      </BotonSubmit>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <FormConocimiento />
        </PasoConfig>
      </main>
    </div>
  );
}
