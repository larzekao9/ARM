import { and, desc, eq } from "drizzle-orm";
import type { PagoEstado, PedidoEstado } from "@nova/contrato";
import { db, schema } from "./db";
import { pareceConsultaDeEstado } from "@nova/comun/intenciones";
import { faltantesDelivery } from "./cotizaciones";

export { pareceConsultaDeEstado };

/**
 * ESTADO DE UN PEDIDO (acción de consulta). El cliente solo puede ver SUS pedidos: el `resourceId` lo pone el servidor,
 * nunca el modelo. Los estados los cambia una persona (pagos) o el sistema; Nova solo los comunica.
 */

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const RE_CODIGO = /\bp-\d{3,}\b/i;


type Delivery = {
  estado: "pendiente_datos" | "pendiente" | "cotizada" | "por_pagar" | "por_validar" | "aceptada" | "pedida";
  faltan: string[];
  costoEnvioBs: number | null;
  transportista: string | null;
  modalidadPago: "directo" | "tienda" | null;
};

/** Qué decirle al cliente según la etapa del delivery (que mueven las personas y el propio cliente; Nova no inventa precios ni fechas). */
function situacionDelivery(d: Delivery): string {
  const monto = d.costoEnvioBs != null ? `Bs ${d.costoEnvioBs}` : "";
  switch (d.estado) {
    case "pendiente_datos":
      return `DELIVERY: el pedido ya está pagado y falta coordinar el envío. Pídale lo que falta: ${d.faltan.join(" y ")}. Puede mandar su ubicación (enlace del mapa) o su dirección con calle y número, su teléfono y, si quiere, una nota o referencia`;
    case "pendiente":
      return "DELIVERY: ya tenemos sus datos; una persona está cotizando el envío con la empresa de delivery. Dígale que espere y que le confirmaremos el precio. NO dé ningún monto de envío";
    case "cotizada":
      return `DELIVERY COTIZADO: el envío cuesta ${monto}${d.transportista ? ` (empresa: ${d.transportista})` : ""}. Dígale el precio y pregúntele cómo prefiere pagarlo: (1) USTED paga el envío directo a la empresa de delivery, o (2) la TIENDA lo paga y se le cobra ${monto} aparte con otro comprobante. Espere su respuesta`;
    case "por_pagar":
      return `DELIVERY: eligió que la tienda pague el envío; debe pagar ${monto} (mismas formas de pago) y enviar el comprobante del envío`;
    case "por_validar":
      return "DELIVERY: se recibió el comprobante del envío y una persona lo está validando; todavía NO está confirmado";
    case "aceptada":
      return d.modalidadPago === "directo"
        ? "DELIVERY: el cliente pagará el envío directo a la empresa; una persona del equipo está pidiendo el delivery"
        : "DELIVERY: el envío está pagado; una persona del equipo está pidiendo el delivery a la empresa";
    case "pedida":
      return "DELIVERY: ya se pidió el delivery a la empresa";
  }
}

export type EstadoDePedido = {
  codigo: string;
  estado: string;
  pedidoEstado?: PedidoEstado;
  pagoEstado?: PagoEstado;
  /** Lo que se le puede decir al cliente, sin adornos. */
  situacion: string;
  tipoEntrega: string;
  zona: string | null;
  entrega: string;
  items: Array<{ productoId?: string; nombre: string; cantidad: number }>;
  total_bs: number;
  delivery?: Delivery | null;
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
  const peds = await db.select().from(schema.pedidos).where(and(...filtros)).orderBy(desc(schema.pedidos.numero)).limit(codigo ? 1 : 5);
  const salida: EstadoDePedido[] = [];
  for (const p of peds) {
    const items = await db.select().from(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, p.codigo)));
    let situacion = SITUACION[p.estado] ?? p.estado;
    let delivery: Delivery | null = null;
    if (p.tipoEntrega === "delivery" && p.estado === "pendiente_pago") {
      situacion += "; es delivery: primero se paga el pedido y después se coordina el envío (se le pedirá su ubicación y teléfono)";
    }
    if (p.estado === "pagado") {
      situacion += `; ${ETAPA_ENTREGA[p.entregaEstado]?.(p.tipoEntrega) ?? "una persona del equipo coordinará la entrega"}`;
      if (p.tipoEntrega === "delivery" && p.entregaEstado !== "entregado") {
        const [c] = await db
          .select()
          .from(schema.cotizacionesEnvio)
          .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, p.codigo)))
          .orderBy(desc(schema.cotizacionesEnvio.id))
          .limit(1);
        if (c && c.estado !== "cancelada") {
          delivery = {
            estado: c.estado as Delivery["estado"],
            faltan: c.estado === "pendiente_datos" ? faltantesDelivery(c) : [],
            costoEnvioBs: c.costoClienteBs ?? null,
            transportista: c.transportista ?? null,
            modalidadPago: (c.modalidadPago as Delivery["modalidadPago"]) ?? null,
          };
          situacion += `. ${situacionDelivery(delivery)}`;
        }
      }
    }
    if (p.estado === "rechazado") {
      const [c] = await db.select({ motivo: schema.comprobantes.motivoRechazo }).from(schema.comprobantes).where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.pedidoCodigo, p.codigo), eq(schema.comprobantes.estado, "rechazado"))).orderBy(desc(schema.comprobantes.id)).limit(1);
      if (c?.motivo) situacion += ` (motivo: ${c.motivo.replace(/\s+/g, " ").slice(0, 160)})`;
    }
    salida.push({
      codigo: p.codigo,
      estado: p.estado,
      pedidoEstado: p.pedidoEstado as PedidoEstado,
      pagoEstado: p.pagoEstado as PagoEstado,
      situacion,
      tipoEntrega: p.tipoEntrega,
      zona: p.zona,
      entrega: p.entregaEstado,
      items: items.map((i) => ({ productoId: i.productoId, nombre: i.nombre, cantidad: i.cantidad })),
      total_bs: p.totalBs,
      delivery,
    });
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
