/**
 * PERMISOS. Función pura: se prueba sin base.
 *
 * Existen TRES roles: DUEÑO del negocio, ADMINISTRADOR local y SOPORTE (solo lectura, sin ver comprobantes ampliados).
 * No hay vendedores ni equipo: el negocio lo maneja su dueño.
 * Cada acción del servidor vuelve a comprobarlo: ocultar un botón NO es seguridad.
 */
export type Rol = "dueno" | "admin" | "soporte";
export type Accion =
  | "ver_panel"
  | "pagos"
  | "casos"
  | "config"
  | "inventario"
  | "entregas"
  | "catalogo"
  | "ofertas"
  | "conversaciones"
  | "pedidos"
  | "ventas"
  | "eventos"
  | "agente";

const ESCRITORES: Rol[] = ["dueno", "admin"];
const TODOS: Rol[] = ["dueno", "admin", "soporte"];
const PERMISOS: Record<Accion, Rol[]> = {
  ver_panel: TODOS,
  casos: TODOS,
  pagos: ESCRITORES,
  config: TODOS,
  inventario: TODOS,
  entregas: TODOS,
  catalogo: TODOS,
  ofertas: TODOS,
  conversaciones: TODOS,
  pedidos: TODOS,
  ventas: TODOS,
  eventos: TODOS,
  agente: TODOS,
};

export const ROLES: Rol[] = ["dueno", "admin", "soporte"];
export const esRol = (r: unknown): r is Rol => typeof r === "string" && (ROLES as string[]).includes(r);
export const puede = (rol: unknown, accion: Accion): boolean => esRol(rol) && PERMISOS[accion].includes(rol);
export const puedeEscribir = (rol: unknown): boolean => esRol(rol) && rol !== "soporte";

export class ErrorSoloLectura extends Error {
  constructor() {
    super("Está en modo de solo lectura.");
    this.name = "ErrorSoloLectura";
  }
}

export function exigirEscritura(sesion: { rol: Rol }): void {
  if (!puedeEscribir(sesion.rol)) throw new ErrorSoloLectura();
}
