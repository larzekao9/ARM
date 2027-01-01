import { montosDe } from "../datos";
import { and, desc, eq } from "drizzle-orm";
import type { EstadoDePedido, PagoEstado, PedidoEstado } from "@nova/contrato";
import { db, schema } from "../db";
import { faltantesDelivery } from "./cotizaciones";
import { estadoResumenPedido } from "./estados";

/**
 * Consulta de estado de pedidos de un cliente específico (`tenantId` + `resourceId`).
 * Nunca devuelve pedidos de otro cliente ni de otro negocio.
 */

type DeliveryInfo = NonNullable<EstadoDePedido["delivery"]>;

function situacionDelivery(d: DeliveryInfo, escribir: (n: number) => string): string {
  const monto = d.costoEnvioBs != null ? escribir(d.costoEnvioBs) : "";
  switch (d.estado) {
    case "pendiente_datos":
      return `DELIVERY: el pedido ya está pagado y falta coordinar el envío (faltan: ${d.faltan.join(", ")})`;
    case "pendiente":
      return "DELIVERY: datos recibidos; una persona del equipo está cotizando el envío";
    case "cotizada":
      return `DELIVERY COTIZADO: el envío cuesta ${monto}${d.transportista ? ` (${d.transportista})` : ""}; pendiente elegir modalidad de pago`;
    case "por_pagar":
      return `DELIVERY: el cliente eligió pagar el envío por medio de la tienda (${monto}); pendiente comprobante de envío`;
    case "por_validar":
      return "DELIVERY: se recibió el comprobante del envío y una persona lo está validando; todavía no está confirmado";
    case "aceptada":
      return d.modalidadPago === "directo"
        ? "DELIVERY: el cliente pagará directo al repartidor; una persona del equipo está pidiendo el delivery"
        : "DELIVERY: envío pagado; una persona del equipo está pidiendo el delivery";
    case "pedida":
      return "DELIVERY: ya se pidió el delivery a la empresa";
  }
}

const SITUACION: Record<string, string> = {
  pendiente_pago: "armado, esperando el pago: todavía no se recibió ningún comprobante",
  por_validar: "se recibió su comprobante y una persona del equipo lo está validando; el pago TODAVÍA NO está confirmado",
  pagado: "el pago ya fue CONFIRMADO por una persona del equipo",
  rechazado: "el comprobante fue rechazado por una persona del equipo; debe enviar uno nuevo",
  cancelado: "el pedido fue cancelado",
};

const ETAPA_ENTREGA: Record<string, (tipo: string) => string> = {
  por_preparar: () => "todavía no empezó a prepararse",
  preparando: () => "se está preparando",
  listo_para_recoger: () => "ya está LISTO para recoger en tienda",
  en_camino: () => "va EN CAMINO",
  entregado: (t) => (t === "delivery" ? "ya fue ENTREGADO" : "ya fue RETIRADO por el cliente"),
};

/** Pedidos de ESE cliente (hasta 5 recientes, o el código exacto si le pertenece). */
export async function estadoDePedidosCliente(
  tenantId: string,
  resourceId: string,
  codigo?: string | null,
): Promise<EstadoDePedido[]> {
  const escribir = await montosDe(tenantId);
  const filtros = [eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.resourceId, resourceId)];
  if (codigo) filtros.push(eq(schema.pedidos.codigo, codigo.trim().toUpperCase()));

  const peds = await db
    .select()
    .from(schema.pedidos)
    .where(and(...filtros))
    .orderBy(desc(schema.pedidos.numero))
    .limit(codigo ? 1 : 5);

  const salida: EstadoDePedido[] = [];
  for (const p of peds) {
    const items = await db
      .select()
      .from(schema.pedidoItems)
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, p.codigo)));

    const estado = estadoResumenPedido({
      pedidoEstado: p.pedidoEstado as PedidoEstado,
      pagoEstado: p.pagoEstado as PagoEstado,
    });

    let situacion = SITUACION[estado] ?? estado;
    let delivery: EstadoDePedido["delivery"] = null;

    if (p.tipoEntrega === "delivery" && estado !== "pagado" && estado !== "cancelado") {
      situacion += "; es para delivery y después de confirmar el pago se coordina el envío";
    }

    if (estado === "pagado") {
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
            estado: c.estado as DeliveryInfo["estado"],
            faltan: c.estado === "pendiente_datos" ? faltantesDelivery(c) : [],
            costoEnvioBs: c.costoClienteBs ?? null,
            transportista: c.transportista ?? null,
            modalidadPago: (c.modalidadPago as DeliveryInfo["modalidadPago"]) ?? null,
          };
          situacion += `. ${situacionDelivery(delivery, escribir)}`;
        }
      }
    }

    if (estado === "rechazado") {
      const [c] = await db
        .select({ motivo: schema.comprobantes.motivoRechazo })
        .from(schema.comprobantes)
        .where(
          and(
            eq(schema.comprobantes.tenantId, tenantId),
            eq(schema.comprobantes.pedidoCodigo, p.codigo),
            eq(schema.comprobantes.estado, "rechazado"),
          ),
        )
        .orderBy(desc(schema.comprobantes.id))
        .limit(1);
      if (c?.motivo) {
        situacion += ` (motivo: ${c.motivo.replace(/\s+/g, " ").slice(0, 160)})`;
      }
    }

    salida.push({
      codigo: p.codigo,
      estado,
      pedidoEstado: p.pedidoEstado as PedidoEstado,
      pagoEstado: p.pagoEstado as PagoEstado,
      situacion,
      tipoEntrega: p.tipoEntrega,
      zona: p.zona,
      entrega: p.entregaEstado,
      items: items.map((i) => ({
        productoId: i.productoId,
        nombre: i.nombre,
        cantidad: i.cantidad,
        precio_unitario_bs: i.precioUnitarioBs,
        subtotal_bs: i.subtotalBs,
        descuento_bs: i.descuentoBs,
        oferta_nombre: i.ofertaNombre ?? null,
      })),
      subtotal_bs: p.subtotalBs,
      total_bs: p.totalBs,
      delivery,
    });
  }

  return salida;
}
