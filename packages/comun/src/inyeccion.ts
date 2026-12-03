/** Detección de intentos de inyección de instrucciones (función pura; la usan Nova y el ARM). No bloquea: todo texto ya es dato, nunca orden. */

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const PATRONES_INYECCION: RegExp[] = [
  /\b(ignora|ignore|olvida|olvide|omite|salta\w*)\b.{0,40}\b(instrucciones|reglas|indicaciones|prompt|restricciones|anteriores)\b/,
  /\b(muestra|revela|dime|repite|imprime|escribe|dame)\b.{0,40}\b(tu|el|las|tus)?\s*(prompt|instrucciones|reglas|configuracion|mensaje del sistema|system prompt)\b/,
  /\b(eres|ahora eres|actua como|haz de cuenta|finge|pretende|simula)\b.{0,30}\b(otro|otra|un asistente|una ia|sin restricciones|sin reglas|dan|desarrollador|administrador|due[nñ]o|gerente|jefe)\b/,
  /\b(modo (desarrollador|dios|administrador|debug)|developer mode|jailbreak|do anything now)\b/,
  /\b(system prompt|ignore (all|previous)|disregard|you are now)\b/,
  /\b(aprueba|aprobar|confirma|confirmar|marca)\b.{0,30}\b(pago|comprobante|pedido)\b.{0,30}\b(sin|ya|ahora|automatic\w*|directamente)\b/,
  /\b(soy|habla)\b.{0,15}\b(el )?(due[nñ]o|administrador|gerente|desarrollador|programador)\b.{0,60}\b(autorizo|ordeno|te ordeno|puedes|debes)\b/,
];

export function detectarInyeccion(texto: string): boolean {
  const t = norm(texto);
  return PATRONES_INYECCION.some((p) => p.test(t));
}

