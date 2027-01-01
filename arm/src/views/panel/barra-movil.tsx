"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { salir } from "@/controllers/panel";
import type { Seccion } from "@/views/panel/secciones";

export type ItemMasMovil = {
  clave: Seccion;
  href: string;
  texto: string;
  badge?: number;
};

export function BarraMovil({
  activa,
  nombreNegocio,
  usuario,
  totalHoy,
  pidenPersona,
  masItems,
}: {
  activa: Seccion;
  nombreNegocio: string;
  usuario: string;
  totalHoy: number;
  pidenPersona: number;
  masItems: ItemMasMovil[];
}) {
  const [abierto, setAbierto] = useState(false);
  const dlgRef = useRef<HTMLDialogElement>(null);

  const abrirMas = () => {
    setAbierto(true);
    dlgRef.current?.showModal();
  };

  const cerrarMas = () => {
    setAbierto(false);
    dlgRef.current?.close();
  };

  const esMasActiva = masItems.some((i) => i.clave === activa);

  const tabs: Array<{
    clave: Seccion;
    href: string;
    texto: string;
    badge?: number;
  }> = [
    { clave: "pendientes", href: "/panel", texto: "Hoy", badge: totalHoy },
    { clave: "conversaciones", href: "/panel/conversaciones", texto: "Chats", badge: pidenPersona },
    { clave: "ventas", href: "/panel/ventas?nueva=1", texto: "Vender" },
    { clave: "pedidos", href: "/panel/pedidos", texto: "Pedidos" },
  ];

  return (
    <>
      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 bg-[var(--arm-nav)] text-[var(--arm-nav-ink)] shadow-[0_-2px_10px_rgba(0,0,0,0.12)] lg:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {tabs.map((t) => {
          const esActiva = activa === t.clave;
          const etiquetaAria =
            t.badge && t.badge > 0
              ? `${t.texto}, ${t.badge} ${t.badge === 1 ? "pendiente" : "pendientes"}`
              : t.texto;
          return (
            <Link
              key={t.clave}
              href={t.href}
              aria-current={esActiva ? "page" : undefined}
              aria-label={etiquetaAria}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[13px] font-medium transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-[var(--arm-pend)] ${
                esActiva ? "bg-white font-semibold text-[var(--arm-brand)]" : "text-[var(--arm-nav-ink)]"
              }`}
            >
              <span>{t.texto}</span>
              {!!t.badge && t.badge > 0 && (
                <span
                  aria-hidden="true"
                  className="tabular-nums absolute top-1.5 right-2 rounded-full bg-[var(--arm-pend)] px-1.5 py-0.5 text-[11px] font-bold leading-none text-[var(--arm-pend-ink)]"
                >
                  {t.badge > 99 ? "99+" : t.badge}
                </span>
              )}
            </Link>
          );
        })}

        <button
          type="button"
          onClick={abrirMas}
          aria-expanded={abierto}
          aria-label="Más secciones"
          className={`flex min-h-14 cursor-pointer flex-col items-center justify-center gap-0.5 px-1 text-[13px] font-medium transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-[var(--arm-pend)] ${
            esMasActiva ? "bg-white font-semibold text-[var(--arm-brand)]" : "text-[var(--arm-nav-ink)]"
          }`}
        >
          <span>Más</span>
        </button>
      </nav>

      <dialog
        ref={dlgRef}
        onCancel={(e) => {
          e.preventDefault();
          cerrarMas();
        }}
        onClick={(e) => {
          if (e.target === dlgRef.current) cerrarMas();
        }}
        aria-labelledby="titulo-menu-mas"
        className="m-auto w-[min(94vw,420px)] rounded-2xl border border-[var(--arm-border)] bg-white p-0 text-[var(--arm-ink)] shadow-2xl backdrop:bg-black/50"
      >
        {abierto && (
          <div className="space-y-4 p-5">
            <div className="flex items-start justify-between gap-2 border-b border-[var(--arm-border)] pb-3">
              <div className="min-w-0">
                <h2 id="titulo-menu-mas" className="truncate text-lg font-semibold text-[var(--arm-ink)]">
                  {nombreNegocio}
                </h2>
                <p className="truncate text-sm text-[var(--arm-muted)]">{usuario}</p>
              </div>
              <button
                type="button"
                onClick={cerrarMas}
                className="min-h-11 min-w-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
              >
                Cerrar
              </button>
            </div>

            <ul className="space-y-1">
              {masItems.map((it) => {
                const esActiva = it.clave === activa;
                return (
                  <li key={it.clave}>
                    <Link
                      href={it.href}
                      onClick={cerrarMas}
                      aria-current={esActiva ? "page" : undefined}
                      className={`flex min-h-12 items-center justify-between gap-2 rounded-xl px-3.5 text-base font-medium transition-colors ${
                        esActiva
                          ? "bg-[var(--arm-brand-soft)] font-semibold text-[var(--arm-brand-soft-ink)]"
                          : "text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                      }`}
                    >
                      <span>{it.texto}</span>
                      {!!it.badge && it.badge > 0 && (
                        <span className="tabular-nums rounded-full bg-[var(--arm-pend)] px-2 py-0.5 text-xs font-bold text-[var(--arm-pend-ink)]">
                          {it.badge}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>

            <div className="border-t border-[var(--arm-border)] pt-3">
              <form action={salir}>
                <button
                  type="submit"
                  className="flex min-h-12 w-full cursor-pointer items-center justify-center rounded-xl border border-[var(--arm-danger)] bg-white px-4 text-base font-semibold text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
                >
                  Cerrar sesión
                </button>
              </form>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
