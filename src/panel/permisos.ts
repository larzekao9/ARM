/**
 * PERMISOS por rol dentro de un negocio (RF-05). Función pura: se prueba sin base.
 *
 *  - dueno / admin: todo (configurar, aprobar pagos, atender casos y citas, manejar el equipo).
 *  - vendedor: atiende casos y confirma citas, pero NO aprueba pagos, NO cambia la configuración del negocio ni maneja cuentas.
 *    (Quien mueve el dinero tiene que ser alguien de confianza: por eso aprobar pagos es solo del dueño y del administrador.)
 * Cada acción del servidor vuelve a comprobarlo: ocultar un botón NO es seguridad.
 */
export type Rol = "dueno" | "admin" | "vendedor";
export type Accion = "ver_panel" | "pagos" | "casos" | "citas" | "config" | "equipo";

const PERMISOS: Record<Accion, Rol[]> = {
  ver_panel: ["dueno", "admin", "vendedor"],
  casos: ["dueno", "admin", "vendedor"],
  citas: ["dueno", "admin", "vendedor"],
  pagos: ["dueno", "admin"],
  config: ["dueno", "admin"],
  equipo: ["dueno", "admin"],
};

export const ROLES: Rol[] = ["dueno", "admin", "vendedor"];
export const esRol = (r: unknown): r is Rol => typeof r === "string" && (ROLES as string[]).includes(r);
export const puede = (rol: unknown, accion: Accion): boolean => esRol(rol) && PERMISOS[accion].includes(rol);
