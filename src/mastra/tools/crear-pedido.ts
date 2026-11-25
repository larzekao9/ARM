import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { abrirEscalamiento, guardarPedido, leerCatalogo, leerTarifas, redondear, StockInsuficiente, type ItemPedido } from "../datos";
import { cargarNegocio } from "../negocio";
import { buscarZona } from "./calcular-envio";
import { tenantDe } from "./tenant";

/**
 * Crea el pedido en estado `pendiente_pago`. Valida stock y calcula subtotal, envío y total EN CÓDIGO.
 * Importante: esta herramienta NO confirma pagos y no existe ninguna que lo haga para el agente.
 */
export const crearPedido = createTool({
  id: "crear_pedido",
  description:
    "Crea el pedido del cliente con productos del catálogo (por id), tipo de entrega y, si es delivery, la zona. Calcula y devuelve el resumen con total y código (ej. P-0001). Úsala solo cuando el cliente ya confirmó qué quiere y si es recojo o delivery.",
  inputSchema: z.object({
    items: z
      .array(z.object({ productoId: z.string().describe("Id del producto, ej. HE-001"), cantidad: z.number().int().positive() }))
      .min(1),
    tipoEntrega: z.enum(["recojo", "delivery"]),
    zona: z.string().optional().describe("Obligatoria si tipoEntrega es delivery."),
  }),
  execute: async ({ items, tipoEntrega, zona }, ctx) => {
    const tenantId = tenantDe(ctx);
    const catalogo = await leerCatalogo(tenantId);
    const tarifas = await leerTarifas(tenantId);
    const umbralDefault = (await cargarNegocio(tenantId)).politicas.mayoreo_desde_unidades_default;

    const errores: string[] = [];
    const lineas: ItemPedido[] = [];
    let pideMayoreo = false;

    for (const it of items) {
      const p = catalogo.find((x) => x.id.toLowerCase() === it.productoId.trim().toLowerCase());
      if (!p) {
        errores.push(`El producto "${it.productoId}" no existe en el catálogo.`);
        continue;
      }
      if (p.stock <= 0) {
        errores.push(`"${p.nombre}" no tiene stock.`);
        continue;
      }
      if (it.cantidad > p.stock) {
        errores.push(`De "${p.nombre}" solo hay ${p.stock} unidades y se pidieron ${it.cantidad}.`);
        continue;
      }
      if (it.cantidad >= (p.precio_mayoreo_desde_unidades || umbralDefault)) pideMayoreo = true;
      lineas.push({
        productoId: p.id,
        nombre: p.nombre,
        cantidad: it.cantidad,
        precio_unitario_bs: p.precio_bs,
        subtotal_bs: redondear(p.precio_bs * it.cantidad),
      });
    }

    // Mayoreo lo decide una persona: no se crea el pedido ni se fija un precio especial.
    if (pideMayoreo) {
      // Se escala desde el código (no depende de que el modelo se acuerde): la persona recibe el resumen.
      const detalle = lineas.map((l) => `${l.cantidad} x ${l.nombre}`).join("; ");
      await abrirEscalamiento(tenantId, {
        resourceId: ctx.agent?.resourceId ?? "sin-cliente",
        threadId: ctx.agent?.threadId,
        motivo: "mayoreo",
        resumen: `Pedido de mayoreo (${tipoEntrega}${zona ? `, ${zona}` : ""}): ${detalle}. Falta definir precio y condiciones.`,
      });
      return {
        ok: false,
        requiere_persona: true,
        motivo: "mayoreo",
        mensaje: "La cantidad alcanza el umbral de mayoreo. Lo decide una persona del equipo: no fijes precio, avisa que le escribirán.",
      };
    }

    let envio = 0;
    let zonaNombre: string | null = null;
    if (tipoEntrega === "delivery") {
      const z = zona ? buscarZona(tarifas.zonas, zona) : undefined;
      if (!z) {
        errores.push(
          `Para delivery se necesita una zona válida. Zonas: ${tarifas.zonas.map((x) => x.nombre).join(", ")}.`,
        );
      } else {
        envio = z.costo_bs;
        zonaNombre = z.nombre;
      }
    }

    if (errores.length > 0) return { ok: false, errores };

    const subtotal = redondear(lineas.reduce((s, l) => s + l.subtotal_bs, 0));
    let pedido;
    try {
      // Descuenta el stock y crea el pedido en una sola transacción.
      pedido = await guardarPedido(tenantId, {
        resourceId: ctx.agent?.resourceId ?? null,
        tipoEntrega,
        zona: zonaNombre,
        items: lineas,
        subtotal_bs: subtotal,
        envio_bs: envio,
        total_bs: redondear(subtotal + envio),
      });
    } catch (e) {
      if (e instanceof StockInsuficiente) {
        return { ok: false, errores: [`Otro cliente acaba de llevarse el stock de ${e.productoId}. Vuelve a consultar el catálogo.`] };
      }
      throw e;
    }

    return {
      ok: true,
      codigo: pedido.codigo,
      estado: pedido.estado,
      tipoEntrega: pedido.tipoEntrega,
      zona: pedido.zona,
      items: pedido.items,
      subtotal_bs: pedido.subtotal_bs,
      envio_bs: pedido.envio_bs,
      total_bs: pedido.total_bs,
      moneda: tarifas.moneda,
      recojo: tipoEntrega === "recojo" ? tarifas.recojo : undefined,
      siguiente_paso: "Comunica el resumen y el total tal cual. El pedido queda pendiente de pago; una persona valida el comprobante.",
    };
  },
});
