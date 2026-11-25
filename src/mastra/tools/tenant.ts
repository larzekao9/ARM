/**
 * El tenantId lo decide el servidor (por el número de WhatsApp que recibió el mensaje) y viaja en el
 * RequestContext. Las herramientas lo leen de aquí; NUNCA es un argumento que el modelo pueda inventar.
 */
export function tenantDe(ctx: { requestContext?: { get: (k: string) => unknown } }): string {
  const t = ctx.requestContext?.get("tenantId");
  if (typeof t === "string" && t) return t;
  // Solo en desarrollo (Studio no envía tenantId): el piloto usa "demo".
  if (process.env.NODE_ENV !== "production") return "demo";
  throw new Error("Falta tenantId en el RequestContext");
}
