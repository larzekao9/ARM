import { fijarLocal, localEnPantalla } from "@/controllers/local";
import { ProveedorLocal } from "./moneda";
import { formatearMonto } from "@nova/comun/moneda";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { resumenBarraPanel } from "@/controllers/consultas";
import { avisoDelServicio, leerSuscripcion } from "@/models/plataforma";
import { puede, type Accion } from "@/controllers/permisos";
import { sesionActual, type Sesion } from "@/controllers/sesion";
import { salir, salirSoporte } from "@/controllers/panel";
import { BarraMovil } from "./barra-movil";
import { EnVivo } from "./en-vivo";
import type { Seccion } from "./secciones";

export type { Seccion } from "./secciones";

export const bs = (n: number | null | undefined) =>
  n == null ? "—" : formatearMonto(n, localEnPantalla().moneda);

export const fechaCorta = (d: Date | string) =>
  new Date(d).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "short", timeZone: localEnPantalla().zona });

/** Exige sesión y permiso; si no, redirige. Todas las páginas de gestión empiezan por aquí. */
export async function sesionConPermiso(accion: Accion): Promise<Sesion> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, accion)) redirect("/panel/login");
  await fijarLocal(s.tenantId);
  return s;
}

function Icono({ nombre }: { nombre: Seccion | "salir" }) {
  const cls = "h-4 w-4 shrink-0";
  switch (nombre) {
    case "pendientes":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      );
    case "conversaciones":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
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
    case "ventas":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20M7 15h2M13 15h4" />
        </svg>
      );
    case "catalogo":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
          <circle cx="7" cy="7" r="1.5" />
        </svg>
      );
    case "ofertas":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="19" y1="5" x2="5" y2="19" />
          <circle cx="6.5" cy="6.5" r="2.5" />
          <circle cx="17.5" cy="17.5" r="2.5" />
        </svg>
      );
    case "inventario":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
          <path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12" />
        </svg>
      );
    case "eventos":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M22 2L11 13" />
          <path d="M22 2l-7 20-4-9-9-4 20-7z" />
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
    case "agente":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="11" width="18" height="10" rx="2" />
          <circle cx="12" cy="5" r="2" />
          <path d="M12 7v4" />
          <line x1="8" y1="16" x2="8" y2="16" />
          <line x1="16" y1="16" x2="16" y2="16" />
        </svg>
      );
    case "configuracion":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="8" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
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

/**
 * Marco principal unificado del ARM: barra lateral verde en escritorio, barra inferior fija de 5 accesos en celular,
 * y modo especial `chat` a 100dvh en celular.
 */
export async function MarcoPanel({
  activa,
  sesion,
  titulo,
  subtitulo,
  acciones,
  modo = "normal",
  children,
}: {
  activa: Seccion;
  sesion: Sesion;
  titulo: string;
  subtitulo?: ReactNode;
  acciones?: ReactNode;
  modo?: "normal" | "chat";
  children: ReactNode;
}) {
  const [info, suscripcion] = await Promise.all([resumenBarraPanel(sesion.tenantId), leerSuscripcion(sesion.tenantId)]);
  const aviso = avisoDelServicio(suscripcion);
  const puedeConfig = puede(sesion.rol, "config");

  const grupos: Array<{
    etiqueta: string;
    items: Array<{ clave: Seccion; href: string; texto: string; badge?: number }>;
  }> = [
    {
      etiqueta: "Operación diaria",
      items: [
        { clave: "pendientes", href: "/panel", texto: "Hoy", badge: info.totalPendientes },
        { clave: "conversaciones", href: "/panel/conversaciones", texto: "Chats", badge: info.pidenPersona },
        { clave: "pedidos", href: "/panel/pedidos", texto: "Pedidos" },
        { clave: "ventas", href: "/panel/ventas", texto: "Ventas" },
      ],
    },
    {
      etiqueta: "Productos y clientes",
      items: [
        { clave: "catalogo", href: "/panel/catalogo", texto: "Catálogo y precios" },
        { clave: "ofertas", href: "/panel/ofertas", texto: "Ofertas" },
        { clave: "inventario", href: "/panel/inventario", texto: "Inventario", badge: info.alertasStock },
        { clave: "clientes", href: "/panel/clientes", texto: "Clientes" },
      ],
    },
    {
      etiqueta: "Reportes",
      items: [
        { clave: "resumen", href: "/panel/resumen", texto: "Resumen de ventas" },
        { clave: "asistente", href: "/panel/asistente", texto: "Consultar datos" },
      ],
    },
    {
      etiqueta: "Mi negocio",
      items: [
        { clave: "agente", href: "/panel/agente", texto: "Mi agente" },
        { clave: "eventos", href: "/panel/eventos", texto: "Avisos a clientes" },
        ...(puedeConfig ? [{ clave: "configuracion" as const, href: "/panel/configuracion", texto: "Configuración" }] : []),
      ],
    },
  ];

  const masItemsMovil = grupos
    .flatMap((g) => g.items)
    .filter((i) => !["pendientes", "conversaciones", "ventas", "pedidos"].includes(i.clave));

  const esChat = modo === "chat";
  const minutosSoporte = sesion.rol === "soporte" ? (sesion.soporteMinutosRestantes ?? null) : null;

  return (
    <ProveedorLocal local={{ ...localEnPantalla() }}>
      {sesion.rol === "soporte" && (
        <div
          role="status"
          className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-2 text-xs font-medium text-white"
        >
          <span>
            Soporte · viendo {info.nombreNegocio} · solo lectura
            {minutosSoporte !== null ? ` · quedan ${minutosSoporte} min` : ""}
          </span>
          <form action={salirSoporte}>
            <button
              type="submit"
              className="min-h-9 cursor-pointer rounded-md border border-white/30 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/15"
            >
              Salir
            </button>
          </form>
        </div>
      )}
      <div
        className={`bg-[var(--arm-bg)] text-[var(--arm-ink)] lg:flex ${
          esChat ? "flex h-dvh flex-col overflow-hidden lg:h-auto lg:min-h-dvh lg:flex-row lg:overflow-visible" : "min-h-dvh"
        }`}
      >
      {/* Sidebar escritorio (verde profundo) */}
      <aside className="hidden w-64 shrink-0 flex-col bg-[var(--arm-nav)] text-[var(--arm-nav-ink)] lg:sticky lg:top-0 lg:flex lg:h-dvh">
        <div className="border-b border-white/15 px-5 py-4">
          <span className="rounded bg-white/15 px-2 py-0.5 font-mono text-xs font-semibold tracking-tight text-white">
            ARM
          </span>
          <p className="mt-2 truncate text-base font-semibold text-white" title={info.nombreNegocio}>
            {info.nombreNegocio}
          </p>
          <p className="truncate text-xs text-[var(--arm-nav-ink)]/80">{sesion.usuario}</p>
        </div>

        <nav className="flex-1 space-y-3.5 overflow-y-auto px-3 py-3" aria-label="Navegación del negocio">
          {grupos.map((g) => (
            <div key={g.etiqueta}>
              <p className="mb-1.5 px-2.5 text-xs font-medium text-[var(--arm-nav-ink)]/75">{g.etiqueta}</p>
              <ul className="space-y-0.5">
                {g.items.map((it) => {
                  const esActiva = it.clave === activa;
                  const aria =
                    it.badge && it.badge > 0
                      ? `${it.texto}, ${it.badge} ${it.badge === 1 ? "pendiente" : "pendientes"}`
                      : it.texto;
                  return (
                    <li key={it.clave}>
                      <Link
                        href={it.href}
                        aria-current={esActiva ? "page" : undefined}
                        aria-label={aria}
                        className={`flex min-h-10 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] ${
                          esActiva
                            ? "bg-white font-semibold text-[var(--arm-brand)]"
                            : "text-[var(--arm-nav-ink)] hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icono nombre={it.clave} />
                          <span>{it.texto}</span>
                        </span>
                        {!!it.badge && it.badge > 0 && (
                          <span
                            aria-hidden="true"
                            className="tabular-nums rounded-full bg-[var(--arm-pend)] px-2 py-0.5 text-xs font-bold text-[var(--arm-pend-ink)]"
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

        <div className="border-t border-white/15 p-3 text-sm">
          <form action={salir}>
            <button
              type="submit"
              className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left font-medium text-[var(--arm-nav-ink)] transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
            >
              <Icono nombre="salir" />
              <span>Cerrar sesión</span>
            </button>
          </form>
        </div>
      </aside>

      {/* Contenido + cabecera móvil compacta */}
      <div className={`flex min-w-0 flex-1 flex-col ${esChat ? "min-h-0 overflow-hidden lg:overflow-visible" : ""}`}>
        {!esChat && (
          <header className="flex items-center justify-between gap-2 bg-[var(--arm-nav)] px-4 py-2.5 text-white lg:hidden">
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-white">ARM</span>
              <span className="truncate text-sm font-semibold">{info.nombreNegocio}</span>
            </div>
            <span className="truncate text-xs text-[var(--arm-nav-ink)]">{sesion.usuario}</span>
          </header>
        )}

        {aviso && !esChat && (
          <p
            role="status"
            className={`border-b px-4 py-2.5 text-sm sm:px-6 lg:px-8 ${
              aviso.nivel === "visible"
                ? "border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] font-medium text-[var(--arm-pend-soft-ink)]"
                : "border-[var(--arm-border)] bg-white text-[var(--arm-muted)]"
            }`}
          >
            {aviso.texto}
          </p>
        )}

        <EnVivo />

        <main
          className={
            esChat
              ? "mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-3 px-3 py-2.5 sm:px-6 lg:space-y-6 lg:px-8 lg:py-6"
              : "mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 pt-5 pb-24 sm:px-6 lg:px-8 lg:py-6"
          }
        >
          <div
            className={`flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arm-border)] ${
              esChat ? "pb-2.5 lg:pb-4" : "pb-4"
            }`}
          >
            <div className="min-w-0 space-y-0.5">
              <h1 className={esChat ? "truncate text-lg font-semibold text-[var(--arm-ink)] lg:text-2xl" : "text-2xl font-bold tracking-tight text-[var(--arm-ink)]"}>
                {titulo}
              </h1>
              {subtitulo && <div className="max-w-2xl text-sm text-[var(--arm-muted)]">{subtitulo}</div>}
            </div>
            {acciones && <div className="flex flex-wrap items-center gap-2">{acciones}</div>}
          </div>
          {children}
        </main>
      </div>

      {!esChat && (
        <BarraMovil
          activa={activa}
          nombreNegocio={info.nombreNegocio}
          usuario={sesion.usuario}
          totalHoy={info.totalPendientes}
          pidenPersona={info.pidenPersona}
          masItems={masItemsMovil}
        />
      )}
    </div>
    </ProveedorLocal>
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
    tono === "alerta"
      ? "text-[var(--arm-danger)]"
      : tono === "aviso"
        ? "text-[var(--arm-pend-soft-ink)]"
        : "text-[var(--arm-ink)]";
  const borde =
    tono === "alerta"
      ? "border-[var(--arm-danger)]/40 bg-[var(--arm-danger-soft)]/50"
      : tono === "aviso"
        ? "border-[var(--arm-pend)] bg-[var(--arm-pend-soft)]/50"
        : "border-[var(--arm-border)] bg-white";

  const contenido = (
    <>
      <p className="text-sm font-medium text-[var(--arm-muted)]">{titulo}</p>
      <p className={`tabular-nums mt-1.5 break-words text-lg font-bold tracking-tight sm:text-2xl ${color}`}>{valor}</p>
      {nota && <p className="mt-1 text-xs text-[var(--arm-muted)]">{nota}</p>}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={`block rounded-xl border p-4 transition-colors hover:border-[var(--arm-brand)] ${borde}`}>
        {contenido}
      </Link>
    );
  }
  return <div className={`rounded-xl border p-4 ${borde}`}>{contenido}</div>;
}

export function AvisoBanner({ tipo, texto }: { tipo: "ok" | "aviso" | "error"; texto: string }) {
  const estilos =
    tipo === "ok"
      ? "border-[var(--arm-brand)]/30 bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
      : tipo === "error"
        ? "border-[var(--arm-danger)]/40 bg-[var(--arm-danger-soft)] text-[var(--arm-danger-ink)]"
        : "border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]";
  return (
    <div role="status" className={`rounded-xl border px-4 py-3 text-sm font-medium ${estilos}`}>
      {texto}
    </div>
  );
}
