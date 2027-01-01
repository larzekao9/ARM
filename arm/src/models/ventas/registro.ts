import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { hayControlDeStock, redondear } from "@nova/contrato";
import { db, schema } from "../db";
import { leerCatalogo } from "../datos";
import { descontar, reponer } from "../inventario";
import { asegurarClienteMostrador } from "../pedidos";

/**
 * Libro único de VENTAS del ARM (Fase 4 · docs/plan-modulos-arm.md, decisiones D6–D10).
 *
 * - Venta de mostrador: cobra al instante, descuenta stock vía `models/inventario`, admite descuento
 *   solo por dueño/administrador con motivo obligatorio (D7), métodos `efectivo | qr | transferencia` (D8).
 * - Venta por pedido: se crea automáticamente dentro de la transacción de `aprobarComprobante`.
 * - Anulación: restituye el stock vía `models/inventario` y marca `estado = 'anulada'` (nunca borra).
 */

export type TxVenta = Pick<typeof db, "select" | "insert" | "update" | "delete">;

export const METODOS_PAGO_VENTA = ["efectivo", "qr", "transferencia"] as const;
export type MetodoPagoVenta = (typeof METODOS_PAGO_VENTA)[number];
export type OrigenVenta = "mostrador" | "pedido";

const ROLES_CON_DESCUENTO = new Set(["dueno", "admin", "administrador"]);
const limpiarTexto = (t: string | null | undefined, max = 200) => (t ?? "").replace(/\s+/g, " ").trim().slice(0, max);

async function siguienteCodigoVenta(tx: TxVenta, tenantId: string): Promise<{ numero: number; codigo: string }> {
  const [{ ultimo }] = await tx
    .insert(schema.contadoresVenta)
    .values({ tenantId, ultimo: 1 })
    .onConflictDoUpdate({
      target: schema.contadoresVenta.tenantId,
      set: { ultimo: sql`${schema.contadoresVenta.ultimo} + 1` },
    })
    .returning({ ultimo: schema.contadoresVenta.ultimo });
  return { numero: ultimo, codigo: `V-${String(ultimo).padStart(4, "0")}` };
}

export type EntradaVentaMostrador = {
  items: Array<{ productoId: string; cantidad: number }>;
  metodoPago: MetodoPagoVenta;
  /** Opcional: si se omite, queda en el cliente genérico «mostrador» (D10). */
  resourceId?: string | null;
  /** Descuento opcional en Bs (D7): solo dueño/administrador, con motivo obligatorio. */
  descuentoBs?: number;
  motivoDescuento?: string | null;
  usuario: string;
  /** Rol de quien registra la venta (exigido cuando hay descuento). */
  rol?: string;
};

export type ResultadoVentaMostrador =
  | {
      ok: true;
      codigo: string;
      subtotalBs: number;
      descuentoBs: number;
      totalBs: number;
      metodoPago: MetodoPagoVenta;
      resourceId: string;
    }
  | {
      ok: false;
      motivo: "datos_invalidos" | "descuento_invalido" | "sin_permiso_descuento" | "stock_insuficiente";
      mensaje: string;
    };

/**
 * SOLO PANEL. Registra una venta directa en mostrador:
 * calcula precios y subtotal desde el catálogo, valida descuento (D7), descuenta stock en `models/inventario`,
 * crea la venta `V-0001` y sus ítems en una sola transacción.
 */
export async function registrarVentaMostrador(tenantId: string, entrada: EntradaVentaMostrador): Promise<ResultadoVentaMostrador> {
  const usuario = entrada.usuario.trim();
  if (!usuario) throw new Error("Registrar una venta requiere una persona identificada");

  if (!METODOS_PAGO_VENTA.includes(entrada.metodoPago)) {
    return { ok: false, motivo: "datos_invalidos", mensaje: "Método de pago no válido (use efectivo, qr o transferencia)." };
  }
  if (!entrada.items.length) {
    return { ok: false, motivo: "datos_invalidos", mensaje: "La venta debe incluir al menos un producto." };
  }

  const catalogo = await leerCatalogo(tenantId);
  const lineas: Array<{ productoId: string; nombre: string; cantidad: number; precioUnitarioBs: number; subtotalBs: number }> = [];
  for (const it of entrada.items) {
    if (!Number.isInteger(it.cantidad) || it.cantidad <= 0) {
      return { ok: false, motivo: "datos_invalidos", mensaje: `Cantidad inválida para "${it.productoId}".` };
    }
    const p = catalogo.find((x) => x.id.toLowerCase() === it.productoId.trim().toLowerCase());
    if (!p) {
      return { ok: false, motivo: "datos_invalidos", mensaje: `El producto "${it.productoId}" no existe o está descontinuado.` };
    }
    if (hayControlDeStock(p.stock) && it.cantidad > p.stock) {
      return { ok: false, motivo: "stock_insuficiente", mensaje: `De "${p.nombre}" solo hay ${p.stock} unidades en stock.` };
    }
    lineas.push({
      productoId: p.id,
      nombre: p.nombre,
      cantidad: it.cantidad,
      precioUnitarioBs: p.precio_bs,
      subtotalBs: redondear(p.precio_bs * it.cantidad),
    });
  }

  const subtotalBs = redondear(lineas.reduce((s, l) => s + l.subtotalBs, 0));
  const descuentoCrudo = entrada.descuentoBs ?? 0;
  if (!Number.isFinite(descuentoCrudo) || descuentoCrudo < 0) {
    return { ok: false, motivo: "descuento_invalido", mensaje: "El descuento debe ser un monto mayor o igual a 0." };
  }
  const descuentoBs = redondear(descuentoCrudo);
  const motivoDescuento = limpiarTexto(entrada.motivoDescuento, 200) || null;

  if (descuentoBs > 0) {
    if (entrada.rol && !ROLES_CON_DESCUENTO.has(entrada.rol)) {
      return { ok: false, motivo: "sin_permiso_descuento", mensaje: "Solo el dueño o el administrador pueden aplicar descuentos." };
    }
    if (descuentoBs > subtotalBs) {
      return { ok: false, motivo: "descuento_invalido", mensaje: "El descuento no puede superar el subtotal de la venta." };
    }
    if (!motivoDescuento) {
      return { ok: false, motivo: "descuento_invalido", mensaje: "Escriba el motivo del descuento." };
    }
  }

  const totalBs = redondear(subtotalBs - descuentoBs);

  try {
    return await db.transaction(async (tx) => {
      const { numero, codigo } = await siguienteCodigoVenta(tx, tenantId);
      await descontar(tx, tenantId, lineas, { referencia: codigo, motivo: "venta en mostrador", usuario });

      const resourceId = entrada.resourceId?.trim() ? entrada.resourceId.trim() : await asegurarClienteMostrador(tx, tenantId);

      await tx.insert(schema.ventas).values({
        tenantId,
        codigo,
        numero,
        origen: "mostrador",
        pedidoCodigo: null,
        resourceId,
        metodoPago: entrada.metodoPago,
        subtotalBs,
        descuentoBs,
        motivoDescuento,
        totalBs,
        estado: "completada",
        registradoPor: usuario,
      });

      await tx.insert(schema.ventaItems).values(
        lineas.map((l) => ({
          tenantId,
          ventaCodigo: codigo,
          productoId: l.productoId,
          nombre: l.nombre,
          cantidad: l.cantidad,
          precioUnitarioBs: l.precioUnitarioBs,
          subtotalBs: l.subtotalBs,
        })),
      );

      await tx.insert(schema.auditoria).values({
        tenantId,
        quien: usuario,
        accion: descuentoBs > 0 ? "venta_mostrador_con_descuento" : "venta_mostrador_registrada",
        entidad: "venta",
        entidadId: codigo,
        detalle: {
          metodoPago: entrada.metodoPago,
          subtotalBs,
          descuentoBs,
          motivoDescuento,
          totalBs,
          items: lineas.length,
        },
      });

      return { ok: true as const, codigo, subtotalBs, descuentoBs, totalBs, metodoPago: entrada.metodoPago, resourceId };
    });
  } catch (e: any) {
    if (e?.name === "StockInsuficiente") {
      return { ok: false, motivo: "stock_insuficiente", mensaje: `Stock insuficiente para ${e.productoId ?? "el producto"}.` };
    }
    throw e;
  }
}

/**
 * Crea automáticamente la venta en el libro `ventas` cuando se aprueba el pago de un pedido,
 * dentro de la misma transacción. Idempotente: si ese pedido ya tiene venta, la devuelve sin duplicar.
 */
export async function registrarVentaDePedido(
  tx: TxVenta,
  tenantId: string,
  p: {
    pedidoCodigo: string;
    usuario: string;
    metodoPago?: MetodoPagoVenta;
    fecha?: Date;
  },
): Promise<{ codigo: string; yaExistia: boolean }> {
  const [existente] = await tx
    .select({ codigo: schema.ventas.codigo })
    .from(schema.ventas)
    .where(and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.pedidoCodigo, p.pedidoCodigo)));
  if (existente) return { codigo: existente.codigo, yaExistia: true };

  const [ped] = await tx
    .select()
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, p.pedidoCodigo)));
  if (!ped) throw new Error(`No existe el pedido ${p.pedidoCodigo} para registrar la venta`);

  const items = await tx
    .select()
    .from(schema.pedidoItems)
    .where(and(eq(schema.pedidoItems.tenantId, tenantId), eq(schema.pedidoItems.pedidoCodigo, p.pedidoCodigo)));

  const { numero, codigo } = await siguienteCodigoVenta(tx, tenantId);
  const resourceId = ped.resourceId?.trim() ? ped.resourceId : await asegurarClienteMostrador(tx, tenantId);
  const metodoPago: MetodoPagoVenta = p.metodoPago && METODOS_PAGO_VENTA.includes(p.metodoPago) ? p.metodoPago : "transferencia";
  const fecha = p.fecha ?? ped.pagadoEn ?? new Date();

  const nombresOferta = [
    ...new Set(items.map((i) => i.ofertaNombre).filter((n): n is string => Boolean(n && n.trim()))),
  ];
  const motivoDescuento =
    nombresOferta.length > 0 ? `Ofertas: ${nombresOferta.join(", ")}`.slice(0, 300) : null;

  await tx.insert(schema.ventas).values({
    tenantId,
    codigo,
    numero,
    origen: "pedido",
    pedidoCodigo: ped.codigo,
    resourceId,
    metodoPago,
    subtotalBs: ped.totalBs,
    descuentoBs: 0,
    motivoDescuento,
    totalBs: ped.totalBs,
    estado: "completada",
    registradoPor: p.usuario.trim() || "sistema",
    fecha,
  });

  if (items.length) {
    await tx.insert(schema.ventaItems).values(
      items.map((i) => ({
        tenantId,
        ventaCodigo: codigo,
        productoId: i.productoId,
        nombre: i.nombre,
        cantidad: i.cantidad,
        precioUnitarioBs: i.precioUnitarioBs,
        subtotalBs: i.subtotalBs,
      })),
    );
  }

  return { codigo, yaExistia: false };
}

export type ResultadoAnulacionVenta =
  | { ok: true; codigo: string; stockRepuesto: boolean }
  | { ok: false; motivo: "no_existe" | "ya_anulada" | "falta_motivo" | "venta_de_pedido"; mensaje: string };

/**
 * SOLO PANEL. Anula una venta sin borrarla: la marca `estado = 'anulada'`, restituye el stock
 * mediante `models/inventario.reponer` y registra la auditoría en la misma transacción.
 */
export async function anularVenta(
  tenantId: string,
  codigoCrudo: string,
  p: { motivo: string; usuario: string },
): Promise<ResultadoAnulacionVenta> {
  const usuario = p.usuario.trim();
  if (!usuario) throw new Error("Anular una venta requiere una persona identificada");
  const motivo = limpiarTexto(p.motivo, 300);
  if (!motivo) return { ok: false, motivo: "falta_motivo", mensaje: "Escriba el motivo de la anulación." };
  const codigo = codigoCrudo.trim().toUpperCase();

  return db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(schema.ventas)
      .where(and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.codigo, codigo)))
      .for("update");
    if (!v) return { ok: false as const, motivo: "no_existe" as const, mensaje: "No existe esa venta." };
    if (v.origen === "pedido") {
      return {
        ok: false as const,
        motivo: "venta_de_pedido" as const,
        mensaje: `Esta venta viene del pedido ${v.pedidoCodigo ?? ""}. Cancélelo o registre una devolución desde el pedido.`,
      };
    }
    if (v.estado === "anulada") return { ok: false as const, motivo: "ya_anulada" as const, mensaje: "Esa venta ya estaba anulada." };

    const ahora = new Date();
    await tx
      .update(schema.ventas)
      .set({ estado: "anulada", motivoAnulacion: motivo, anuladaPor: usuario, anuladaEn: ahora })
      .where(and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.codigo, codigo)));

    const items = await tx
      .select({ productoId: schema.ventaItems.productoId, cantidad: schema.ventaItems.cantidad })
      .from(schema.ventaItems)
      .where(and(eq(schema.ventaItems.tenantId, tenantId), eq(schema.ventaItems.ventaCodigo, codigo)));

    const { stockRepuesto } = await reponer(tx, tenantId, items, {
      referencia: codigo,
      motivo: `venta anulada: ${motivo}`,
      usuario,
    });

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: usuario,
      accion: "venta_anulada",
      entidad: "venta",
      entidadId: codigo,
      detalle: { origen: v.origen, pedidoCodigo: v.pedidoCodigo, totalBs: v.totalBs, motivo, stockRepuesto },
    });

    return { ok: true as const, codigo, stockRepuesto };
  });
}

const VENTANA_DESHACER_VENTA_MS = 10 * 60 * 1000;

/**
 * Deshace una venta de mostrador recién registrada (< 10 min) por la misma persona.
 * Reutiliza `anularVenta` con el motivo «Deshecha al momento» (la venta queda anulada, no borrada).
 */
export async function deshacerVentaReciente(
  tenantId: string,
  codigoCrudo: string,
  usuario: string,
): Promise<ResultadoAnulacionVenta | { ok: false; motivo: "no_permitido"; mensaje: string }> {
  const persona = usuario.trim();
  if (!persona) throw new Error("Deshacer una venta requiere una persona identificada");
  const codigo = codigoCrudo.trim().toUpperCase();

  const [v] = await db
    .select({
      origen: schema.ventas.origen,
      registradoPor: schema.ventas.registradoPor,
      estado: schema.ventas.estado,
      fecha: schema.ventas.fecha,
    })
    .from(schema.ventas)
    .where(and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.codigo, codigo)));

  if (!v) return { ok: false, motivo: "no_existe", mensaje: "No existe esa venta." };
  if (v.estado !== "completada") return { ok: false, motivo: "ya_anulada", mensaje: "Esa venta ya fue anulada." };
  if (v.origen !== "mostrador") return { ok: false, motivo: "no_permitido", mensaje: "Solo se pueden deshacer ventas de mostrador." };
  if (v.registradoPor !== persona) return { ok: false, motivo: "no_permitido", mensaje: "Solo quien registró la venta puede deshacerla." };
  if (Date.now() - v.fecha.getTime() > VENTANA_DESHACER_VENTA_MS) {
    return { ok: false, motivo: "no_permitido", mensaje: "Pasó el tiempo para deshacer esta venta. Use Anular venta." };
  }

  return anularVenta(tenantId, codigo, { motivo: "Deshecha al momento", usuario: persona });
}

export type FilaVenta = {
  codigo: string;
  origen: string;
  pedidoCodigo: string | null;
  resourceId: string | null;
  cliente: string;
  metodoPago: string;
  subtotalBs: number;
  descuentoBs: number;
  motivoDescuento: string | null;
  totalBs: number;
  estado: string;
  registradoPor: string;
  fecha: Date;
  unidades: number;
};

export async function listarVentas(
  tenantId: string,
  opciones: { origen?: OrigenVenta; metodoPago?: MetodoPagoVenta; estado?: "completada" | "anulada"; q?: string; limite?: number } = {},
): Promise<FilaVenta[]> {
  const filtros = [eq(schema.ventas.tenantId, tenantId)];
  if (opciones.origen) filtros.push(eq(schema.ventas.origen, opciones.origen));
  if (opciones.metodoPago) filtros.push(eq(schema.ventas.metodoPago, opciones.metodoPago));
  if (opciones.estado) filtros.push(eq(schema.ventas.estado, opciones.estado));
  const q = (opciones.q ?? "").trim().slice(0, 60);
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    filtros.push(
      sql`(${schema.ventas.codigo} ilike ${like} or coalesce(${schema.ventas.pedidoCodigo}, '') ilike ${like} or coalesce(${schema.clientes.nombre}, '') ilike ${like})`,
    );
  }

  const filas = await db
    .select({
      codigo: schema.ventas.codigo,
      origen: schema.ventas.origen,
      pedidoCodigo: schema.ventas.pedidoCodigo,
      resourceId: schema.ventas.resourceId,
      nombre: schema.clientes.nombre,
      metodoPago: schema.ventas.metodoPago,
      subtotalBs: schema.ventas.subtotalBs,
      descuentoBs: schema.ventas.descuentoBs,
      motivoDescuento: schema.ventas.motivoDescuento,
      totalBs: schema.ventas.totalBs,
      estado: schema.ventas.estado,
      registradoPor: schema.ventas.registradoPor,
      fecha: schema.ventas.fecha,
      unidades: sql<number>`coalesce((select sum(i.cantidad) from venta_items i where i.tenant_id = ${schema.ventas.tenantId} and i.venta_codigo = ${schema.ventas.codigo}),0)::int`,
    })
    .from(schema.ventas)
    .leftJoin(schema.clientes, and(eq(schema.clientes.tenantId, schema.ventas.tenantId), eq(schema.clientes.resourceId, schema.ventas.resourceId)))
    .where(and(...filtros))
    .orderBy(desc(schema.ventas.numero))
    .limit(Math.min(opciones.limite ?? 50, 200));

  return filas.map((f) => ({
    codigo: f.codigo,
    origen: f.origen,
    pedidoCodigo: f.pedidoCodigo,
    resourceId: f.resourceId,
    cliente: f.nombre ?? (f.resourceId === "mostrador" ? "Mostrador" : "sin nombre"),
    metodoPago: f.metodoPago,
    subtotalBs: f.subtotalBs,
    descuentoBs: f.descuentoBs,
    motivoDescuento: f.motivoDescuento,
    totalBs: f.totalBs,
    estado: f.estado,
    registradoPor: f.registradoPor,
    fecha: f.fecha,
    unidades: f.unidades,
  }));
}

export async function detalleDeVenta(tenantId: string, codigoCrudo: string) {
  const codigo = codigoCrudo.trim().toUpperCase();
  const [venta] = await db
    .select()
    .from(schema.ventas)
    .where(and(eq(schema.ventas.tenantId, tenantId), eq(schema.ventas.codigo, codigo)));
  if (!venta) return null;
  const [items, cliente] = await Promise.all([
    db.select().from(schema.ventaItems).where(and(eq(schema.ventaItems.tenantId, tenantId), eq(schema.ventaItems.ventaCodigo, codigo))),
    venta.resourceId
      ? db.select().from(schema.clientes).where(and(eq(schema.clientes.tenantId, tenantId), eq(schema.clientes.resourceId, venta.resourceId)))
      : Promise.resolve([]),
  ]);
  return { venta, items, cliente: cliente[0] ?? null };
}
