import { count, eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { db, schema } from "@/db";
import { horarioVacio, type Horario } from "@/mastra/configuracion";
import { sesionActual } from "@/panel/sesion";
import { despublicar, eliminarConocimiento, publicar, publicarConocimiento, quitarEquipo } from "./acciones";
import Asistente from "./asistente";
import { pendientesEnTexto } from "@/mastra/configurador";
import { BotonesCatalogo, FormConocimiento, FormEnvios, FormEquipo, FormHorario, FormNegocio, FormPagos, FormSubirCatalogo, FormUbicacion, TablaBorrador } from "./formularios";
import { contarBorrador, listarBorrador } from "@/mastra/catalogo";
import { listarFuentes } from "@/mastra/conocimiento";
import { salir } from "../panel/acciones";
import { listarEquipo } from "@/panel/cuentas";
import { puede } from "@/panel/permisos";

export const metadata = { title: "Mi negocio · Nova" };

export default function MiNegocio() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Cargando…</p>}>
      <Contenido />
    </Suspense>
  );
}

function Tarjeta({ titulo, hecho, abierta, ayuda, children }: { titulo: string; hecho: boolean; abierta?: boolean; ayuda: string; children: ReactNode }) {
  return (
    <details open={abierta ?? !hecho} className="rounded-lg bg-white shadow-sm">
      <summary className="flex cursor-pointer items-center justify-between gap-3 p-4">
        <span>
          <span className="font-semibold">{titulo}</span>
          <span className="block text-xs text-neutral-500">{ayuda}</span>
        </span>
        <span className={`rounded px-2 py-0.5 text-xs ${hecho ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{hecho ? "✔ Listo" : "Pendiente"}</span>
      </summary>
      <div className="border-t p-4">{children}</div>
    </details>
  );
}

async function Contenido() {
  const sesion = await sesionActual();
  if (!sesion) redirect("/panel/login");
  if (!puede(sesion.rol, "config")) redirect("/panel"); // un vendedor no configura el negocio

  const [n] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, sesion.tenantId));
  if (!n) redirect("/panel/login");
  const [{ productos }] = await db.select({ productos: count() }).from(schema.productos).where(eq(schema.productos.tenantId, n.tenantId));
  const borrador = await listarBorrador(n.tenantId);
  const pendientes = await contarBorrador(n.tenantId);
  const fuentes = await listarFuentes(n.tenantId);
  const equipo = await listarEquipo(n.tenantId);
  const zonas = await db.select().from(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, n.tenantId));

  const config = n.config as Record<string, any>;
  const ob = (n.onboarding ?? {}) as Record<string, boolean>;
  const ub = (n.ubicacion ?? { direccion: "", link: "", lat: null, lng: null }) as { direccion: string; link: string; lat: number | null; lng: number | null };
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
    <div className="min-h-screen bg-neutral-100">
      <main className="mx-auto max-w-3xl space-y-4 p-6 text-neutral-900">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">{n.nombre}</h1>
            <p className="text-sm text-neutral-500">
              Plan {n.plan} · {publicado ? "🟢 Publicado: su agente atiende" : "🟡 En preparación"} · {sesion.usuario}
            </p>
          </div>
          <form action={salir}><button className="rounded bg-neutral-200 px-3 py-1 text-sm">Salir</button></form>
        </header>

        <section className="rounded-lg bg-white p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium">Avance de la configuración</span>
            <span>{hechos} de {total}</span>
          </div>
          <div className="h-2 overflow-hidden rounded bg-neutral-200"><div className="h-full bg-[#075e54]" style={{ width: `${(hechos / total) * 100}%` }} /></div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link href="/probar" className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white">💬 Probar mi agente</Link>
            <Link href="/panel" className="rounded border border-neutral-300 px-4 py-2 text-sm">Pagos y casos</Link>
            {publicado ? (
              <form action={despublicar}><button className="rounded border border-red-300 px-4 py-2 text-sm text-red-700">Pausar mi agente</button></form>
            ) : (
              <form action={publicar}>
                <button disabled={!puedePublicar} className="rounded bg-[#075e54] px-4 py-2 text-sm font-medium text-white disabled:opacity-40">Publicar mi agente</button>
              </form>
            )}
          </div>
          {!publicado && !puedePublicar && <p className="mt-2 text-xs text-amber-800">Para publicar faltan: datos del negocio, horario y al menos un producto.</p>}
          {!publicado && puedePublicar && (!estado.pagos || !estado.envios) && <p className="mt-2 text-xs text-amber-800">Puede publicar, pero sin formas de pago o envíos Nova no podrá cerrar ventas completas.</p>}
        </section>

        <Asistente pendientesIniciales={pendientesEnTexto(ob, productos > 0)} />

        <Tarjeta titulo="1. Su negocio" hecho={estado.negocio} ayuda="Nombre, rubro, nombre y tono de su agente">
          <FormNegocio nombre={n.nombre} rubro={config.negocio?.rubro ?? ""} ciudad={config.negocio?.ciudad ?? ""} agente={config.agente?.nombre ?? "Nova"} tono={config.agente?.tono ?? ""} controlaStock={config.inventario?.controla_stock !== false} agenda={config.agenda?.activa !== false} />
        </Tarjeta>

        <Tarjeta titulo="2. Horario de atención" hecho={estado.horario} ayuda="Cuándo responde su equipo y cuándo se puede recoger">
          <FormHorario horario={horario} />
        </Tarjeta>

        <Tarjeta titulo="3. Ubicación" hecho={estado.ubicacion} ayuda="Dirección y mapa para que sus clientes lleguen">
          <FormUbicacion direccion={ub.direccion} link={ub.link} lat={ub.lat} lng={ub.lng} />
        </Tarjeta>

        <Tarjeta titulo="4. Catálogo" hecho={estado.catalogo} ayuda="Sus productos y precios">
          <p className="mb-3 text-sm text-neutral-600">Productos publicados (los que ve Nova): <strong>{productos}</strong></p>
          <FormSubirCatalogo />
          {pendientes > 0 && (
            <div className="mt-5 space-y-3 border-t pt-4">
              <h3 className="text-sm font-semibold">Para revisar ({pendientes})</h3>
              <p className="text-xs text-neutral-500">Esto es lo que entendí de su archivo. Corrija lo que haga falta; los productos sin precio no se publican.</p>
              <TablaBorrador filas={borrador.map((f) => ({ id: f.id, nombre: f.nombre, categoria: f.categoria, precioBs: f.precioBs, stock: f.stock, avisos: f.avisos as string[] }))} total={pendientes} />
              <BotonesCatalogo pendientes={pendientes} />
            </div>
          )}
        </Tarjeta>

        <Tarjeta titulo="5. Formas de pago" hecho={estado.pagos} ayuda="Cómo le pagan sus clientes (QR, transferencia…)">
          <FormPagos metodos={config.metodos_pago ?? []} destinatarios={((config.destinatarios_validos as string[]) ?? []).join(", ")} />
        </Tarjeta>

        <Tarjeta titulo="6. Entrega" hecho={estado.envios} ayuda="Recojo en tienda o delivery, y sus costos por zona">
          <FormEnvios delivery={config.entrega?.delivery ?? false} zonas={zonas.map((z) => ({ nombre: z.nombre, costo: z.costoBs }))} />
        </Tarjeta>

        <Tarjeta titulo="7. Políticas y preguntas frecuentes" hecho={fuentes.some((x) => x.estado === "publicado")} abierta={false} ayuda="Opcional: garantías, devoluciones, plazos… para que Nova responda con sus reglas reales">
          {fuentes.length > 0 && (
            <ul className="mb-4 space-y-2">
              {fuentes.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-neutral-200 p-2 text-sm">
                  <span>
                    <strong>{x.titulo}</strong> <span className="text-xs text-neutral-500">· {x.fragmentos} partes · {x.tipo}</span>
                    <span className={`ml-2 rounded px-2 py-0.5 text-xs ${x.estado === "publicado" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{x.estado === "publicado" ? "Publicado" : "Borrador"}</span>
                  </span>
                  <span className="flex gap-2">
                    {x.estado !== "publicado" && (
                      <form action={publicarConocimiento}><input type="hidden" name="id" value={x.id} /><button className="rounded bg-[#075e54] px-3 py-1 text-xs text-white">Publicar</button></form>
                    )}
                    <form action={eliminarConocimiento}><input type="hidden" name="id" value={x.id} /><button className="rounded border border-red-300 px-3 py-1 text-xs text-red-700">Eliminar</button></form>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <FormConocimiento />
        </Tarjeta>

        <Tarjeta titulo="8. Mi equipo" hecho={equipo.length > 1} abierta={false} ayuda="Personas que atienden los casos y citas (sin acceso a pagos ni a la configuración)">
          <ul className="mb-4 space-y-2">
            {equipo.map((p) => (
              <li key={p.id} className="flex items-center justify-between rounded border border-neutral-200 p-2 text-sm">
                <span><strong>{p.nombre}</strong> <span className="text-xs text-neutral-500">· {p.email} · {p.rol === "vendedor" ? "vendedor" : "dueño"}</span></span>
                {p.rol === "vendedor" && <form action={quitarEquipo}><input type="hidden" name="id" value={p.id} /><button className="rounded border border-red-300 px-3 py-1 text-xs text-red-700">Quitar</button></form>}
              </li>
            ))}
          </ul>
          <FormEquipo />
        </Tarjeta>
      </main>
    </div>
  );
}
