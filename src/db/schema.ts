import { sql } from "drizzle-orm";
import {
  check,
  index,
  uniqueIndex,
  serial,
  foreignKey,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

/**
 * Todas las tablas llevan tenant_id (un negocio = un tenant). En Fase 3 se suma RLS encima.
 * Dinero: numeric(12,2) leído como número (Bs, 2 decimales).
 */
const dinero = (nombre: string) => numeric(nombre, { precision: 12, scale: 2, mode: "number" });

export const negocios = pgTable("negocios", {
  tenantId: text("tenant_id").primaryKey(),
  nombre: text("nombre").notNull(),
  /** Contenido de negocio.json: agente, tono, horario, métodos de pago, políticas. */
  config: jsonb("config").notNull(),
  moneda: text("moneda").notNull().default("Bs"),
  recojoDireccion: text("recojo_direccion").notNull(),
  recojoHorario: text("recojo_horario").notNull(),
});

export const productos = pgTable(
  "productos",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    id: text("id").notNull(),
    nombre: text("nombre").notNull(),
    categoria: text("categoria").notNull(),
    marca: text("marca").notNull(),
    descripcion: text("descripcion").notNull(),
    precioBs: dinero("precio_bs").notNull(),
    stock: integer("stock").notNull(),
    mayoreoDesdeUnidades: integer("precio_mayoreo_desde_unidades").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.id] }),
    check("productos_stock_no_negativo", sql`${t.stock} >= 0`),
    check("productos_precio_positivo", sql`${t.precioBs} >= 0`),
  ],
);

export const zonasEnvio = pgTable(
  "zonas_envio",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    id: text("id").notNull(),
    nombre: text("nombre").notNull(),
    costoBs: dinero("costo_bs").notNull(),
    descripcion: text("descripcion").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

/** Contador por negocio para los códigos P-0001, P-0002... (se incrementa dentro de la transacción). */
export const contadoresPedido = pgTable("contadores_pedido", {
  tenantId: text("tenant_id").primaryKey().references(() => negocios.tenantId),
  ultimo: integer("ultimo").notNull().default(0),
});

export const pedidos = pgTable(
  "pedidos",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    codigo: text("codigo").notNull(),
    numero: integer("numero").notNull(),
    /** Solo existe `pendiente_pago`: pagar/aprobar lo hace una persona desde el panel (Paso 4). */
    estado: text("estado").notNull().default("pendiente_pago"),
    tipoEntrega: text("tipo_entrega").notNull(),
    zona: text("zona"),
    subtotalBs: dinero("subtotal_bs").notNull(),
    envioBs: dinero("envio_bs").notNull(),
    totalBs: dinero("total_bs").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.codigo] }),
    unique("pedidos_tenant_numero").on(t.tenantId, t.numero),
    check("pedidos_estado_valido", sql`${t.estado} in ('pendiente_pago','por_validar','pagado','rechazado','cancelado')`),
    check("pedidos_entrega_valida", sql`${t.tipoEntrega} in ('recojo','delivery')`),
    check("pedidos_total_coherente", sql`${t.totalBs} = ${t.subtotalBs} + ${t.envioBs}`),
  ],
);

export const pedidoItems = pgTable(
  "pedido_items",
  {
    tenantId: text("tenant_id").notNull(),
    pedidoCodigo: text("pedido_codigo").notNull(),
    productoId: text("producto_id").notNull(),
    nombre: text("nombre").notNull(),
    cantidad: integer("cantidad").notNull(),
    precioUnitarioBs: dinero("precio_unitario_bs").notNull(),
    subtotalBs: dinero("subtotal_bs").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.pedidoCodigo, t.productoId] }),
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }).onDelete("cascade"),
    foreignKey({ columns: [t.tenantId, t.productoId], foreignColumns: [productos.tenantId, productos.id] }),
    check("items_cantidad_positiva", sql`${t.cantidad} > 0`),
  ],
);

/**
 * Pase a humano. Mientras haya un escalamiento `abierto` para un cliente (resource), Nova NO le responde:
 * una persona toma la conversación. Un cliente tiene como máximo un escalamiento abierto a la vez.
 */
export const escalamientos = pgTable(
  "escalamientos",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    /** Cliente: en WhatsApp será el número; en el chat de prueba, la sesión. */
    resourceId: text("resource_id").notNull(),
    threadId: text("thread_id"),
    motivo: text("motivo").notNull(),
    /** Resumen para la persona: qué quiere el cliente y qué pedido lleva. */
    resumen: text("resumen").notNull(),
    estado: text("estado").notNull().default("abierto"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    atendidoEn: timestamp("atendido_en", { withTimezone: true }),
  },
  (t) => [
    check("escalamientos_motivo_valido", sql`${t.motivo} in ('mayoreo','descuento','reclamo','pide_persona','otro')`),
    check("escalamientos_estado_valido", sql`${t.estado} in ('abierto','atendido')`),
    uniqueIndex("escalamientos_un_abierto_por_cliente").on(t.tenantId, t.resourceId).where(sql`${t.estado} = 'abierto'`),
    index("escalamientos_tenant_estado").on(t.tenantId, t.estado),
  ],
);
