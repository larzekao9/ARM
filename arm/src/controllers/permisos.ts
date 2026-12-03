/**
 * PERMISOS. Función pura: se prueba sin base.
 *
 * Solo existen DOS roles: el DUEÑO del negocio (todo, dentro de SU negocio) y el ADMINISTRADOR de la plataforma (PANEL_USUARIO de .env.local).
 * No hay vendedores ni equipo: el negocio lo maneja su dueño y la atención al cliente la hace Nova.
 * Cada acción del servidor vuelve a comprobarlo: ocultar un botón NO es seguridad.
 */
export type Rol = "dueno" | "admin";
export type Accion = "ver_panel" | "pagos" | "casos" | "citas" | "config" | "inventario" | "entregas" | "catalogo" | "pedidos";

const TODO: Rol[] = ["dueno", "admin"];
const PERMISOS: Record<Accion, Rol[]> = {
  ver_panel: TODO,
  casos: TODO,
  citas: TODO,
  pagos: TODO,
  config: TODO,
  inventario: TODO,
  entregas: TODO,
  catalogo: TODO,
  pedidos: TODO,
};

export const ROLES: Rol[] = ["dueno", "admin"];
export const esRol = (r: unknown): r is Rol => typeof r === "string" && (ROLES as string[]).includes(r);
export const puede = (rol: unknown, accion: Accion): boolean => esRol(rol) && PERMISOS[accion].includes(rol);
