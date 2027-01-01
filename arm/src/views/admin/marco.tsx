import Link from "next/link";
import type { ReactNode } from "react";
import { salirAdmin } from "@/controllers/admin/acceso";
import type { SesionAdmin } from "@/controllers/admin/sesion";

export type SeccionAdmin = "inicio" | "negocios" | "planes" | "cobros" | "sistema";

const ITEMS: Array<{ clave: SeccionAdmin; href: string; texto: string }> = [
  { clave: "inicio", href: "/admin", texto: "Inicio" },
  { clave: "negocios", href: "/admin/negocios", texto: "Negocios" },
  { clave: "planes", href: "/admin/planes", texto: "Planes" },
  { clave: "cobros", href: "/admin/cobros", texto: "Cobros" },
  { clave: "sistema", href: "/admin/sistema", texto: "Sistema" },
];

export function MarcoAdmin({
  activa,
  admin,
  titulo,
  subtitulo,
  acciones,
  children,
}: {
  activa: SeccionAdmin;
  admin: SesionAdmin;
  titulo: string;
  subtitulo?: string;
  acciones?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-[var(--arm-bg)] pb-20 text-[var(--arm-ink)] lg:pb-8">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900 text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link href="/admin" className="inline-flex items-center gap-2 font-semibold tracking-tight">
              <span className="rounded bg-white/15 px-2 py-0.5 font-mono text-xs">ARM</span>
              <span>Administración</span>
            </Link>
            <nav aria-label="Menú de administración" className="hidden items-center gap-1 lg:flex">
              {ITEMS.map((it) => (
                <Link
                  key={it.clave}
                  href={it.href}
                  className={`min-h-11 inline-flex items-center rounded-lg px-3 text-sm font-medium transition-colors ${
                    activa === it.clave ? "bg-white/15 text-white" : "text-slate-300 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {it.texto}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-slate-300 sm:inline">{admin.nombre}</span>
            <form action={salirAdmin}>
              <button
                type="submit"
                className="min-h-11 cursor-pointer rounded-lg border border-white/20 px-3 text-sm font-medium text-white hover:bg-white/10 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Salir
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--arm-ink)]">{titulo}</h1>
            {subtitulo && <p className="mt-1 text-sm text-[var(--arm-muted)]">{subtitulo}</p>}
          </div>
          {acciones}
        </div>
        {children}
      </main>

      <nav
        aria-label="Navegación móvil de administración"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-[var(--arm-border)] bg-white lg:hidden"
      >
        {ITEMS.slice(0, 4).map((it) => (
          <Link
            key={it.clave}
            href={it.href}
            className={`flex min-h-14 flex-col items-center justify-center px-1 text-xs font-medium ${
              activa === it.clave ? "text-[var(--arm-brand)]" : "text-[var(--arm-muted)]"
            }`}
          >
            {it.texto}
          </Link>
        ))}
        <Link
          href="/admin/sistema"
          className={`flex min-h-14 flex-col items-center justify-center px-1 text-xs font-medium ${
            activa === "sistema" ? "text-[var(--arm-brand)]" : "text-[var(--arm-muted)]"
          }`}
        >
          Más
        </Link>
      </nav>
    </div>
  );
}
