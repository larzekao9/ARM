import { redirect } from "next/navigation";
import { puede, type Accion } from "@/panel/permisos";
import { sesionActual, type Sesion } from "@/panel/sesion";

export const bs = (n: number | null | undefined) => (n == null ? "—" : `Bs ${n.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const fechaCorta = (d: Date | string) => new Date(d).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "short", timeZone: "America/La_Paz" });

/** Exige sesión y permiso; si no, redirige. Todas las páginas de gestión empiezan por aquí. */
export async function sesionConPermiso(accion: Accion): Promise<Sesion> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, accion)) redirect("/panel/login");
  return s;
}

const SECCIONES = [
  { clave: "pendientes", href: "/panel", texto: "Pendientes" },
  { clave: "resumen", href: "/panel/resumen", texto: "Resumen" },
  { clave: "pedidos", href: "/panel/pedidos", texto: "Pedidos" },
  { clave: "catalogo", href: "/panel/catalogo", texto: "Catálogo" },
  { clave: "inventario", href: "/panel/inventario", texto: "Inventario" },
  { clave: "clientes", href: "/panel/clientes", texto: "Clientes" },
  { clave: "asistente", href: "/panel/asistente", texto: "Preguntar" },
] as const;

export type Seccion = (typeof SECCIONES)[number]["clave"];

export function MenuPanel({ activa, rol }: { activa: Seccion; rol: string }) {
  return (
    <nav className="flex flex-wrap gap-1 border-b border-neutral-300 pb-2 text-sm">
      {SECCIONES.map((s) => (
        <a key={s.clave} href={s.href} className={`rounded px-3 py-1 ${s.clave === activa ? "bg-neutral-800 text-white" : "bg-white text-neutral-700 shadow-sm"}`}>
          {s.texto}
        </a>
      ))}
      {puede(rol, "config") && (
        <a href="/mi-negocio" className="ml-auto rounded bg-white px-3 py-1 text-neutral-700 shadow-sm">
          Configurar mi negocio
        </a>
      )}
    </nav>
  );
}

export function Tarjeta({ titulo, valor, nota, tono }: { titulo: string; valor: string; nota?: string; tono?: "ok" | "aviso" | "alerta" }) {
  const color = tono === "alerta" ? "text-red-700" : tono === "aviso" ? "text-amber-700" : "text-neutral-900";
  return (
    <div className="rounded-lg bg-white p-4 shadow-sm">
      <p className="text-xs uppercase text-neutral-500">{titulo}</p>
      <p className={`mt-1 text-2xl font-semibold ${color}`}>{valor}</p>
      {nota && <p className="mt-1 text-xs text-neutral-500">{nota}</p>}
    </div>
  );
}
