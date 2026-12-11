/**
 * SOLO PARA PRUEBAS: crea pedidos directamente contra el ARM (adaptador local), con la misma forma de respuesta
 * que tenía la antigua herramienta `crear_pedido`. Las suites la usan para preparar pedidos de ejemplo.
 * Lee `tenantId` y `entregaDicha` del contexto y `resourceId` del cliente, igual que antes. Los montos los calcula el ARM.
 */
import { leerCatalogo, leerTarifas } from "../arm/src/models/datos";
import { crearPedidoDe, pedidosSinPagarDe } from "../arm/src/models/pedidos";
import { PedidoInvalido, StockInsuficiente } from "@nova/contrato";


export class ContextoTurno {
  private readonly datos = new Map<string, unknown>();
  get(clave: string): unknown { return this.datos.get(clave); }
  set(clave: string, valor: unknown): void { this.datos.set(clave, valor); }
}

type Ctx = { requestContext?: ContextoTurno; agent?: { resourceId?: string; threadId?: string } };
type Entrada = { items: Array<{ productoId: string; cantidad: number }>; tipoEntrega: "recojo" | "delivery"; zona?: string };

export const crearPedido = {
  async execute({ items, tipoEntrega }: Entrada, ctx: Ctx): Promise<any> {
    const tenantId = String(ctx.requestContext?.get("tenantId") ?? "");
    if (!tenantId) throw new Error("falta tenantId en el contexto");
    if (ctx.requestContext?.get("entregaDicha") === false) return { ok: false, falta_entrega: true };
    const catalogo = await leerCatalogo(tenantId);
    const tarifas = await leerTarifas(tenantId);
    const errores: string[] = [];
   
    for (const it of items) {
      const p = catalogo.find((x: any) => x.id.toLowerCase() === it.productoId.trim().toLowerCase());
      if (!p) { errores.push(`El id "${it.productoId}" no existe en el catálogo.`); continue; }
      if (p.stock <= 0) { errores.push(`"${p.nombre}" no tiene stock.`); continue; }
      if (it.cantidad > p.stock) { errores.push(`De "${p.nombre}" solo hay ${p.stock} unidades y se pidieron ${it.cantidad}.`); continue; }
    }
    const resourceId = ctx.agent?.resourceId ?? null;
    if (errores.length > 0) return { ok: false, errores };
    const huella = (xs: Array<{ productoId: string; cantidad: number }>) => xs.map((x: any) => `${x.productoId}x${x.cantidad}`).sort().join("|");
    const previos = resourceId ? await pedidosSinPagarDe(tenantId, resourceId) : [];
    const igual = previos.find((p: any) => huella(p.items) === huella(items) && p.tipoEntrega === tipoEntrega);
    if (igual) return { ok: true, ya_existia: true, codigo: igual.codigo, estado: igual.estado, tipoEntrega: igual.tipoEntrega, zona: igual.zona, items: igual.items, subtotal_bs: igual.subtotal_bs, envio_bs: igual.envio_bs, total_bs: igual.total_bs, moneda: tarifas.moneda };
    try {
      const pedido = await crearPedidoDe(tenantId, { resourceId, reemplazar: previos.map((p: any) => p.codigo), tipoEntrega, zona: null, items: items.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })) });
      return { ok: true, codigo: pedido.codigo, estado: pedido.estado, tipoEntrega: pedido.tipoEntrega, zona: pedido.zona, items: pedido.items, subtotal_bs: pedido.subtotal_bs, envio_bs: pedido.envio_bs, total_bs: pedido.total_bs, moneda: tarifas.moneda, reemplaza: previos.length ? previos.map((p: any) => p.codigo) : undefined };
    } catch (e) {
      if (e instanceof PedidoInvalido) return { ok: false, errores: e.errores };
      if (e instanceof StockInsuficiente) return { ok: false, errores: [`Otro cliente acaba de llevarse el stock de ${e.productoId}.`] };
      throw e;
    }
  },
};
