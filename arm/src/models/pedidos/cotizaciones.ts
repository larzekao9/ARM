import { montosDe } from "../datos";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { redondear } from "@nova/contrato";
import { ubicacionDeTexto } from "@nova/comun/ubicacion";
import { db, schema } from "../db";
import { emitirEvento } from "../eventos-salida";
import { extraerDatosDelCliente } from "../clientes-texto";
import { transicionarPedido } from "./estados";
import { registrarHistorial, type TxPedido } from "./historial";

/**
 * DELIVERY (empresa externa, SIEMPRE se cotiza). Va DESPUÉS de pagar el pedido:
 *
 *   pago del pedido aprobado ──► pendiente_datos   (el cliente aún no dio ubicación y teléfono)
 *   datos completos ───────────► pendiente         (una persona cotiza con la empresa de delivery; tarea `cotizar_delivery`)
 *   la persona cotiza ─────────► cotizada          (se le informa el precio al cliente)
 *   el cliente elige ──────────► aceptada          · «directo»: él le paga a la empresa (tarea `pedir_delivery`)
 *                                por_pagar         · «tienda»: se le cobra el envío, la tienda paga a la empresa
 *   comprobante del envío ─────► por_validar ─► aceptada (tarea `pedir_delivery`)
 *   la persona pide el delivery ► pedida           (recién ahí el pedido puede pasar a «en camino»)
 *
 * El envío NUNCA cambia el total del pedido (los productos ya están pagados): el precio del delivery vive en la cotización.
 * Los datos del cliente los lee el CÓDIGO de lo que escribió (nunca de un PDF o foto) y son datos, no órdenes (regla 4).
 */

const limpiar = (t: string, max: number) => t.replace(/[\u0000-\u001f\u007f<>`{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// ---------- lectura de los datos que escribió el cliente (función pura) ----------

export type DatosDelivery = { direccion?: string; ubicacion?: string; telefono?: string; nota?: string };

const RE_TELEFONO = /(?:\+?\s?591[\s-]?)?\b([67]\d{3}[\s-]?\d{4}|[39]\d{2}[\s-]?\d{3}[\s-]?\d{3,4})\b|\b(?:tel[eé]fono|celular|cel|whatsapp|contacto)\s*(?:es|:)?\s*(\+?\d[\d\s-]{6,13}\d)/i;
const RE_NOTA = /\b(?:nota|referencia|ref|observaci[oó]n)\s*[:\-]\s*(.{3,200})/i;

export function extraerDatosDelivery(texto: string): DatosDelivery {
  const t = texto.replace(/\s+/g, " ").trim();
  const salida: DatosDelivery = {};
  const ubicacion = ubicacionDeTexto(t);
  if (ubicacion) salida.ubicacion = limpiar(ubicacion, 300);
  // El teléfono se busca sin enlaces ni coordenadas: los números de un enlace de mapa no son un teléfono.
  const tel = RE_TELEFONO.exec(t.replace(/https?:\/\/\S+/gi, " ").replace(/-?\d{1,3}\.\d{3,}\s*[,;]\s*-?\d{1,3}\.\d{3,}/g, " "));
  const crudo = tel?.[1] ?? tel?.[2];
  if (crudo) {
    const digitos = crudo.replace(/\D/g, "");
    if (digitos.length >= 7 && digitos.length <= 13) salida.telefono = digitos;
  }
  const nota = RE_NOTA.exec(t);
  // La dirección se busca sin la parte de la nota ni los enlaces, para no mezclarlas.
  const sinNota = nota ? t.slice(0, nota.index) : t;
  const sinEnlace = sinNota
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[,;.]?\s*(?:y\s+)?(?:mi\s+)?(?:tel[eé]fono|celular|cel|whatsapp|contacto)\s*(?:es|:)?\s*\+?\d[\d\s-]{6,13}\d\.?/gi, " ");
  const dir = extraerDatosDelCliente(sinEnlace).direccion;
  if (dir) salida.direccion = dir.replace(/(-?\d{1,2}\.\d{3,})\s*[,;]\s*(-?\d{1,3}\.\d{3,})/, "").replace(RE_TELEFONO, "").replace(/(?:[\s,;.-]+(?:y|mi|es))*[\s,;.-]*$/i, "").trim() || undefined;
  if (nota) salida.nota = limpiar(nota[1], 300);
  return salida;
}

/**
 * Teléfono del cliente cuando escribe por WhatsApp (`wa:+59171234567` → `59171234567`): ya es un contacto válido,
 * no hay que pedírselo de nuevo. Otros canales (`bsuid:`, mostrador) no traen teléfono.
 */
export function telefonoDeResource(resourceId: string | null | undefined): string | undefined {
  if (!resourceId?.startsWith("wa:")) return undefined;
  const digitos = resourceId.slice(3).replace(/\D/g, "");
  return digitos.length >= 7 && digitos.length <= 15 ? digitos : undefined;
}

/** Qué falta para poder cotizar: ubicación o dirección (con calle y número) y teléfono. */
export function faltantesDelivery(d: { direccion?: string | null; ubicacion?: string | null; telefono?: string | null }): string[] {
  const faltan: string[] = [];
  if (!d.direccion && !d.ubicacion) faltan.push("ubicación (enlace del mapa) o dirección con calle y número");
  if (!d.telefono) faltan.push("teléfono de contacto");
  return faltan;
}

// ---------- ciclo de vida ----------

/** Se llama al aprobar el pago del pedido: si es delivery, queda esperando los datos del cliente. */
export async function abrirDelivery(tx: TxPedido, tenantId: string, ped: { codigo: string; tipoEntrega: string; direccion: string | null }) {
  if (ped.tipoEntrega !== "delivery") return;
  const [ya] = await tx
    .select({ id: schema.cotizacionesEnvio.id })
    .from(schema.cotizacionesEnvio)
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, ped.codigo)));
  if (ya) return;
  await tx.insert(schema.cotizacionesEnvio).values({ tenantId, pedidoCodigo: ped.codigo, direccion: ped.direccion, estado: "pendiente_datos" });
}

/** Transiciones de cotización disparadas desde `pagos.ts` (solo `models/pedidos/` escribe `cotizaciones_envio`). */
export async function marcarCotizacionPorValidar(tx: TxPedido, cotizacionId: number) {
  await tx.update(schema.cotizacionesEnvio).set({ estado: "por_validar" }).where(eq(schema.cotizacionesEnvio.id, cotizacionId));
}

export async function aprobarCotizacionEnvio(tx: TxPedido, tenantId: string, pedidoCodigo: string) {
  await tx
    .update(schema.cotizacionesEnvio)
    .set({ estado: "aceptada" })
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, pedidoCodigo), eq(schema.cotizacionesEnvio.estado, "por_validar")));
}

export async function rechazarCotizacionEnvio(tx: TxPedido, tenantId: string, pedidoCodigo: string) {
  await tx
    .update(schema.cotizacionesEnvio)
    .set({ estado: "por_pagar" })
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, pedidoCodigo), eq(schema.cotizacionesEnvio.estado, "por_validar")));
}

const ESTADOS_VIVOS = ["pendiente_datos", "pendiente", "cotizada", "por_pagar", "por_validar", "aceptada", "pedida"] as const;

/** La cotización viva de un pedido PAGADO del cliente (la más reciente), o la del pedido que nombró. */
export async function deliveryDeCliente(tenantId: string, resourceId: string, pedidoCodigo?: string | null) {
  const filtros = [
    eq(schema.pedidos.tenantId, tenantId),
    eq(schema.pedidos.resourceId, resourceId),
    eq(schema.pedidos.tipoEntrega, "delivery"),
    eq(schema.pedidos.pagoEstado, "pagado"),
    ne(schema.pedidos.pedidoEstado, "cancelado"),
    inArray(schema.cotizacionesEnvio.estado, [...ESTADOS_VIVOS]),
  ];
  if (pedidoCodigo) filtros.push(eq(schema.pedidos.codigo, pedidoCodigo.toUpperCase()));
  const [f] = await db
    .select({ c: schema.cotizacionesEnvio, pedidoNumero: schema.pedidos.numero })
    .from(schema.cotizacionesEnvio)
    .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.cotizacionesEnvio.tenantId), eq(schema.pedidos.codigo, schema.cotizacionesEnvio.pedidoCodigo)))
    .where(and(...filtros))
    .orderBy(desc(schema.pedidos.numero))
    .limit(1);
  return f?.c ?? null;
}

export type ResultadoDatosDelivery =
  | { ok: true; pedidoCodigo: string; estado: string; faltan: string[]; recibido: string[] }
  | { ok: false; motivo: "sin_pedido_pagado" | "ya_cotizado" | "sin_datos" };

/** Guarda lo que el cliente escribió (ubicación, dirección, teléfono, nota). Cuando está completo pasa a `pendiente` y abre la tarea de cotizar. */
export async function registrarDatosDelivery(
  tenantId: string,
  p: { resourceId: string; texto: string; pedidoCodigo?: string | null },
): Promise<ResultadoDatosDelivery> {
  const cot = await deliveryDeCliente(tenantId, p.resourceId, p.pedidoCodigo);
  if (!cot) return { ok: false, motivo: "sin_pedido_pagado" };
  if (!["pendiente_datos", "pendiente"].includes(cot.estado)) return { ok: false, motivo: "ya_cotizado" };
  const d = extraerDatosDelivery(p.texto);
  const recibido = [d.ubicacion && "ubicación", d.direccion && "dirección", d.telefono && "teléfono", d.nota && "nota"].filter(Boolean) as string[];
  if (recibido.length === 0) return { ok: false, motivo: "sin_datos" };

  return db.transaction(async (tx) => {
    await tx
      .select({ codigo: schema.pedidos.codigo })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, cot.pedidoCodigo)))
      .for("update");
    const [vivo] = await tx
      .select()
      .from(schema.cotizacionesEnvio)
      .where(eq(schema.cotizacionesEnvio.id, cot.id))
      .for("update");
    if (!vivo || !["pendiente_datos", "pendiente"].includes(vivo.estado)) return { ok: false as const, motivo: "ya_cotizado" as const };
    const nuevo = {
      direccion: d.direccion ?? vivo.direccion,
      ubicacion: d.ubicacion ?? vivo.ubicacion,
      // Si no escribió otro número, el de su WhatsApp sirve de contacto.
      telefono: d.telefono ?? vivo.telefono ?? telefonoDeResource(p.resourceId) ?? null,
      nota: d.nota ?? vivo.nota,
    };
    const faltan = faltantesDelivery(nuevo);
    const completo = faltan.length === 0;
    await tx
      .update(schema.cotizacionesEnvio)
      .set({ ...nuevo, estado: completo ? "pendiente" : "pendiente_datos" })
      .where(eq(schema.cotizacionesEnvio.id, cot.id));
    // La dirección más específica queda también en el pedido (la usa «en camino»).
    await tx
      .update(schema.pedidos)
      .set({ direccion: nuevo.direccion ?? nuevo.ubicacion })
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, cot.pedidoCodigo)));
    if (completo && vivo.estado === "pendiente_datos") {
      await tx.insert(schema.tareasHumanas).values({
        tenantId,
        resourceId: p.resourceId,
        motivo: "cotizar_delivery",
        pedidoCodigo: cot.pedidoCodigo,
        resumen: `Cotizar delivery del pedido ${cot.pedidoCodigo}: ${[nuevo.direccion, nuevo.ubicacion && `mapa ${nuevo.ubicacion}`, nuevo.telefono && `tel. ${nuevo.telefono}`, nuevo.nota && `nota: ${nuevo.nota}`].filter(Boolean).join(" · ")}`.slice(0, 1000),
      });
      await tx.insert(schema.auditoria).values({ tenantId, quien: "sistema", accion: "delivery_datos_recibidos", entidad: "pedido", entidadId: cot.pedidoCodigo, detalle: { recibido } });
    }
    return { ok: true as const, pedidoCodigo: cot.pedidoCodigo, estado: completo ? "pendiente" : "pendiente_datos", faltan, recibido };
  });
}

export type ResultadoCotizacionEnvio =
  | { ok: true; pedidoCodigo: string; subtotalBs: number; envioBs: number; totalBs: number; transportista: string }
  | { ok: false; motivo: "no_existe" | "no_por_cotizar" | "datos_invalidos"; mensaje: string };

/** SOLO PANEL. La persona cotiza con la empresa de delivery: el precio queda en la cotización y NO cambia el total del pedido. */
export async function cotizarEnvioDePedido(
  tenantId: string,
  codigo: string,
  p: {
    costoClienteBs: number;
    transportista: string;
    costoRealBs?: number | null;
    notaTienda?: string | null;
    tiempoEstimado?: string | null;
    usuario: string;
  },
): Promise<ResultadoCotizacionEnvio> {
  if (!p.usuario.trim()) throw new Error("Cotizar un envío requiere una persona identificada");
  const transportista = p.transportista.trim().slice(0, 120);
  if (!transportista) return { ok: false, motivo: "datos_invalidos", mensaje: "Indique el nombre del transportista o empresa de envío." };
  if (!Number.isFinite(p.costoClienteBs) || p.costoClienteBs < 0) {
    return { ok: false, motivo: "datos_invalidos", mensaje: "El costo de envío debe ser un monto válido mayor o igual a 0." };
  }
  if (p.costoRealBs != null && (!Number.isFinite(p.costoRealBs) || p.costoRealBs < 0)) {
    return { ok: false, motivo: "datos_invalidos", mensaje: "El costo real del transporte debe ser un monto válido mayor o igual a 0." };
  }
  const costoCliente = redondear(p.costoClienteBs);
  const costoReal = p.costoRealBs != null ? redondear(p.costoRealBs) : null;
  const notaTienda = p.notaTienda ? limpiar(p.notaTienda, 300) || null : null;
  const tiempoEstimado = p.tiempoEstimado ? limpiar(p.tiempoEstimado, 60) || null : null;

  return db.transaction(async (tx) => {
    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
      .for("update");
    if (!ped) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe ese pedido." };
    const [cot] = await tx
      .select()
      .from(schema.cotizacionesEnvio)
      .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, codigo), eq(schema.cotizacionesEnvio.estado, "pendiente")))
      .for("update");
    if (!cot || ped.pedidoEstado === "cancelado") {
      return { ok: false as const, motivo: "no_por_cotizar" as const, mensaje: "Ese pedido no está esperando cotización de envío (falta que el cliente dé su ubicación y teléfono, o ya se cotizó)." };
    }
    const ahora = new Date();
    await tx
      .update(schema.cotizacionesEnvio)
      .set({
        transportista,
        costoClienteBs: costoCliente,
        costoRealBs: costoReal,
        notaTienda,
        tiempoEstimado,
        estado: "cotizada",
        cotizadoPor: p.usuario,
        cotizadoEn: ahora,
      })
      .where(eq(schema.cotizacionesEnvio.id, cot.id));
    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: p.usuario })
      .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, codigo), eq(schema.tareasHumanas.motivo, "cotizar_delivery"), eq(schema.tareasHumanas.estado, "abierto")));
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: p.usuario,
      accion: "envio_cotizado",
      entidad: "pedido",
      entidadId: codigo,
      detalle: {
        transportista,
        costoClienteBs: costoCliente,
        costoRealBs: costoReal,
        ...(notaTienda ? { notaTienda } : {}),
        ...(tiempoEstimado ? { tiempoEstimado } : {}),
      },
    });
    await emitirEvento(tx, tenantId, {
      tipo: "envio_cotizado",
      pedidoCodigo: codigo,
      resourceId: ped.resourceId,
      datos: {
        transportista,
        costoEnvioBs: costoCliente,
        ...(notaTienda ? { notaTienda } : {}),
        ...(tiempoEstimado ? { tiempoEstimado } : {}),
      },
    });
    return { ok: true as const, pedidoCodigo: codigo, subtotalBs: ped.subtotalBs, envioBs: costoCliente, totalBs: redondear(ped.subtotalBs + costoCliente), transportista };
  });
}

export type ResultadoPasarARecojo =
  | { ok: true; pedidoCodigo: string; tipoEntrega: "recojo" }
  | {
      ok: false;
      motivo: "no_existe" | "ya_pedido" | "no_es_delivery" | "requiere_persona";
      mensaje: string;
      tareaId?: number;
    };

/**
 * Pasa a recojo en tienda un pedido PAGADO de delivery antes de que el delivery esté `pedida` (D4).
 * Nunca cambia montos del pedido. Si el cliente ya pagó o envió comprobante del envío (`por_validar`
 * o `aceptada` con modalidad `tienda`), no cambia nada y abre una tarea `atencion_cliente`.
 */
export async function pasarARecojo(
  tenantId: string,
  p: { pedidoCodigo?: string | null; resourceId?: string | null; usuario: string; origen: "cliente" | "panel" },
): Promise<ResultadoPasarARecojo> {
  const usuario = p.usuario.trim() || "sistema";
  return db.transaction(async (tx) => {
    const filtros = [
      eq(schema.pedidos.tenantId, tenantId),
      eq(schema.pedidos.pagoEstado, "pagado"),
      ne(schema.pedidos.pedidoEstado, "cancelado"),
    ];
    if (p.pedidoCodigo?.trim()) {
      filtros.push(eq(schema.pedidos.codigo, p.pedidoCodigo.trim().toUpperCase()));
    } else {
      filtros.push(eq(schema.pedidos.tipoEntrega, "delivery"));
    }
    if (p.resourceId?.trim()) {
      filtros.push(eq(schema.pedidos.resourceId, p.resourceId.trim()));
    }

    const [ped] = await tx
      .select()
      .from(schema.pedidos)
      .where(and(...filtros))
      .orderBy(desc(schema.pedidos.numero))
      .limit(1)
      .for("update");

    if (!ped) {
      return { ok: false as const, motivo: "no_existe" as const, mensaje: "No encontré un pedido pagado para pasar a recojo." };
    }
    if (ped.tipoEntrega !== "delivery") {
      return { ok: false as const, motivo: "no_es_delivery" as const, mensaje: `El pedido ${ped.codigo} ya es para recojo en tienda.` };
    }

    const [cot] = await tx
      .select()
      .from(schema.cotizacionesEnvio)
      .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, ped.codigo)))
      .orderBy(desc(schema.cotizacionesEnvio.id))
      .limit(1)
      .for("update");

    if (cot?.estado === "pedida" || ped.entregaEstado === "en_camino" || ped.entregaEstado === "entregado") {
      return {
        ok: false as const,
        motivo: "ya_pedido" as const,
        mensaje: `El delivery del pedido ${ped.codigo} ya fue pedido a la empresa y no se puede cambiar a recojo.`,
      };
    }

    if (cot && (cot.estado === "por_validar" || (cot.estado === "aceptada" && cot.modalidadPago === "tienda"))) {
      const montoEnvio = cot.costoClienteBs ?? 0;
      const [tarea] = await tx
        .insert(schema.tareasHumanas)
        .values({
          tenantId,
          resourceId: ped.resourceId ?? "sin-cliente",
          motivo: "atencion_cliente",
          pedidoCodigo: ped.codigo,
          resumen: `El cliente prefiere recoger; ya pagó el envío: devolver ${(await montosDe(tenantId, tx))(montoEnvio)}`,
          detalle: `Pedido ${ped.codigo} (${p.origen}). Cotización #${cot.id} en estado ${cot.estado} (${cot.modalidadPago ?? "tienda"}).`,
        })
        .returning({ id: schema.tareasHumanas.id });
      await tx.insert(schema.auditoria).values({
        tenantId,
        quien: usuario,
        accion: "delivery_recojo_requiere_persona",
        entidad: "pedido",
        entidadId: ped.codigo,
        detalle: { origen: p.origen, cotizacionId: cot.id, estado: cot.estado, montoEnvioBs: montoEnvio, tareaId: tarea.id },
      });
      return {
        ok: false as const,
        motivo: "requiere_persona" as const,
        mensaje: `Ya se registró pago o comprobante del envío del pedido ${ped.codigo}; una persona del equipo revisará el cambio a recojo y la devolución del envío.`,
        tareaId: tarea.id,
      };
    }

    const ahora = new Date();
    if (cot && cot.estado !== "cancelada" && cot.estado !== "rechazada") {
      await tx
        .update(schema.cotizacionesEnvio)
        .set({ estado: "rechazada" })
        .where(eq(schema.cotizacionesEnvio.id, cot.id));
    }

    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.pedidoCodigo, ped.codigo),
          inArray(schema.tareasHumanas.motivo, ["cotizar_delivery", "pedir_delivery"]),
          eq(schema.tareasHumanas.estado, "abierto"),
        ),
      );

    await tx
      .update(schema.pedidos)
      .set({ tipoEntrega: "recojo", direccion: null, zona: null })
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, ped.codigo)));

    if (ped.entregaEstado === "por_cotizar" || ped.entregaEstado === "cotizado") {
      await transicionarPedido(tx, tenantId, ped.codigo, {
        entregaEstado: "por_preparar",
        usuario,
        nota: "Pasado a recojo en tienda",
        auditar: false,
      });
    } else {
      await registrarHistorial(tx, tenantId, {
        pedidoCodigo: ped.codigo,
        carril: "envio",
        estadoAnterior: ped.entregaEstado,
        estadoNuevo: ped.entregaEstado,
        usuario,
        nota: "Pasado a recojo en tienda",
      });
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "delivery_pasado_a_recojo",
      entidad: "pedido",
      entidadId: ped.codigo,
      detalle: { origen: p.origen, estadoPrevio: cot?.estado ?? null },
    });

    await emitirEvento(tx, tenantId, {
      tipo: "envio_rechazado",
      pedidoCodigo: ped.codigo,
      resourceId: ped.resourceId,
      datos: { origen: p.origen },
    });

    return { ok: true as const, pedidoCodigo: ped.codigo, tipoEntrega: "recojo" as const };
  });
}

export type ResultadoPagoEnvio =
  | { ok: true; pedidoCodigo: string; estado: "aceptada" | "por_pagar"; modalidad: "directo" | "tienda"; montoBs: number; transportista: string | null }
  | { ok: false; motivo: "sin_cotizacion" | "no_cotizada" };

/** El cliente (el servidor fija su `resourceId`) elige quién paga el envío: él directo a la empresa, o la tienda (se le cobra el monto). */
export async function elegirPagoEnvio(
  tenantId: string,
  p: { resourceId: string; modalidad: "directo" | "tienda"; pedidoCodigo?: string | null },
): Promise<ResultadoPagoEnvio> {
  const cot = await deliveryDeCliente(tenantId, p.resourceId, p.pedidoCodigo);
  if (!cot) return { ok: false, motivo: "sin_cotizacion" };
  if (cot.estado !== "cotizada") return { ok: false, motivo: "no_cotizada" };
  const monto = cot.costoClienteBs ?? 0;
  return db.transaction(async (tx) => {
    await tx
      .select({ codigo: schema.pedidos.codigo })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, cot.pedidoCodigo)))
      .for("update");
    const [vivo] = await tx.select().from(schema.cotizacionesEnvio).where(eq(schema.cotizacionesEnvio.id, cot.id)).for("update");
    if (!vivo || vivo.estado !== "cotizada") return { ok: false as const, motivo: "no_cotizada" as const };
    const estado = p.modalidad === "directo" ? ("aceptada" as const) : ("por_pagar" as const);
    await tx.update(schema.cotizacionesEnvio).set({ estado, modalidadPago: p.modalidad, aceptadaEn: new Date() }).where(eq(schema.cotizacionesEnvio.id, cot.id));
    if (estado === "aceptada") await abrirTareaPedirDelivery(tx, tenantId, p.resourceId, cot.pedidoCodigo, `El cliente pagará el envío directo a ${vivo.transportista ?? "la empresa"}`);
    await tx.insert(schema.auditoria).values({ tenantId, quien: "sistema", accion: "delivery_pago_elegido", entidad: "pedido", entidadId: cot.pedidoCodigo, detalle: { modalidad: p.modalidad, montoBs: monto } });
    return { ok: true as const, pedidoCodigo: cot.pedidoCodigo, estado, modalidad: p.modalidad, montoBs: monto, transportista: vivo.transportista };
  });
}

/** Tarea para el dueño: ya está todo listo, debe pedir el delivery a la empresa. */
export async function abrirTareaPedirDelivery(tx: TxPedido, tenantId: string, resourceId: string | null, pedidoCodigo: string, detalle: string) {
  await tx.insert(schema.tareasHumanas).values({
    tenantId,
    resourceId: resourceId ?? "sin-cliente",
    motivo: "pedir_delivery",
    pedidoCodigo,
    resumen: `Pedir el delivery del pedido ${pedidoCodigo} a la empresa. ${detalle}.`.slice(0, 1000),
  });
}

export type ResultadoPedirDelivery = { ok: true } | { ok: false; mensaje: string };

/** SOLO PANEL. La persona ya pidió el delivery a la empresa: recién ahora el pedido puede pasar a «en camino». */
export async function marcarDeliveryPedido(tenantId: string, codigo: string, usuario: string): Promise<ResultadoPedirDelivery> {
  if (!usuario.trim()) throw new Error("Pedir un delivery requiere una persona identificada");
  return db.transaction(async (tx) => {
    const [ped] = await tx
      .select({ resourceId: schema.pedidos.resourceId })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)))
      .for("update");
    const [cot] = await tx
      .select()
      .from(schema.cotizacionesEnvio)
      .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, codigo), eq(schema.cotizacionesEnvio.estado, "aceptada")))
      .for("update");
    if (!cot) return { ok: false as const, mensaje: "Ese delivery todavía no está listo para pedirse (falta cotizar, que el cliente elija o que se valide el pago del envío)." };
    const ahora = new Date();
    await tx.update(schema.cotizacionesEnvio).set({ estado: "pedida", pedidaEn: ahora }).where(eq(schema.cotizacionesEnvio.id, cot.id));
    await tx
      .update(schema.tareasHumanas)
      .set({ estado: "atendido", atendidoEn: ahora, atendidoPor: usuario })
      .where(and(eq(schema.tareasHumanas.tenantId, tenantId), eq(schema.tareasHumanas.pedidoCodigo, codigo), eq(schema.tareasHumanas.motivo, "pedir_delivery"), eq(schema.tareasHumanas.estado, "abierto")));
    await tx.insert(schema.auditoria).values({ tenantId, quien: usuario, accion: "delivery_pedido", entidad: "pedido", entidadId: codigo, detalle: { transportista: cot.transportista, modalidad: cot.modalidadPago } });
    // El cliente se entera de que su delivery ya está pedido (y cuánto pagarle al repartidor si paga directo).
    await emitirEvento(tx, tenantId, {
      tipo: "delivery_pedido",
      pedidoCodigo: codigo,
      resourceId: ped?.resourceId ?? null,
      datos: {
        transportista: cot.transportista,
        tiempoEstimado: cot.tiempoEstimado,
        modalidad: cot.modalidadPago,
        costoEnvioBs: cot.costoClienteBs === null ? null : Number(cot.costoClienteBs),
      },
    });
    return { ok: true as const };
  });
}

/** ¿Ya se pidió el delivery a la empresa? (lo exige «en camino»). */
export async function deliveryYaPedido(tenantId: string, codigo: string): Promise<boolean> {
  const [c] = await db
    .select({ id: schema.cotizacionesEnvio.id })
    .from(schema.cotizacionesEnvio)
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, codigo), eq(schema.cotizacionesEnvio.estado, "pedida")));
  return !!c;
}

// ---------- listas del panel ----------

async function conItems<T extends { pedidoCodigo: string }>(tenantId: string, filas: T[]) {
  if (filas.length === 0) return [];
  const codigos = [...new Set(filas.map((f) => f.pedidoCodigo))];
  const items = await db
    .select()
    .from(schema.pedidoItems)
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), inArray(schema.pedidoItems.pedidoCodigo, codigos)));
  return filas.map((f) => ({ ...f, items: items.filter((i) => i.pedidoCodigo === f.pedidoCodigo).map((i) => `${i.cantidad} × ${i.nombre}`) }));
}

async function listarPorEstado(tenantId: string, estado: string) {
  const filas = await db
    .select({
      id: schema.cotizacionesEnvio.id,
      pedidoCodigo: schema.cotizacionesEnvio.pedidoCodigo,
      direccion: schema.cotizacionesEnvio.direccion,
      ubicacion: schema.cotizacionesEnvio.ubicacion,
      telefono: schema.cotizacionesEnvio.telefono,
      nota: schema.cotizacionesEnvio.nota,
      transportista: schema.cotizacionesEnvio.transportista,
      costoClienteBs: schema.cotizacionesEnvio.costoClienteBs,
      modalidadPago: schema.cotizacionesEnvio.modalidadPago,
      subtotalBs: schema.pedidos.subtotalBs,
      resourceId: schema.pedidos.resourceId,
      creado: schema.cotizacionesEnvio.creado,
      nombre: schema.clientes.nombre,
    })
    .from(schema.cotizacionesEnvio)
    .innerJoin(schema.pedidos, and(eq(schema.pedidos.tenantId, schema.cotizacionesEnvio.tenantId), eq(schema.pedidos.codigo, schema.cotizacionesEnvio.pedidoCodigo)))
    .leftJoin(schema.clientes, and(eq(schema.clientes.tenantId, schema.pedidos.tenantId), eq(schema.clientes.resourceId, schema.pedidos.resourceId)))
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.estado, estado)))
    .orderBy(asc(schema.cotizacionesEnvio.id));
  return conItems(tenantId, filas);
}

/** Deliveries con los datos del cliente completos que esperan que una persona los cotice (los más antiguos primero). */
export const cotizacionesPendientes = (tenantId: string) => listarPorEstado(tenantId, "pendiente");

/** Deliveries aceptados por el cliente (y pagados, si pagó la tienda): la persona debe pedirlos a la empresa. */
export const deliveriesPorPedir = (tenantId: string) => listarPorEstado(tenantId, "aceptada");

/** La cotización más reciente de un pedido (para mostrar su etapa en el panel). */
export async function cotizacionDePedido(tenantId: string, codigo: string) {
  const [c] = await db
    .select()
    .from(schema.cotizacionesEnvio)
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), eq(schema.cotizacionesEnvio.pedidoCodigo, codigo)))
    .orderBy(desc(schema.cotizacionesEnvio.id))
    .limit(1);
  return c ?? null;
}

/** Últimos costos de envío cotizados por este negocio, para detectar errores de dedo al cotizar. */
export async function ultimosCostosEnvio(tenantId: string, limite = 20): Promise<number[]> {
  const filas = await db
    .select({ costo: schema.cotizacionesEnvio.costoClienteBs })
    .from(schema.cotizacionesEnvio)
    .where(and(eq(schema.cotizacionesEnvio.tenantId, tenantId), ne(schema.cotizacionesEnvio.estado, "cancelada")))
    .orderBy(desc(schema.cotizacionesEnvio.id))
    .limit(Math.max(1, Math.min(limite, 100)));
  return filas.map((f) => f.costo).filter((c): c is number => typeof c === "number" && Number.isFinite(c) && c > 0);
}
