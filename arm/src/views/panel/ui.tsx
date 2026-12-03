import { urlChatNova } from "./nova-url";
import { EnVivo } from "./en-vivo";
import { and, eq, inArray, sql } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { db, schema } from "@/models/db";
import { hayControlDeStock } from "@/models/datos";
import { puede, type Accion } from "@/controllers/permisos";
import { sesionActual, type Sesion } from "@/controllers/sesion";
import { salir } from "../../controllers/panel";

export const bs = (n: number | null | undefined) =>
  n == null ? "—" : `Bs ${n.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const fechaCorta = (d: Date | string) =>
  new Date(d).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "short", timeZone: "America/La_Paz" });

/** Exige sesión y permiso; si no, redirige. Todas las páginas de gestión empiezan por aquí. */
export async function sesionConPermiso(accion: Accion): Promise<Sesion> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, accion)) redirect("/panel/login");
  return s;
}

export type Seccion = "pendientes" | "pedidos" | "catalogo" | "inventario" | "clientes" | "resumen" | "asistente";

function Icono({ nombre }: { nombre: Seccion | "config" | "probar" | "salir" }) {
  const cls = "h-4 w-4 shrink-0";
  switch (nombre) {
    case "pendientes":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      );
    case "pedidos":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
          <rect x="8" y="2" width="8" height="4" rx="1" />
          <path d="M8 11h8M8 16h5" />
        </svg>
      );
    case "catalogo":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
          <circle cx="7" cy="7" r="1.5" />
        </svg>
      );
    case "inventario":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
          <path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12" />
        </svg>
      );
    case "clientes":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "resumen":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 20V10M12 20V4M6 20v-6" />
        </svg>
      );
    case "asistente":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "config":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case "probar":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="5 3 19 12 5 21 5 3" />
        </svg>
      );
    case "salir":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" y1="12" x2="9" y2="12" />
        </svg>
      );
  }
}

async function resumenBarra(tenantId: string) {
  const [neg, [comps], [cots], [devs], [casos], [citas], [ents], prods] = await Promise.all([
    db.select({ nombre: schema.negocios.nombre, estado: schema.negocios.estado }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.comprobantes).where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.estado, "por_validar"))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.cotizacionesEnvio).where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.estado, "pendiente"))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.devoluciones).where(and(eq(schema.devoluciones.tenantId, tenantId), inArray(schema.devoluciones.estado, ["solicitada", "aprobada"]))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.tareasHumanas).where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.estado, "abierto"), eq(schema.tareasHumanas.silenciaAgente, true))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.citas).where(and(eq(schema.citas.tenantId, tenantId), eq(schema.citas.estado, "por_confirmar"))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.estado, "pagado"), sql`${schema.pedidos.entregaEstado} <> 'entregado'`)),
    db.select({ stock: schema.productos.stock, stockMinimo: schema.productos.stockMinimo }).from(schema.productos).where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true))),
  ]);

  const alertasStock = prods.filter(
    (p) => hayControlDeStock(p.stock) && (p.stock === 0 || (p.stockMinimo > 0 ? p.stock <= p.stockMinimo : p.stock <= 3)),
  ).length;
  const totalPendientes = (comps?.n ?? 0) + (cots?.n ?? 0) + (devs?.n ?? 0) + (casos?.n ?? 0) + (citas?.n ?? 0) + (ents?.n ?? 0);

  return {
    nombreNegocio: neg[0]?.nombre ?? tenantId,
    publicado: neg[0]?.estado === "publicado",
    totalPendientes,
    entregasActivas: ents?.n ?? 0,
    alertasStock,
  };
}

/** Compatibilidad: menú horizontal liviano por si una vista suelta lo invoca directamente. */
export function MenuPanel({ activa, rol }: { activa: Seccion; rol: string }) {
  const items: Array<{ clave: Seccion; href: string; texto: string }> = [
    { clave: "pendientes", href: "/panel", texto: "Atención hoy" },
    { clave: "pedidos", href: "/panel/pedidos", texto: "Pedidos" },
    { clave: "catalogo", href: "/panel/catalogo", texto: "Catálogo" },
    { clave: "inventario", href: "/panel/inventario", texto: "Inventario" },
    { clave: "clientes", href: "/panel/clientes", texto: "Clientes" },
    { clave: "resumen", href: "/panel/resumen", texto: "Resumen" },
    { clave: "asistente", href: "/panel/asistente", texto: "Consultar datos" },
  ];
  return (
    <nav className="flex flex-wrap gap-1.5 border-b border-[var(--arm-border)] pb-2 text-sm">
      {items.map((s) => (
        <Link
          key={s.clave}
          href={s.href}
          className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
            s.clave === activa ? "bg-[#0b5d4b] text-white" : "bg-white text-[#111917] hover:bg-[#eef1ef]"
          }`}
        >
          {s.texto}
        </Link>
      ))}
      {puede(rol, "config") && (
        <Link href="/mi-negocio" className="ml-auto rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-[#111917] hover:bg-[#eef1ef]">
          Configurar negocio
        </Link>
      )}
    </nav>
  );
}

/**
 * Marco principal unificado del ARM: barra lateral fija en escritorio, barra rápida en móvil,
 * identidad real del negocio, contadores de pendientes en tiempo real y cierre de sesión accesible desde cualquier pantalla.
 */
export async function MarcoPanel({
  activa,
  sesion,
  titulo,
  subtitulo,
  acciones,
  children,
}: {
  activa: Seccion;
  sesion: Sesion;
  titulo: string;
  subtitulo?: ReactNode;
  acciones?: ReactNode;
  children: ReactNode;
}) {
  const info = await resumenBarra(sesion.tenantId);

  const grupos: Array<{
    etiqueta: string;
    items: Array<{ clave: Seccion; href: string; texto: string; badge?: number; tonoBadge?: "urgente" | "aviso" }>;
  }> = [
    {
      etiqueta: "Operación diaria",
      items: [
        { clave: "pendientes", href: "/panel", texto: "Atención hoy", badge: info.totalPendientes, tonoBadge: "urgente" },
        { clave: "pedidos", href: "/panel/pedidos", texto: "Pedidos" },
      ],
    },
    {
      etiqueta: "Mercadería y clientes",
      items: [
        { clave: "catalogo", href: "/panel/catalogo", texto: "Catálogo y precios" },
        { clave: "inventario", href: "/panel/inventario", texto: "Inventario", badge: info.alertasStock, tonoBadge: "aviso" },
        { clave: "clientes", href: "/panel/clientes", texto: "Clientes" },
      ],
    },
    {
      etiqueta: "Análisis",
      items: [
        { clave: "resumen", href: "/panel/resumen", texto: "Resumen de ventas" },
        { clave: "asistente", href: "/panel/asistente", texto: "Consultar datos" },
      ],
    },
  ];

  const todosItems = grupos.flatMap((g) => g.items);

  return (
    <div className="min-h-dvh bg-[var(--arm-bg)] text-[var(--arm-ink)] lg:flex">
      {/* Sidebar escritorio */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[var(--arm-border)] bg-white lg:sticky lg:top-0 lg:flex lg:h-dvh">
        <div className="border-b border-[var(--arm-border)] px-5 py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded bg-[#0b5d4b] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-tight text-white">ARM</span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                info.publicado ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${info.publicado ? "bg-emerald-600" : "bg-amber-500"}`} />
              {info.publicado ? "Agente activo" : "En preparación"}
            </span>
          </div>
          <p className="mt-2 truncate text-base font-semibold text-[#111917]" title={info.nombreNegocio}>
            {info.nombreNegocio}
          </p>
          <p className="truncate text-xs text-[var(--arm-muted)]">{sesion.usuario}</p>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Navegación del negocio">
          {grupos.map((g) => (
            <div key={g.etiqueta}>
              <p className="mb-1.5 px-2.5 text-[11px] font-medium text-[var(--arm-muted)]">{g.etiqueta}</p>
              <ul className="space-y-0.5">
                {g.items.map((it) => {
                  const esActiva = it.clave === activa;
                  return (
                    <li key={it.clave}>
                      <Link
                        href={it.href}
                        className={`flex min-h-10 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors ${
                          esActiva
                            ? "bg-[#e6f3ef] text-[#0b5d4b]"
                            : "text-[#2c3834] hover:bg-[#f2f5f3] hover:text-[#111917]"
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icono nombre={it.clave} />
                          <span>{it.texto}</span>
                        </span>
                        {!!it.badge && it.badge > 0 && (
                          <span
                            className={`tabular-nums rounded-full px-2 py-0.5 text-xs font-semibold ${
                              it.tonoBadge === "urgente"
                                ? esActiva
                                  ? "bg-[#0b5d4b] text-white"
                                  : "bg-amber-100 text-amber-900"
                                : "bg-neutral-200 text-neutral-800"
                            }`}
                          >
                            {it.badge}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="space-y-1 border-t border-[var(--arm-border)] p-3 text-sm">
          {puede(sesion.rol, "config") && (
            <>
              <Link
                href={urlChatNova()} target="_blank" rel="noopener noreferrer"
                className="flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 font-medium text-[#2c3834] transition-colors hover:bg-[#f2f5f3]"
              >
                <Icono nombre="probar" />
                <span>Probar agente Nova</span>
              </Link>
              <Link
                href="/mi-negocio"
                className="flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 font-medium text-[#2c3834] transition-colors hover:bg-[#f2f5f3]"
              >
                <Icono nombre="config" />
                <span>Configurar negocio</span>
              </Link>
            </>
          )}
          <form action={salir}>
            <button
              type="submit"
              className="flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-700 transition-colors hover:bg-red-50"
            >
              <Icono nombre="salir" />
              <span>Cerrar sesión</span>
            </button>
          </form>
        </div>
      </aside>

      {/* Cabecera móvil + contenido */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-[var(--arm-border)] bg-white px-4 py-3 lg:hidden">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="rounded bg-[#0b5d4b] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">ARM</span>
                <span className="truncate text-sm font-semibold">{info.nombreNegocio}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {puede(sesion.rol, "config") && (
                <Link href="/mi-negocio" className="rounded-lg border border-[var(--arm-border)] px-2.5 py-1.5 text-xs font-medium">
                  Configurar
                </Link>
              )}
              <form action={salir}>
                <button type="submit" className="rounded-lg border border-[var(--arm-border)] px-2.5 py-1.5 text-xs font-medium text-red-700">
                  Salir
                </button>
              </form>
            </div>
          </div>
          <nav className="-mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-1" aria-label="Secciones">
            {todosItems.map((it) => {
              const esActiva = it.clave === activa;
              return (
                <Link
                  key={it.clave}
                  href={it.href}
                  className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                    esActiva ? "bg-[#0b5d4b] text-white" : "bg-[#f2f5f3] text-[#2c3834]"
                  }`}
                >
                  <span>{it.texto}</span>
                  {!!it.badge && it.badge > 0 && (
                    <span className={`tabular-nums rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${esActiva ? "bg-white/20 text-white" : "bg-amber-200 text-amber-950"}`}>
                      {it.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </header>

        <EnVivo />
        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--arm-border)] pb-4">
            <div className="space-y-1">
              <h1 className="text-2xl font-semibold tracking-tight text-[#111917]">{titulo}</h1>
              {subtitulo && <div className="max-w-2xl text-sm text-[var(--arm-muted)]">{subtitulo}</div>}
            </div>
            {acciones && <div className="flex flex-wrap items-center gap-2">{acciones}</div>}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}

export function Tarjeta({
  titulo,
  valor,
  nota,
  tono,
  href,
}: {
  titulo: string;
  valor: string;
  nota?: string;
  tono?: "ok" | "aviso" | "alerta";
  href?: string;
}) {
  const color =
    tono === "alerta" ? "text-red-700" : tono === "aviso" ? "text-amber-700" : "text-[#111917]";
  const borde =
    tono === "alerta"
      ? "border-red-200 bg-red-50/40"
      : tono === "aviso"
      ? "border-amber-200 bg-amber-50/40"
      : "border-[var(--arm-border)] bg-white";

  const contenido = (
    <>
      <p className="text-xs font-medium text-[var(--arm-muted)]">{titulo}</p>
      <p className={`tabular-nums mt-1.5 text-2xl font-semibold tracking-tight ${color}`}>{valor}</p>
      {nota && <p className="mt-1 text-xs text-[var(--arm-muted)]">{nota}</p>}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={`block rounded-xl border p-4 transition-colors hover:border-[#0b5d4b] ${borde}`}>
        {contenido}
      </Link>
    );
  }
  return <div className={`rounded-xl border p-4 ${borde}`}>{contenido}</div>;
}

export function AvisoBanner({ tipo, texto }: { tipo: "ok" | "aviso" | "error"; texto: string }) {
  const estilos =
    tipo === "ok"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : tipo === "error"
      ? "border-red-200 bg-red-50 text-red-900"
      : "border-amber-200 bg-amber-50 text-amber-950";
  return (
    <div role="status" className={`rounded-xl border px-4 py-3 text-sm font-medium ${estilos}`}>
      {texto}
    </div>
  );
}
