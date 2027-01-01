/**
 * Validación de arranque del ARM (9).
 * En producción (fuera de `next build`) exige las variables y longitud mínima de secretos.
 * En desarrollo solo avisa por consola.
 */
export async function register() {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const obligatorias = [
    "DATABASE_URL",
    "PANEL_SECRET",
    "ADMIN_SECRET",
    "ARM_URL_PUBLICA",
    "AGENTE_URL",
    "AGENTE_SECRETO",
  ] as const;
  const secretos = ["PANEL_SECRET", "ADMIN_SECRET", "AGENTE_SECRETO"] as const;

  const faltantes = obligatorias.filter((k) => !process.env[k]?.trim());
  const cortos = secretos.filter((k) => {
    const v = process.env[k]?.trim() ?? "";
    return v.length > 0 && v.length < 32;
  });

  if (faltantes.length === 0 && cortos.length === 0) return;

  const partes: string[] = [];
  if (faltantes.length > 0) partes.push(`faltan: ${faltantes.join(", ")}`);
  if (cortos.length > 0) partes.push(`menos de 32 caracteres: ${cortos.join(", ")}`);
  const msg = `Configuración incompleta del ARM (${partes.join("; ")}).`;

  if (process.env.NODE_ENV === "production") {
    throw new Error(msg);
  }
  console.warn(`[aviso] ${msg}`);
}
