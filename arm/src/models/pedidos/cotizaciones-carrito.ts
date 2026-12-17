import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { PedidoInvalido, StockInsuficiente, redondear, type ItemPedido, type Pedido } from "@nova/contrato";
import { schema, transaccionApi } from "../db";
import { leerCatalogo, leerTarifas } from "../datos";
import { cargarNegocio } from "../negocio";
import { calcularCarrito, guardarPedido } from "./crear";
import { RESOURCE_MOSTRADOR } from "./mostrador";

/**
 * Cotización comercial versionada del carrito (ARM #5).
 *
 * - `emitirCotizacion` guarda un snapshot inmutable (líneas, precios, moneda, totales, condiciones y vigencia).
 *   No reserva stock. Deja una sola cotización `emitida` por cliente: misma huella → misma `quote_id` y
 *   `version`+1; otra huella → otra `quote_id`. Las anteriores quedan `reemplazadas`.
 * - `confirmarCotizacion` crea el pedido SOLO desde el snapshot, ligado a tenant + cliente + `quote_id` + `version`.
 *   Bajo bloqueo revalida precio, disponibilidad, stock, moneda y entrega; ante cualquier cambio material
 *   no crea nada y exige una nueva cotización y una nueva aceptación.
 * La dirección no es condición material: el delivery se cotiza después del pago.
 */

export const VIGENCIA_COTIZACION_MIN = { defecto: 120, minimo: 5, maximo: 1440 } as const;

export type MotivoCotizacionRechazada = "invalida" | "vencida" | "no_vigente" | "cambiada";

export type CambioCotizacion =
  | { productoId: string; motivo: "precio"; antes_bs: number; ahora_bs: number }
  | { productoId: string; motivo: "no_disponible" | "stock" }
  | { motivo: "moneda"; antes: string; ahora: string }
  | { motivo: "entrega"; tipoEntrega: "recojo" | "delivery" };

/** Rechazo de negocio sin efectos: el savepoint revierte todo lo hecho dentro de la confirmación. */
export class CotizacionRechazada extends Error {
  constructor(
    public motivo: MotivoCotizacionRechazada,
    public detalles?: Record<string, unknown>,
  ) {
    super(`cotizacion_${motivo}`);
  }
}

export type EntradaEmitirCotizacion = {
  resourceId: string;
  items: Array<{ productoId: string; cantidad: number }>;
  tipoEntrega: "recojo" | "delivery";
  deliveryExterno?: boolean;
};

export type CotizacionEmitida = {
  ok: true;
  quote_id: string;
  version: number;
  estado: "emitida";
  vigenteHasta: string;
  moneda: string;
  tipoEntrega: "recojo" | "delivery";
  lineas: ItemPedido[];
  subtotal_bs: number;
  envio_bs: number | null;
  envioPorCotizar: boolean;
  total_bs: number;
};

export type EntradaConfirmarCotizacion = {
  resourceId: string;
  quote_id: string;
  version: number;
  reemplazar?: string[];
  direccion?: string | null;
};

/** Minutos de vigencia del negocio (`config.cotizacion.vigencia_minutos`), acotados a 5 min–24 h. */
export function vigenciaCotizacionMinutos(negocio: unknown): number {
  const v = Number((negocio as { cotizacion?: { vigencia_minutos?: unknown } } | null)?.cotizacion?.vigencia_minutos);
  if (!Number.isFinite(v)) return VIGENCIA_COTIZACION_MIN.defecto;
  return Math.min(VIGENCIA_COTIZACION_MIN.maximo, Math.max(VIGENCIA_COTIZACION_MIN.minimo, Math.round(v)));
}

/** Huella del carrito: líneas canónicas ordenadas + condiciones de entrega. */
export function huellaCarrito(lineas: Array<{ productoId: string; cantidad: number }>, tipoEntrega: string, deliveryExterno: boolean): string {
  const canon = lineas.map((l) => [l.productoId, l.cantidad] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return createHash("sha256").update(JSON.stringify({ l: canon, e: tipoEntrega, d: deliveryExterno })).digest("hex");
}

/** Une repeticiones del mismo producto (sin distinguir mayúsculas) antes de cotizar. */
function agruparItems(items: EntradaEmitirCotizacion["items"]) {
  const porId = new Map<string, { productoId: string; cantidad: number }>();
  for (const it of items) {
    const clave = it.productoId.trim().toLowerCase();
    const previo = porId.get(clave);
    if (previo) previo.cantidad += it.cantidad;
    else porId.set(clave, { productoId: it.productoId.trim(), cantidad: it.cantidad });
  }
  return [...porId.values()];
}

function exigirClienteIdentificado(resourceId: string): string {
  const r = resourceId.trim();
  // Mostrador es una identidad compartida: no puede aceptar una cotización en nombre de nadie.
  if (!r || r === RESOURCE_MOSTRADOR) throw new PedidoInvalido(["La cotización requiere un cliente identificado."]);
  return r;
}

export async function emitirCotizacion(tenantId: string, entrada: EntradaEmitirCotizacion): Promise<CotizacionEmitida> {
  const resourceId = exigirClienteIdentificado(entrada.resourceId);
  const deliveryExterno = entrada.deliveryExterno === true;
  return transaccionApi(async (tx) => {
    // Serializa las emisiones del mismo cliente (la confirmación toma la fila de la cotización, nunca este lock).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["arm5-cotizacion", tenantId, resourceId])}, 0))`);

    const r = await calcularCarrito(tenantId, {
      items: agruparItems(entrada.items),
      entrega: entrada.tipoEntrega,
      deliveryExterno,
    }, { soloVisibles: true });
    if (r.errores.length) throw new PedidoInvalido(r.errores);
    const negocio = await cargarNegocio(tenantId);
    const minutos = vigenciaCotizacionMinutos(negocio);
    const huella = huellaCarrito(r.lineas, entrada.tipoEntrega, deliveryExterno);

    const [vigente] = await tx
      .select({ quoteId: schema.cotizacionesCarrito.quoteId, version: schema.cotizacionesCarrito.version, huella: schema.cotizacionesCarrito.huella })
      .from(schema.cotizacionesCarrito)
      .where(and(
        eq(schema.cotizacionesCarrito.tenantId, tenantId),
        eq(schema.cotizacionesCarrito.resourceId, resourceId),
        eq(schema.cotizacionesCarrito.estado, "emitida"),
      ))
      .for("update");
    if (vigente) {
      await tx
        .update(schema.cotizacionesCarrito)
        .set({ estado: "reemplazada" })
        .where(and(
          eq(schema.cotizacionesCarrito.tenantId, tenantId),
          eq(schema.cotizacionesCarrito.quoteId, vigente.quoteId),
          eq(schema.cotizacionesCarrito.version, vigente.version),
        ));
    }
    const mismaIntencion = vigente?.huella === huella;
    const quoteId = mismaIntencion ? vigente.quoteId : randomUUID();
    const version = mismaIntencion ? vigente.version + 1 : 1;

    const envioBs = r.envioPorCotizar ? null : r.envio;
    const totalBs = redondear(r.subtotal + (envioBs ?? 0));
    const [fila] = await tx
      .insert(schema.cotizacionesCarrito)
      .values({
        tenantId,
        quoteId,
        version,
        resourceId,
        huella,
        estado: "emitida",
        tipoEntrega: entrada.tipoEntrega,
        deliveryExterno,
        moneda: r.moneda,
        subtotalBs: r.subtotal,
        envioBs,
        envioPorCotizar: r.envioPorCotizar,
        totalBs,
        vigenteHasta: sql`now() + make_interval(mins => ${minutos})`,
      })
      .returning({ vigenteHasta: schema.cotizacionesCarrito.vigenteHasta });

    await tx.insert(schema.cotizacionLineas).values(
      r.lineas.map((l) => ({
        tenantId,
        quoteId,
        version,
        productoId: l.productoId,
        nombre: l.nombre,
        cantidad: l.cantidad,
        precioUnitarioBs: l.precio_unitario_bs,
        subtotalBs: l.subtotal_bs,
      })),
    );

    return {
      ok: true,
      quote_id: quoteId,
      version,
      estado: "emitida",
      vigenteHasta: fila.vigenteHasta.toISOString(),
      moneda: r.moneda,
      tipoEntrega: entrada.tipoEntrega,
      lineas: r.lineas,
      subtotal_bs: r.subtotal,
      envio_bs: envioBs,
      envioPorCotizar: r.envioPorCotizar,
      total_bs: totalBs,
    };
  });
}

/** Compara el snapshot con el catálogo vigente. Llamar con los productos ya bloqueados. */
async function cambiosFrenteAlCatalogo(
  tenantId: string,
  cot: { moneda: string; tipoEntrega: string },
  lineas: ItemPedido[],
): Promise<CambioCotizacion[]> {
  const catalogo = await leerCatalogo(tenantId, { soloVisibles: true });
  const tarifas = await leerTarifas(tenantId);
  const negocio = await cargarNegocio(tenantId);
  const cambios: CambioCotizacion[] = [];
  for (const l of lineas) {
    const p = catalogo.find((x) => x.id === l.productoId);
    if (!p) cambios.push({ productoId: l.productoId, motivo: "no_disponible" });
    else if (p.precio_bs !== l.precio_unitario_bs) {
      cambios.push({ productoId: l.productoId, motivo: "precio", antes_bs: l.precio_unitario_bs, ahora_bs: p.precio_bs });
    }
  }
  if (tarifas.moneda !== cot.moneda) cambios.push({ motivo: "moneda", antes: cot.moneda, ahora: tarifas.moneda });
  if (cot.tipoEntrega === "delivery" && negocio.entrega?.delivery === false) {
    cambios.push({ motivo: "entrega", tipoEntrega: "delivery" });
  }
  return cambios;
}

export async function confirmarCotizacion(
  tenantId: string,
  entrada: EntradaConfirmarCotizacion,
): Promise<Pedido & { quote_id: string; version: number }> {
  const resourceId = exigirClienteIdentificado(entrada.resourceId);
  return transaccionApi(async (tx) => {
    // Primer bloqueo de la confirmación: la propia cotización. Dos confirmaciones (aun con claves
    // de idempotencia distintas) se serializan aquí y solo una encuentra la cotización `emitida`.
    const [cot] = await tx
      .select({
        quoteId: schema.cotizacionesCarrito.quoteId,
        version: schema.cotizacionesCarrito.version,
        estado: schema.cotizacionesCarrito.estado,
        tipoEntrega: schema.cotizacionesCarrito.tipoEntrega,
        moneda: schema.cotizacionesCarrito.moneda,
        subtotalBs: schema.cotizacionesCarrito.subtotalBs,
        envioBs: schema.cotizacionesCarrito.envioBs,
        totalBs: schema.cotizacionesCarrito.totalBs,
        vigente: sql<boolean>`${schema.cotizacionesCarrito.vigenteHasta} > now()`,
      })
      .from(schema.cotizacionesCarrito)
      .where(and(
        eq(schema.cotizacionesCarrito.tenantId, tenantId),
        eq(schema.cotizacionesCarrito.quoteId, entrada.quote_id),
        eq(schema.cotizacionesCarrito.version, entrada.version),
        // Ajena o inexistente responden igual: no se revela cuál de las dos es.
        eq(schema.cotizacionesCarrito.resourceId, resourceId),
      ))
      .for("update");
    if (!cot) throw new CotizacionRechazada("invalida");

    if (cot.estado === "consumida") {
      const [ped] = await tx
        .select({ codigo: schema.pedidos.codigo })
        .from(schema.pedidos)
        .where(and(
          eq(schema.pedidos.tenantId, tenantId),
          eq(schema.pedidos.cotizacionId, cot.quoteId),
          eq(schema.pedidos.cotizacionVersion, cot.version),
        ));
      throw new CotizacionRechazada("no_vigente", ped ? { pedidoCodigo: ped.codigo } : undefined);
    }
    if (cot.estado !== "emitida") throw new CotizacionRechazada("no_vigente");
    if (cot.vigente !== true) throw new CotizacionRechazada("vencida");

    const filas = await tx
      .select()
      .from(schema.cotizacionLineas)
      .where(and(
        eq(schema.cotizacionLineas.tenantId, tenantId),
        eq(schema.cotizacionLineas.quoteId, cot.quoteId),
        eq(schema.cotizacionLineas.version, cot.version),
      ))
      .orderBy(asc(schema.cotizacionLineas.productoId));
    if (!filas.length) throw new Error("Cotización sin líneas");
    const items: ItemPedido[] = filas.map((f) => ({
      productoId: f.productoId,
      nombre: f.nombre,
      cantidad: f.cantidad,
      precio_unitario_bs: f.precioUnitarioBs,
      subtotal_bs: f.subtotalBs,
    }));

    let pedido: Pedido;
    try {
      pedido = await guardarPedido(tenantId, {
        resourceId,
        reemplazar: entrada.reemplazar,
        tipoEntrega: cot.tipoEntrega as "recojo" | "delivery",
        zona: null,
        direccion: entrada.direccion ?? null,
        entregaEstado: "por_preparar",
        items,
        subtotal_bs: cot.subtotalBs,
        envio_bs: cot.envioBs ?? 0,
        total_bs: cot.totalBs,
        cotizacion: { id: cot.quoteId, version: cot.version },
        validarTrasReservar: async () => {
          const cambios = await cambiosFrenteAlCatalogo(tenantId, cot, items);
          if (cambios.length) throw new CotizacionRechazada("cambiada", { cambios });
        },
      });
    } catch (e) {
      // `reservar` no encontró stock suficiente (o el producto dejó de estar activo): cambio material.
      if (e instanceof StockInsuficiente) {
        throw new CotizacionRechazada("cambiada", { cambios: [{ productoId: e.productoId, motivo: "stock" }] });
      }
      throw e;
    }

    const consumida = await tx
      .update(schema.cotizacionesCarrito)
      .set({ estado: "consumida", consumidaEn: sql`now()` })
      .where(and(
        eq(schema.cotizacionesCarrito.tenantId, tenantId),
        eq(schema.cotizacionesCarrito.quoteId, cot.quoteId),
        eq(schema.cotizacionesCarrito.version, cot.version),
        eq(schema.cotizacionesCarrito.estado, "emitida"),
      ))
      .returning({ version: schema.cotizacionesCarrito.version });
    if (consumida.length !== 1) throw new Error("No se pudo consumir la cotización bloqueada");

    return { ...pedido, quote_id: cot.quoteId, version: cot.version };
  });
}
