import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "../db";

/**
 * ESTADO DE UN PEDIDO (acción de consulta). El cliente solo puede ver SUS pedidos: el `resourceId` lo pone el servidor,
 * nunca el modelo. Los estados los cambia una persona (pagos) o el sistema; Nova solo los comunica.
 */

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const RE_ESTADO = /\b(mi pedido|mis pedidos|mi compra|mis compras|estado (?:de|del) (?:mi )?pedido|como va|ya llego|cuando (?:llega|esta|estara|puedo recoger)|seguimiento|p-\d{3,}|ya (?:esta )?pagad\w*|ya (?:se |me )?confirm\w*|ya esta listo|confirmaron mi pago|mi comprobante|mi pago|mi orden|que paso con)\b/;
const RE_CODIGO = /\bp-\d{3,}\b/i;

export const pareceConsultaDeEstado = (texto: string) => RE_ESTADO.test(sinTildes(texto));

export type EstadoDePedido = {
  codigo: string;
  estado: string;
  /** Lo que se le puede decir al cliente, sin adornos. */
  situacion: string;
  tipoEntrega: string;
  zona: string | null;
  entrega: string;
  items: Array<{ nombre: string; cantidad: number }>;
  total_bs: number;
};

const SITUACION: Record<string, string> = {
  pendiente_pago: "armado, esperando el pago: todavía no se recibió ningún comprobante",
  por_validar: "se recibió su comprobante y una persona del equipo lo está validando; el pago TODAVÍA NO está confirmado",
  pagado: "el pago ya fue CONFIRMADO por una persona del equipo",
  rechazado: "el comprobante fue rechazado por una persona del equipo; debe enviar uno nuevo",
  cancelado: "el pedido fue cancelado",
};

/** Qué decir de la entrega, según la etapa que MARCÓ una persona del equipo (Nova no inventa ni adivina fechas). */
const ETAPA_ENTREGA: Record<string, (tipo: string) => string> = {
  por_preparar: () => "todavía no empezó a prepararse",
  preparando: () => "se está preparando",
  listo_para_recoger: () => "ya está LISTO para recoger en tienda",
  en_camino: () => "va EN CAMINO",
  entregado: (t) => (t === "delivery" ? "ya fue ENTREGADO" : "ya fue RETIRADO por el cliente"),
};

/** Pedidos de ESE cliente (los 3 más recientes, o el que nombró si es suyo). Nunca los de otro cliente ni de otro negocio. */
export async function pedidosDeCliente(tenantId: string, resourceId: string, codigo?: string | null): Promise<EstadoDePedido[]> {
  const filtros = [eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.resourceId, resourceId)];
  if (codigo) filtros.push(eq(schema.pedidos.codigo, codigo.toUpperCase()));
  const peds = await db.select().from(schema.pedidos).where(and(...filtros)).orderBy(desc(schema.pedidos.numero)).limit(codigo ? 1 : 3);
  const salida: EstadoDePedido[] = [];
  for (const p of peds) {
    const items = await db.select().from(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, p.codigo)));
    let situacion = SITUACION[p.estado] ?? p.estado;
    if (p.estado === "pagado") {
      situacion += `; ${ETAPA_ENTREGA[p.entregaEstado]?.(p.tipoEntrega) ?? "una persona del equipo coordinará la entrega"}`;
      if (p.tipoEntrega === "delivery" && !p.direccion && p.entregaEstado !== "entregado") situacion += "; AÚN FALTA la dirección de entrega: pídasela";
    }
    if (p.estado === "rechazado") {
      const [c] = await db.select({ motivo: schema.comprobantes.motivoRechazo }).from(schema.comprobantes).where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, p.codigo), eq(schema.comprobantes.estado, "rechazado"))).orderBy(desc(schema.comprobantes.id)).limit(1);
      if (c?.motivo) situacion += ` (motivo: ${c.motivo.replace(/\s+/g, " ").slice(0, 160)})`;
    }
    salida.push({ codigo: p.codigo, estado: p.estado, situacion, tipoEntrega: p.tipoEntrega, zona: p.zona, entrega: p.entregaEstado, items: items.map((i) => ({ nombre: i.nombre, cantidad: i.cantidad })), total_bs: p.totalBs });
  }
  return salida;
}

export type ContextoEstado = { contexto: string; hayPagadoVerificado: boolean };

/** Respuesta directa por plantilla del estado del pedido (sin modelo). Útil tras pase a humano (B3) y en "ya pagué" (B6). */
export async function responderEstadoPedidoDirecto(tenantId: string, resourceId: string, texto: string): Promise<string | null> {
  if (!pareceConsultaDeEstado(texto)) return null;
  const codigoDicho = texto.match(RE_CODIGO)?.[0] ?? null;
  const peds = await pedidosDeCliente(tenantId, resourceId, codigoDicho);
  if (peds.length === 0) {
    return codigoDicho
      ? `No encuentro el pedido ${codigoDicho.toUpperCase()} registrado a su nombre. Una persona del equipo puede ayudarle a verificarlo.`
      : "No encuentro pedidos registrados a su nombre en esta conversación.";
  }
  const lineas = peds.map(
    (p) => `• Pedido ${p.codigo} (total Bs ${p.total_bs}): ${p.situacion}.`,
  );
  return `Estado de su pedido:\n${lineas.join("\n")}`;
}

/** Contexto del turno si el cliente pregunta por su pedido: datos reales, y qué decir si no tiene ninguno. */
export async function contextoEstadoPedido(tenantId: string, resourceId: string, texto: string): Promise<ContextoEstado | null> {
  if (!pareceConsultaDeEstado(texto)) return null;
  const codigoDicho = texto.match(RE_CODIGO)?.[0] ?? null;
  const peds = await pedidosDeCliente(tenantId, resourceId, codigoDicho);

  if (peds.length === 0) {
    return {
      hayPagadoVerificado: false,
      contexto: codigoDicho
        ? `El cliente pregunta por el pedido ${codigoDicho.toUpperCase()}, pero NO figura ningún pedido con ese código a su nombre. No dé datos de ese pedido ni diga a quién pertenece. Dígale que no lo encuentra a su nombre y que una persona del equipo puede ayudarle. Háblele de USTED.`
        : "El cliente pregunta por su pedido, pero NO tiene pedidos registrados en esta conversación. No invente ninguno: dígale con amabilidad que no encuentra pedidos a su nombre y ofrezca ayudarle a armar uno. Háblele de USTED.",
    };
  }
  return {
    hayPagadoVerificado: peds.some((p) => p.estado === "pagado"),
    contexto: [
      "Pedidos REALES de este cliente (datos del sistema):",
      ...peds.map((p) => `* ${p.codigo}: ${p.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(", ")}; ${p.tipoEntrega === "delivery" ? `delivery${p.zona ? ` a ${p.zona}` : ""}` : "recojo en tienda"}; total Bs ${p.total_bs}. Situación: ${p.situacion}.`),
      "",
      "CÓMO RESPONDER: dígale la situación tal cual está arriba. Solo si dice «CONFIRMADO por una persona del equipo» puede decir que el pago está confirmado; la etapa de entrega (preparando, listo, en camino, entregado) dígala solo si figura arriba; si dice «TODAVÍA NO está confirmado» o «esperando el pago», NO lo dé por pagado. No invente fechas de entrega ni estados. Háblele de USTED.",
    ].join("\n"),
  };
}
