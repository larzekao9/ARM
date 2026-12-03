import { TenantIdSchema } from "@nova/contrato";
import { arm } from "@/arm-cliente";

/**
 * El chat de prueba con registro (`/chat`) deja elegir entre los negocios publicados. Es para probar el agente: por defecto
 * solo está activo fuera de producción; en producción hay que encenderlo con NOVA_CHAT_PRUEBA=1 (no hay clave: quien sepa un
 * teléfono vería esa conversación).
 */
export const chatDePruebaActivo = () => process.env.NOVA_CHAT_PRUEBA === "1" || (process.env.NODE_ENV !== "production" && process.env.NOVA_CHAT_PRUEBA !== "0");

/** Negocio válido = uno de los publicados que informa el ARM (el navegador no puede inventar uno). */
export async function negocioElegido(tenantId: unknown): Promise<string | null> {
  const t = TenantIdSchema.safeParse(tenantId);
  if (!t.success) return null;
  try {
    return (await arm.listarNegociosDisponibles()).some((n) => n.tenantId === t.data) ? t.data : null;
  } catch (e) {
    console.error("[chat] no pude listar negocios:", (e as Error).message);
    return null;
  }
}
