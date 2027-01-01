import { formatearMonto } from "@nova/comun/moneda";
import { localDelNegocio } from "../datos";
import { and, eq } from "drizzle-orm";
import {
  StockInsuficiente,
  hayControlDeStock,
  redondear,
  type CambioLineaPedido,
  type EntradaModificarPedido,
  type ItemPedido,
  type PagoEstado,
  type Pedido,
  type PedidoEstado,
  type ResultadoModificacion,
  type TipoEntrega,
} from "@nova/contrato";
import { db, schema } from "../db";
import { leerCatalogo } from "../datos";
import { liberar, reservar } from "../inventario";
import { cargarNegocio } from "../negocio";
import { aplicarOfertaALinea, aplicarOfertas, ofertasParaProductos, ofertasPorIds } from "../ofertas";
import { estadoResumenPedido } from "./estados";
import { registrarHistorial } from "./historial";

export type { ResultadoModificacion };

/** Solo se modifica un pedido que todavía no salió de la tienda ni empezó a prepararse. */
const ENTREGAS_MODIFICABLES = new Set(["por_cotizar", "cotizado", "por_preparar"]);

const clave = (id: string) => id.trim().toLowerCase();

const PERSONA = "Una persona del equipo lo atiende.";

type Fallo = Extract<ResultadoModificacion, { ok: false }>;
const fallo = (motivo: Fallo["motivo"], mensaje: string, extra: Partial<Fallo> = {}): Fallo => ({
  ok: false,
  motivo,
  mensaje,
  requierePersona: ["ya_cancelado", "ya_pagado", "pago_en_revision", "ya_despachado"].includes(motivo),
  ...extra,
});

/**
 * Modifica un pedido del cliente que sigue SIN PAGAR (`pedido_estado = creado`, `pago_estado = pendiente | rechazado`,
 * sin despachar): agregar o quitar productos, cambiar cantidades y cambiar recojo ↔ delivery.
 *
 * - Montos: los calcula el código. Los productos que ya estaban conservan el precio con el que se pidieron
 *   (el precio nuevo de un producto solo vale para pedidos nuevos); los productos agregados toman el precio vigente.
 * - Stock: con `models/inventario` (único escritor), en la misma transacción: `reservar` lo que sube, `liberar` lo que baja.
 *   Si falta stock, se lanza `StockInsuficiente` dentro de la transacción y no queda ningún cambio.
 * - Deja una línea en `historial_pedido` (carril `pedido`, nota con el cambio) y otra en `auditoria`.
 * - Pedido ajeno o inexistente → `no_existe` (sin revelar si existe para otro cliente).
 */
export async function modificarPedido(tenantId: string, entrada: EntradaModificarPedido): Promise<ResultadoModificacion> {
  const codigo = entrada.codigo.trim().toUpperCase();
  const resourceId = entrada.resourceId.trim();
  const usuario = `cliente:${resourceId}`;

  const agregar = entrada.agregar ?? [];
  const quitar = entrada.quitar ?? [];
  const cantidades = entrada.cantidades ?? [];
  const hayCambioItems = agregar.length + quitar.length + cantidades.length > 0;
  const hayCambioEntrega = entrada.tipoEntrega !== undefined || entrada.direccion !== undefined;
  if (!hayCambioItems && !hayCambioEntrega) {
    return fallo("pedido_invalido", "No se indicó ningún cambio para el pedido.", { errores: ["No se indicó ningún cambio para el pedido."] });
  }

  // Lecturas fuera de la transacción (catálogo visible y configuración); el stock real lo decide `reservar` dentro.
  const [catalogo, negocio] = await Promise.all([leerCatalogo(tenantId, { soloVisibles: true }), cargarNegocio(tenantId)]);
  const enCatalogo = new Map(catalogo.map((p) => [clave(p.id), p]));

  try {
    return await db.transaction(async (tx): Promise<ResultadoModificacion> => {
      const [ped] = await tx
        .select()
        .from(schema.pedidos)
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
        .for("update");

      if (!ped || ped.resourceId !== resourceId) {
        return fallo("no_existe", "No se encontró ese pedido.");
      }
      if (ped.pedidoEstado === "cancelado") {
        return fallo("ya_cancelado", `Ese pedido está cancelado y ya no se puede cambiar. ${PERSONA}`);
      }
      if (!ENTREGAS_MODIFICABLES.has(ped.entregaEstado)) {
        return fallo("ya_despachado", `Ese pedido ya se está preparando o fue despachado y no se puede cambiar. ${PERSONA}`);
      }
      if (ped.pagoEstado === "por_validar") {
        return fallo("pago_en_revision", `Ese pedido tiene un comprobante en revisión y no se puede cambiar ahora. ${PERSONA}`);
      }
      if (ped.pagoEstado !== "pendiente" && ped.pagoEstado !== "rechazado") {
        return fallo("ya_pagado", `Ese pedido ya está pagado y no se cambia automáticamente. ${PERSONA}`);
      }
      if (ped.pedidoEstado !== "creado") {
        return fallo("ya_despachado", `Ese pedido ya fue confirmado y no se puede cambiar. ${PERSONA}`);
      }

      const itemsAntes = await tx
        .select()
        .from(schema.pedidoItems)
        .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));

      // ---- 1. Nuevas cantidades por producto (clave en minúsculas) ----
      const antes = new Map(itemsAntes.map((i) => [clave(i.productoId), i]));
      const despues = new Map<string, number>(itemsAntes.map((i) => [clave(i.productoId), i.cantidad]));
      const errores: string[] = [];

      for (const id of quitar) {
        const k = clave(id);
        if (!despues.has(k)) errores.push(`El producto "${id}" no está en el pedido ${codigo}.`);
        else despues.set(k, 0);
      }
      for (const c of cantidades) despues.set(clave(c.productoId), c.cantidad);
      for (const a of agregar) despues.set(clave(a.productoId), (despues.get(clave(a.productoId)) ?? 0) + a.cantidad);

      // ---- 2. Líneas resultantes con precios calculados por código (D9) ----
      const idsOfertasPrevias = itemsAntes.map((i) => i.ofertaId).filter((x): x is number => typeof x === "number");
      const idsNuevos = [...despues.entries()]
        .filter(([k, cant]) => cant > 0 && !antes.has(k))
        .map(([k]) => enCatalogo.get(k)?.id ?? k);
      const ahora = new Date();
      const ofertasPreviasMap = await ofertasPorIds(tenantId, idsOfertasPrevias);
      const ofertasNuevas = await ofertasParaProductos(tenantId, idsNuevos, ahora);

      const lineas: Array<ItemPedido & { ofertaIdPersistida?: number | null; ofertaNombrePersistida?: string | null }> = [];
      const subidas: Array<{ productoId: string; cantidad: number }> = [];
      const bajadas: Array<{ productoId: string; cantidad: number }> = [];
      const cambios: CambioLineaPedido[] = [];

      for (const [k, cant] of despues) {
        const previo = antes.get(k);
        const cantAntes = previo?.cantidad ?? 0;
        const prod = enCatalogo.get(k);
        const productoId = previo?.productoId ?? prod?.id ?? k;
        const nombre = previo?.nombre ?? prod?.nombre ?? k;

        if (cant > cantAntes) {
          if (!prod) {
            errores.push(previo ? `"${nombre}" ya no está disponible: no se pueden sumar unidades.` : `El id "${k}" no existe en el catálogo.`);
            continue;
          }
          const extra = cant - cantAntes;
          if (hayControlDeStock(prod.stock) && extra > prod.stock) {
            return fallo(
              "stock_insuficiente",
              prod.stock <= 0
                ? `"${prod.nombre}" no tiene stock disponible.`
                : `De "${prod.nombre}" solo quedan ${prod.stock} unidades más y se pidieron ${extra} más.`,
              { productoId: prod.id, disponibles: Math.max(0, prod.stock) },
            );
          }
          subidas.push({ productoId, cantidad: extra });
        } else if (cant < cantAntes) {
          bajadas.push({ productoId, cantidad: cantAntes - cant });
        }

        if (cant !== cantAntes) cambios.push({ productoId, nombre, antes: cantAntes, despues: cant });
        if (cant <= 0) continue;

        if (previo) {
          const lista = previo.precioListaBs ?? previo.precioUnitarioBs;
          const ofertaGuardada = previo.ofertaId ? (ofertasPreviasMap.get(previo.ofertaId) ?? null) : null;
          if (ofertaGuardada) {
            const calc = aplicarOfertaALinea(productoId, lista, cant, ofertaGuardada);
            lineas.push({
              productoId,
              nombre,
              cantidad: cant,
              precio_lista_bs: calc.precio_lista_bs,
              descuento_bs: calc.descuento_bs,
              precio_unitario_bs: calc.precio_unitario_bs,
              subtotal_bs: calc.subtotal_bs,
              oferta: calc.oferta,
              ofertaIdPersistida: calc.oferta?.id ?? null,
              ofertaNombrePersistida: calc.oferta?.nombre ?? null,
            });
          } else {
            const unit = previo.precioUnitarioBs;
            const sub = redondear(unit * cant);
            const desc = redondear(Math.max(0, redondear(lista * cant) - sub));
            lineas.push({
              productoId,
              nombre,
              cantidad: cant,
              precio_lista_bs: lista,
              descuento_bs: desc,
              precio_unitario_bs: unit,
              subtotal_bs: sub,
              oferta: previo.ofertaId && previo.ofertaNombre && desc > 0 ? { id: previo.ofertaId, nombre: previo.ofertaNombre, etiqueta: previo.ofertaNombre } : null,
              ofertaIdPersistida: desc > 0 ? previo.ofertaId : null,
              ofertaNombrePersistida: desc > 0 ? previo.ofertaNombre : null,
            });
          }
        } else {
          const catId = ofertasNuevas.categoriasPorProducto.get(prod!.id.toLowerCase()) ?? -1;
          const [calc] = aplicarOfertas(
            [{ productoId: prod!.id, categoriaId: catId, precio_bs: prod!.precio_bs, cantidad: cant }],
            ofertasNuevas.ofertas,
            ahora,
            ofertasNuevas.zonaHoraria,
          );
          lineas.push({
            productoId,
            nombre,
            cantidad: cant,
            precio_lista_bs: calc.precio_lista_bs,
            descuento_bs: calc.descuento_bs,
            precio_unitario_bs: calc.precio_unitario_bs,
            subtotal_bs: calc.subtotal_bs,
            oferta: calc.oferta,
            ofertaIdPersistida: calc.oferta?.id ?? null,
            ofertaNombrePersistida: calc.oferta?.nombre ?? null,
          });
        }
      }

      if (errores.length) return fallo("pedido_invalido", errores.join(" "), { errores });
      if (lineas.length === 0) {
        const m = "El pedido no puede quedar sin productos. Para anularlo, hay que cancelarlo.";
        return fallo("pedido_invalido", m, { errores: [m] });
      }

      // ---- 3. Entrega ----
      const entregaAntes = ped.tipoEntrega as TipoEntrega;
      const entregaNueva: TipoEntrega = entrada.tipoEntrega ?? entregaAntes;
      if (entregaNueva === "delivery" && entregaAntes !== "delivery" && negocio.entrega?.delivery === false) {
        const m = "Este negocio no hace delivery: solo recojo en tienda.";
        return fallo("pedido_invalido", m, { errores: [m] });
      }
      let direccion: string | null = ped.direccion;
      if (entregaNueva === "recojo") direccion = null;
      else if (entrada.direccion !== undefined) direccion = entrada.direccion?.trim() || null;
      if (entregaNueva === "delivery" && !direccion) {
        const [f] = await tx
          .select({ d: schema.clientes.direccion })
          .from(schema.clientes)
          .where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, resourceId)));
        direccion = f?.d ?? null;
      }
      const entregaCambia = entregaNueva !== entregaAntes;

      if (cambios.length === 0 && !entregaCambia && direccion === ped.direccion) {
        const m = "El pedido ya estaba así: no hubo cambios.";
        return fallo("pedido_invalido", m, { errores: [m] });
      }

      // ---- 4. Stock (inventario es el único escritor): primero se libera, después se reserva ----
      if (bajadas.length) await liberar(tx, tenantId, bajadas, { referencia: codigo, motivo: "pedido modificado por el cliente", usuario });
      if (subidas.length) await reservar(tx, tenantId, subidas, { referencia: codigo, motivo: "pedido modificado por el cliente", usuario });

      // ---- 5. Líneas y montos ----
      await tx.delete(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, codigo)));
      await tx.insert(schema.pedidoItems).values(
        lineas.map((l) => ({
          tenantId,
          pedidoCodigo: codigo,
          productoId: l.productoId,
          nombre: l.nombre,
          cantidad: l.cantidad,
          precioListaBs: l.precio_lista_bs ?? l.precio_unitario_bs,
          descuentoBs: l.descuento_bs ?? 0,
          ofertaId: l.ofertaIdPersistida ?? l.oferta?.id ?? null,
          ofertaNombre: l.ofertaNombrePersistida ?? l.oferta?.nombre ?? null,
          precioUnitarioBs: l.precio_unitario_bs,
          subtotalBs: l.subtotal_bs,
        })),
      );
      const subtotal = redondear(lineas.reduce((s, l) => s + l.subtotal_bs, 0));
      const descuentoTotal = redondear(lineas.reduce((s, l) => s + (l.descuento_bs ?? 0), 0));
      // El envío se cotiza después del pago: el pedido sin pagar no lleva costo de envío.
      const envio = 0;
      const total = redondear(subtotal + envio);

      const [cab] = await tx
        .update(schema.pedidos)
        .set({ subtotalBs: subtotal, descuentoBs: descuentoTotal, envioBs: envio, totalBs: total, tipoEntrega: entregaNueva, direccion, zona: entregaNueva === "recojo" ? null : ped.zona })
        .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
        .returning();

      // Si deja el delivery, se cierra lo que hubiera abierto para cotizarlo (pedidos antiguos con cotización previa).
      if (entregaAntes === "delivery" && entregaNueva === "recojo") {
        await tx
          .update(schema.cotizacionesEnvio)
          .set({ estado: "cancelada" })
          .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, codigo), eq(schema.cotizacionesEnvio.estado, "pendiente")));
        await tx
          .update(schema.tareasHumanas)
          .set({ estado: "atendido", atendidoEn: new Date(), atendidoPor: usuario })
          .where(
            and(
              eq(schema.tareasHumanas.tenantId, tenantId),
              eq(schema.tareasHumanas.pedidoCodigo, codigo),
              eq(schema.tareasHumanas.motivo, "cotizar_delivery"),
              eq(schema.tareasHumanas.estado, "abierto"),
            ),
          );
      }

      // ---- 6. Historial y auditoría ----
      const partes = cambios.map((c) => (c.despues === 0 ? `quitó ${c.nombre}` : c.antes === 0 ? `agregó ${c.despues} × ${c.nombre}` : `${c.nombre}: ${c.antes} → ${c.despues}`));
      if (entregaCambia) partes.push(`entrega: ${entregaAntes} → ${entregaNueva}`);
      else if (direccion !== ped.direccion) partes.push("cambió la dirección de delivery");
      const { moneda } = await localDelNegocio(tenantId, tx);
      const escribir = (n: number) => (moneda === "Bs" ? `Bs ${n}` : formatearMonto(n, moneda)); // en bolivianos, el formato de siempre
      partes.push(`total: ${escribir(ped.totalBs)} → ${escribir(total)}`);
      await registrarHistorial(tx, tenantId, {
        pedidoCodigo: codigo,
        carril: "pedido",
        estadoAnterior: ped.pedidoEstado,
        estadoNuevo: ped.pedidoEstado,
        usuario,
        nota: `Pedido modificado: ${partes.join("; ")}`.slice(0, 600),
      });
      await tx.insert(schema.auditoria).values({
        tenantId,
        quien: usuario,
        accion: "pedido_modificado",
        entidad: "pedido",
        entidadId: codigo,
        detalle: {
          cambios,
          entrega: entregaCambia ? { antes: entregaAntes, despues: entregaNueva } : null,
          totalAntesBs: ped.totalBs,
          totalDespuesBs: total,
        },
      });

      const lineasSalida: ItemPedido[] = lineas.map(
        ({ ofertaIdPersistida: _id, ofertaNombrePersistida: _nom, ...item }) => item,
      );
      const pedido: Pedido = {
        codigo,
        tenantId,
        estado: estadoResumenPedido(cab),
        pedidoEstado: cab.pedidoEstado as PedidoEstado,
        pagoEstado: cab.pagoEstado as PagoEstado,
        tipoEntrega: entregaNueva,
        zona: cab.zona,
        items: lineasSalida,
        subtotal_bs: cab.subtotalBs,
        descuento_bs: cab.descuentoBs,
        envio_bs: cab.envioBs,
        total_bs: cab.totalBs,
        creado: cab.creado.toISOString(),
        direccion: cab.direccion,
        entregaEstado: cab.entregaEstado,
        ...(cab.entregaEstado === "por_cotizar" ? { envioPorCotizar: true } : {}),
      };
      return { ok: true, pedido, cambios, entrega: entregaCambia ? { antes: entregaAntes, despues: entregaNueva } : null };
    });
  } catch (e) {
    if (e instanceof StockInsuficiente) {
      const prod = enCatalogo.get(clave(e.productoId));
      return fallo("stock_insuficiente", `Ya no hay stock suficiente de "${prod?.nombre ?? e.productoId}" para ese cambio.`, {
        productoId: prod?.id ?? e.productoId,
      });
    }
    throw e;
  }
}
