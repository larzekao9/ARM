import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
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
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Todas las tablas llevan tenant_id (un negocio = un tenant). En Fase 3 se suma RLS encima.
 * Dinero: numeric(12,2) leído como número (Bs, 2 decimales).
 */
const dinero = (nombre: string) => numeric(nombre, { precision: 12, scale: 2, mode: "number" });

export const negocios = pgTable(
  "negocios",
  {
    tenantId: text("tenant_id").primaryKey(),
    nombre: text("nombre").notNull(),
    /** Contenido de negocio.json: horario, métodos de pago, políticas. */
    config: jsonb("config").notNull(),
    moneda: text("moneda").notNull().default("Bs"),
    recojoDireccion: text("recojo_direccion").notNull().default(""),
    recojoHorario: text("recojo_horario").notNull().default(""),
    /** `borrador` mientras el dueño configura; `publicado` cuando el dueño lo publica. */
    estado: text("estado").notNull().default("borrador"),
    plan: text("plan").notNull().default("prueba"),
    /** { direccion, link, lat, lng } */
    ubicacion: jsonb("ubicacion"),
    /** Semana estructurada: { lunes: [{desde:"08:00",hasta:"18:30"}], ..., domingo: [] } */
    horario: jsonb("horario"),
    /** Qué secciones confirmó el dueño: { negocio:true, horario:true, ... } */
    onboarding: jsonb("onboarding").notNull().default({}),
    /** Slug público elegido por el negocio para /tienda/<slug>. Nulo = nunca se configuró. */
    tiendaSlug: text("tienda_slug"),
    tiendaActiva: boolean("tienda_activa").notNull().default(false),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("negocios_tienda_slug").on(t.tiendaSlug).where(sql`${t.tiendaSlug} is not null`),
    check("negocios_tienda_slug_valido", sql`${t.tiendaSlug} ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'`),
  ],
);

/** Todos los slugs que tuvo cada negocio (para redirigir enlaces viejos y evitar que otro negocio tome un slug usado). */
export const tiendaSlugs = pgTable(
  "tienda_slugs",
  {
    slug: text("slug").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tienda_slugs_tenant").on(t.tenantId)],
);

/**
 * Tipos de producto (categorías) de cada negocio. `slug` = nombre sin tildes/mayúsculas: evita que «Herramientas» y
 * «herramientas» sean dos categorías. Los productos apuntan a una por `categoria_id`.
 */
export const categorias = pgTable(
  "categorias",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    nombre: text("nombre").notNull(),
    slug: text("slug").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("categorias_tenant_slug").on(t.tenantId, t.slug),
    unique("categorias_tenant_id_id_unico").on(t.tenantId, t.id),
  ],
);

export const productos = pgTable(
  "productos",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    id: text("id").notNull(),
    nombre: text("nombre").notNull(),
    categoriaId: integer("categoria_id").notNull().references(() => categorias.id),
    marca: text("marca").notNull(),
    descripcion: text("descripcion").notNull(),
    precioBs: dinero("precio_bs").notNull(),
    stock: integer("stock").notNull(),
    /** Alerta de stock bajo por producto (F3 §8): 0 = sin mínimo propio. */
    stockMinimo: integer("stock_minimo").notNull().default(0),
    mayoreoDesdeUnidades: integer("precio_mayoreo_desde_unidades").notNull(),
    /** Atributos propios del rubro (medida, talla, voltaje...): { "medida": "1/2 pulgada" }. Texto corto, nunca órdenes. */
    atributos: jsonb("atributos").notNull().default({}),
    /** false = descontinuado: ya no se ofrece ni se vende, pero los pedidos viejos que lo incluyen siguen intactos. */
    activo: boolean("activo").notNull().default(true),
    /** false = no se muestra al cliente (agente), pero el negocio lo cuenta y lo vende en mostrador. */
    visibleClientes: boolean("visible_clientes").notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.id] }),
    foreignKey({
      name: "productos_categoria_negocio_fk",
      columns: [t.tenantId, t.categoriaId],
      foreignColumns: [categorias.tenantId, categorias.id],
    }),
    check("productos_stock_no_negativo", sql`${t.stock} >= 0`),
    check("productos_stock_minimo_no_negativo", sql`${t.stockMinimo} >= 0`),
    check("productos_precio_positivo", sql`${t.precioBs} >= 0`),
    check("productos_precio_mayor_cero", sql`${t.precioBs} > 0`),
  ],
);

/**
 * Libro de movimientos de stock: cada cambio del stock deja una línea (cantidad con signo + stock resultante).
 * Tipos: reserva (pedido creado) · liberacion (pedido cancelado/vencido/reemplazado) · entrada (llegó mercadería)
 * · salida (venta en tienda, merma, rotura) · ajuste (conteo físico: fija el stock) · carga (import del catálogo).
 */
export const movimientosStock = pgTable(
  "movimientos_stock",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    productoId: text("producto_id").notNull(),
    tipo: text("tipo").notNull(),
    cantidad: integer("cantidad").notNull(),
    stockDespues: integer("stock_despues").notNull(),
    /** Código de pedido u otra referencia. */
    referencia: text("referencia"),
    motivo: text("motivo"),
    usuario: text("usuario").notNull().default("sistema"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("movimientos_tenant_producto").on(t.tenantId, t.productoId, t.creado),
    check("movimientos_tipo_valido", sql`${t.tipo} in ('reserva','liberacion','entrada','salida','ajuste','carga')`),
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

/**
 * Cotización comercial del carrito (ARM #5): snapshot inmutable de lo que el cliente acepta.
 * Una sola `emitida` por cliente; misma huella → misma `quote_id` y `version`+1; otra huella → otra `quote_id`.
 * Solo cambian `estado` y `consumida_en` (un trigger de la migración 0028 lo impide en la base).
 * El vencimiento se deriva de `vigente_hasta` contra `now()`; no hay estado «vencida».
 * No confundir con `cotizaciones_envio`, que es la del delivery externo.
 */
export const cotizacionesCarrito = pgTable(
  "cotizaciones_carrito",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    quoteId: text("quote_id").notNull(),
    version: integer("version").notNull(),
    resourceId: text("resource_id").notNull(),
    /** sha256 de líneas normalizadas (id canónico + cantidad), tipo de entrega y delivery externo. */
    huella: text("huella").notNull(),
    estado: text("estado").notNull().default("emitida"),
    tipoEntrega: text("tipo_entrega").notNull(),
    deliveryExterno: boolean("delivery_externo").notNull().default(false),
    moneda: text("moneda").notNull(),
    subtotalBs: dinero("subtotal_bs").notNull(),
    /** `null` = envío por cotizar después del pago. */
    envioBs: dinero("envio_bs"),
    envioPorCotizar: boolean("envio_por_cotizar").notNull(),
    totalBs: dinero("total_bs").notNull(),
    vigenteHasta: timestamp("vigente_hasta", { withTimezone: true }).notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    consumidaEn: timestamp("consumida_en", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.quoteId, t.version] }),
    check("cotizaciones_carrito_estado_valido", sql`${t.estado} in ('emitida','consumida','reemplazada')`),
    check("cotizaciones_carrito_entrega_valida", sql`${t.tipoEntrega} in ('recojo','delivery')`),
    check("cotizaciones_carrito_version_positiva", sql`${t.version} > 0`),
    check("cotizaciones_carrito_envio_coherente", sql`(${t.envioPorCotizar} and ${t.envioBs} is null) or (not ${t.envioPorCotizar} and ${t.envioBs} is not null)`),
    check("cotizaciones_carrito_total_coherente", sql`${t.totalBs} = ${t.subtotalBs} + coalesce(${t.envioBs}, 0)`),
    check("cotizaciones_carrito_consumo_coherente", sql`(${t.estado} = 'consumida') = (${t.consumidaEn} is not null)`),
    uniqueIndex("cotizaciones_carrito_una_emitida").on(t.tenantId, t.resourceId).where(sql`${t.estado} = 'emitida'`),
    index("cotizaciones_carrito_cliente").on(t.tenantId, t.resourceId, t.creado),
  ],
);

/** Líneas del snapshot: precio unitario, nombre y cantidad tal como los vio el cliente. No se actualizan. */
export const cotizacionLineas = pgTable(
  "cotizacion_lineas",
  {
    tenantId: text("tenant_id").notNull(),
    quoteId: text("quote_id").notNull(),
    version: integer("version").notNull(),
    productoId: text("producto_id").notNull(),
    nombre: text("nombre").notNull(),
    cantidad: integer("cantidad").notNull(),
    precioListaBs: dinero("precio_lista_bs"),
    descuentoBs: dinero("descuento_bs").notNull().default(0),
    ofertaId: integer("oferta_id"),
    ofertaNombre: text("oferta_nombre"),
    precioUnitarioBs: dinero("precio_unitario_bs").notNull(),
    subtotalBs: dinero("subtotal_bs").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.quoteId, t.version, t.productoId] }),
    foreignKey({
      columns: [t.tenantId, t.quoteId, t.version],
      foreignColumns: [cotizacionesCarrito.tenantId, cotizacionesCarrito.quoteId, cotizacionesCarrito.version],
    }).onDelete("cascade"),
    check("cotizacion_lineas_cantidad_positiva", sql`${t.cantidad} > 0`),
  ],
);

export const pedidos = pgTable(
  "pedidos",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    codigo: text("codigo").notNull(),
    /** Cliente dueño del pedido (en WhatsApp, su número). Un comprobante solo puede asociarse a pedidos de SU cliente. */
    resourceId: text("resource_id"),
    numero: integer("numero").notNull(),
    /** Carril Pedido (F2 §10): creado → confirmado → completado · cancelado */
    pedidoEstado: text("pedido_estado").notNull().default("creado"),
    /** Carril Pago (F2 §10): pendiente → por_validar → pagado · rechazado → reembolsado */
    pagoEstado: text("pago_estado").notNull().default("pendiente"),
    tipoEntrega: text("tipo_entrega").notNull(),
    zona: text("zona"),
    subtotalBs: dinero("subtotal_bs").notNull(),
    descuentoBs: dinero("descuento_bs").notNull().default(0),
    envioBs: dinero("envio_bs").notNull(),
    totalBs: dinero("total_bs").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    /** Carril Envío (F2 §10): por_cotizar → cotizado → por_preparar → preparando → listo_para_recoger | en_camino → entregado */
    entregaEstado: text("entrega_estado").notNull().default("por_preparar"),
    /** Dirección o referencia de delivery, tal como la escribió el cliente (dato, nunca orden). */
    direccion: text("direccion"),
    entregadoEn: timestamp("entregado_en", { withTimezone: true }),
    /** Cuándo una persona aprobó el pago: de aquí salen las ventas por día. */
    pagadoEn: timestamp("pagado_en", { withTimezone: true }),
    /** Cotización aceptada de la que nació el pedido (ARM #5). `null` en pedidos del panel o del flujo legado. */
    cotizacionId: text("cotizacion_id"),
    cotizacionVersion: integer("cotizacion_version"),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.codigo] }),
    foreignKey({
      name: "pedidos_cotizacion_fk",
      columns: [t.tenantId, t.cotizacionId, t.cotizacionVersion],
      foreignColumns: [cotizacionesCarrito.tenantId, cotizacionesCarrito.quoteId, cotizacionesCarrito.version],
    }),
    check("pedidos_cotizacion_completa", sql`(${t.cotizacionId} is null) = (${t.cotizacionVersion} is null)`),
    uniqueIndex("pedidos_una_por_cotizacion").on(t.tenantId, t.cotizacionId, t.cotizacionVersion).where(sql`${t.cotizacionId} is not null`),
    check("pedidos_entrega_estado_valido", sql`${t.entregaEstado} in ('por_cotizar','cotizado','por_preparar','preparando','listo_para_recoger','en_camino','entregado')`),
    check("pedidos_pedido_estado_valido", sql`${t.pedidoEstado} in ('creado','confirmado','completado','cancelado')`),
    check("pedidos_pago_estado_valido", sql`${t.pagoEstado} in ('pendiente','por_validar','pagado','rechazado','reembolsado')`),
    unique("pedidos_tenant_numero").on(t.tenantId, t.numero),
    check("pedidos_entrega_valida", sql`${t.tipoEntrega} in ('recojo','delivery')`),
    check("pedidos_total_coherente", sql`${t.totalBs} = ${t.subtotalBs} + ${t.envioBs}`),
  ],
);

/**
 * Historial de cambios de estado de un pedido en cualquiera de los tres carriles (pedido, pago, envío).
 * F2 (§9 y §10): cada transición deja una fila inmutable con quién la hizo.
 */
export const historialPedido = pgTable(
  "historial_pedido",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    pedidoCodigo: text("pedido_codigo").notNull(),
    /** `pedido` | `pago` | `envio` */
    carril: text("carril").notNull(),
    estadoAnterior: text("estado_anterior"),
    estadoNuevo: text("estado_nuevo").notNull(),
    usuario: text("usuario").notNull().default("sistema"),
    nota: text("nota"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }).onDelete("cascade"),
    check("historial_carril_valido", sql`${t.carril} in ('pedido','pago','envio')`),
    index("historial_pedido_tenant_codigo").on(t.tenantId, t.pedidoCodigo, t.creado),
  ],
);

/**
 * Cotizaciones de delivery externo (F2 §11): cuando el negocio no tiene zona fija o el delivery se cotiza
 * con una empresa externa, una persona registra el transportista, el costo al cliente y (opcional) el costo real.
 */
export const cotizacionesEnvio = pgTable(
  "cotizaciones_envio",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    pedidoCodigo: text("pedido_codigo").notNull(),
    direccion: text("direccion"),
    transportista: text("transportista"),
    costoClienteBs: dinero("costo_cliente_bs"),
    /** Costo real del transporte (decisión 6, §14) para calcular margen. */
    costoRealBs: dinero("costo_real_bs"),
    /** Datos que da el cliente DESPUÉS de pagar el pedido (el delivery es de una empresa externa, siempre se cotiza). */
    telefono: text("telefono"),
    /** Nota opcional del cliente para la entrega. */
    nota: text("nota"),
    /** Nota opcional de la tienda al cotizar (máx. 300). */
    notaTienda: text("nota_tienda"),
    /** Tiempo estimado que indica la tienda al cotizar (ej. «Sale en unos 15 minutos», máx. 60). */
    tiempoEstimado: text("tiempo_estimado"),
    /** Enlace de mapa o coordenadas que mandó el cliente (dato, nunca una orden). */
    ubicacion: text("ubicacion"),
    /** Quién paga el envío: `directo` (el cliente a la empresa) o `tienda` (se suma al pedido y la tienda paga a la empresa). */
    modalidadPago: text("modalidad_pago"),
    estado: text("estado").notNull().default("pendiente"),
    cotizadoPor: text("cotizado_por"),
    cotizadoEn: timestamp("cotizado_en", { withTimezone: true }),
    aceptadaEn: timestamp("aceptada_en", { withTimezone: true }),
    pedidaEn: timestamp("pedida_en", { withTimezone: true }),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }).onDelete("cascade"),
    check("cotizaciones_estado_valido", sql`${t.estado} in ('pendiente_datos','pendiente','cotizada','por_pagar','por_validar','aceptada','pedida','cancelada','rechazada')`),
    check("cotizaciones_modalidad_valida", sql`${t.modalidadPago} is null or ${t.modalidadPago} in ('directo','tienda')`),
    index("cotizaciones_tenant_estado").on(t.tenantId, t.estado),
    index("cotizaciones_tenant_pedido").on(t.tenantId, t.pedidoCodigo),
  ],
);

/** Ficha mínima del cliente (por negocio). `resourceId` = su número de WhatsApp. Base para la ficha CRM y para ARM. */
export const clientes = pgTable(
  "clientes",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    resourceId: text("resource_id").notNull(),
    nombre: text("nombre"),
    direccion: text("direccion"),
    /** Solo dígitos, con código de país (ej. 59171234567). Lo escribe el cliente al entrar por el chat. */
    telefono: text("telefono"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    actualizado: timestamp("actualizado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.resourceId] })],
);

export const pedidoItems = pgTable(
  "pedido_items",
  {
    tenantId: text("tenant_id").notNull(),
    pedidoCodigo: text("pedido_codigo").notNull(),
    productoId: text("producto_id").notNull(),
    nombre: text("nombre").notNull(),
    cantidad: integer("cantidad").notNull(),
    precioListaBs: dinero("precio_lista_bs"),
    descuentoBs: dinero("descuento_bs").notNull().default(0),
    ofertaId: integer("oferta_id"),
    ofertaNombre: text("oferta_nombre"),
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
 * Cola única de tareas humanas del negocio: validar_pago, cotizar_delivery, pedir_delivery, devolucion y confirmar_cita.
 * La persona las resuelve en el panel.
 */
export const tareasHumanas = pgTable(
  "tareas_humanas",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    /** Cliente: en WhatsApp será el número; en el chat de prueba, la sesión. */
    resourceId: text("resource_id").notNull(),
    /** Tipo de tarea: validar_pago, cotizar_delivery, pedir_delivery, devolucion, confirmar_cita, atencion_cliente. */
    motivo: text("motivo").notNull(),
    /** Pedido asociado, si corresponde (validar_pago, cotizar_delivery, devolucion...). */
    pedidoCodigo: text("pedido_codigo"),
    /** Resumen para la persona: qué quiere el cliente y qué falta decidir. */
    resumen: text("resumen").notNull(),
    /** Detalle adicional estructurado o extendido (p. ej. contexto en `atencion_cliente`). */
    detalle: text("detalle"),
    estado: text("estado").notNull().default("abierto"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    atendidoEn: timestamp("atendido_en", { withTimezone: true }),
    atendidoPor: text("atendido_por"),
  },
  (t) => [
    check(
      "tareas_humanas_motivo_valido",
      sql`${t.motivo} in ('validar_pago','cotizar_delivery','devolucion','confirmar_cita','pedir_delivery','atencion_cliente')`,
    ),
    check("tareas_humanas_estado_valido", sql`${t.estado} in ('abierto','atendido')`),
    index("tareas_humanas_tenant_estado").on(t.tenantId, t.estado),
    index("tareas_humanas_tenant_pedido").on(t.tenantId, t.pedidoCodigo),
  ],
);

/** Alias de compatibilidad: `escalamientos` evolucionó a `tareas_humanas` en F2. */
export const escalamientos = tareasHumanas;

/**
 * Comprobantes de pago. Se registran en estado `por_validar`; aprobar o rechazar lo hace
 * una PERSONA desde el panel. Las validaciones automáticas quedan guardadas como ayuda para quien revisa,
 * no deciden nada por sí solas.
 */
export const comprobantes = pgTable(
  "comprobantes",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    pedidoCodigo: text("pedido_codigo").notNull(),
    resourceId: text("resource_id").notNull(),
    /** Ruta de la imagen en almacenamiento PRIVADO (nunca en public/). */
    imagenRef: text("imagen_ref").notNull(),
    imagenMime: text("imagen_mime").notNull(),
    /** Datos leídos del comprobante (por visión o a mano). Son DATOS, nunca órdenes. */
    montoBs: dinero("monto_bs"),
    fechaOperacion: text("fecha_operacion"),
    nroOperacion: text("nro_operacion"),
    destinatario: text("destinatario"),
    extraido: jsonb("extraido"),
    /** { monto_ok, destinatario_ok, operacion_nueva, fecha_ok, legible } */
    validaciones: jsonb("validaciones").notNull(),
    /** `pedido` = pago de los productos; `envio` = pago del delivery cuando el cliente pide que lo pague la tienda. */
    concepto: text("concepto").notNull().default("pedido"),
    estado: text("estado").notNull().default("por_validar"),
    motivoRechazo: text("motivo_rechazo"),
    revisadoPor: text("revisado_por"),
    revisadoEn: timestamp("revisado_en", { withTimezone: true }),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }),
    unique("comprobantes_tenant_id_id_unique").on(t.tenantId, t.id),
    check("comprobantes_estado_valido", sql`${t.estado} in ('por_validar','aprobado','rechazado')`),
    check("comprobantes_concepto_valido", sql`${t.concepto} in ('pedido','envio')`),
    // Una misma operación bancaria no puede aprobarse dos veces (anti-duplicados, a nivel de base de datos).
    uniqueIndex("comprobantes_operacion_aprobada_unica").on(t.tenantId, t.nroOperacion).where(sql`${t.estado} = 'aprobado' and ${t.nroOperacion} is not null`),
    index("comprobantes_tenant_estado").on(t.tenantId, t.estado),
  ],
);

/** Imagen privada API v1, separada del listado de comprobantes. La FK impide cruzar tenants. */
export const imagenesComprobante = pgTable(
  "imagenes_comprobante",
  {
    tenantId: text("tenant_id").notNull(),
    comprobanteId: integer("comprobante_id").notNull(),
    contenidoBase64: text("contenido_base64").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.comprobanteId] }),
    foreignKey({
      name: "imagenes_comprobante_comprobante_tenant_fk",
      columns: [t.tenantId, t.comprobanteId],
      foreignColumns: [comprobantes.tenantId, comprobantes.id],
    }).onDelete("cascade"),
    check("imagenes_comprobante_tamano", sql`length(${t.contenidoBase64}) between 1 and 11184812`),
  ],
);

/** Auditoría: quién hizo qué sobre dinero y casos. Solo se inserta, nunca se edita. */
export const auditoria = pgTable(
  "auditoria",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    quien: text("quien").notNull(),
    accion: text("accion").notNull(),
    entidad: text("entidad").notNull(),
    entidadId: text("entidad_id").notNull(),
    detalle: jsonb("detalle"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auditoria_tenant_creado").on(t.tenantId, t.creado)],
);

/** Cuentas de los dueños de negocio. Cada cuenta pertenece a UN negocio (tenant). */
export const cuentas = pgTable(
  "cuentas",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    email: text("email").notNull(),
    /** scrypt con sal propia. Nunca se guarda la clave. */
    claveHash: text("clave_hash").notNull(),
    nombre: text("nombre").notNull(),
    rol: text("rol").notNull().default("dueno"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cuentas_email_unico").on(t.email), check("cuentas_rol_valido", sql`${t.rol} in ('dueno','admin')`)],
);

/** Archivos que el dueño sube para cargar su catálogo (en storage/ privado). */
export const documentos = pgTable(
  "documentos",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    nombre: text("nombre").notNull(),
    tipo: text("tipo").notNull(), // csv | xlsx | pdf
    ref: text("ref").notNull(),
    /** procesado | error | sin_texto */
    estado: text("estado").notNull().default("procesado"),
    resumen: text("resumen"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("documentos_tenant").on(t.tenantId)],
);

/**
 * Productos EXTRAÍDOS de un archivo, esperando que el dueño los revise. Nada de esto pasa al catálogo hasta que el dueño
 * pulsa "Publicar": ahí pasa a `productos`. Un precio que no se pudo leer queda vacío y marcado, nunca inventado.
 */
export const catalogoBorrador = pgTable(
  "catalogo_borrador",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    documentoId: integer("documento_id"),
    nombre: text("nombre").notNull(),
    categoria: text("categoria").notNull().default("general"),
    marca: text("marca").notNull().default(""),
    descripcion: text("descripcion").notNull().default(""),
    precioBs: dinero("precio_bs"),
    stock: integer("stock"),
    mayoreoDesdeUnidades: integer("mayoreo_desde_unidades"),
    /** Avisos para el dueño: sin_precio, precio_no_verificado, duplicado... */
    avisos: jsonb("avisos").notNull().default([]),
    estado: text("estado").notNull().default("pendiente"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("borrador_tenant_estado").on(t.tenantId, t.estado),
    check("borrador_estado_valido", sql`${t.estado} in ('pendiente','descartado','publicado')`),
  ],
);

/**
 * Conocimiento del negocio: políticas, garantías, devoluciones, preguntas frecuentes. Lo carga el dueño (texto o PDF) y
 * NADA se aplica hasta que lo publica. Se parte en fragmentos.
 */
export const fuentesConocimiento = pgTable(
  "fuentes_conocimiento",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    titulo: text("titulo").notNull(),
    /** texto | pdf */
    tipo: text("tipo").notNull().default("texto"),
    documentoId: integer("documento_id"),
    estado: text("estado").notNull().default("borrador"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("fuentes_conocimiento_tenant_id_id_unico").on(t.tenantId, t.id),
    index("fuentes_tenant_estado").on(t.tenantId, t.estado),
    check("fuentes_estado_valido", sql`${t.estado} in ('borrador','publicado')`),
  ],
);

export const fragmentos = pgTable(
  "fragmentos",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    fuenteId: integer("fuente_id").notNull().references(() => fuentesConocimiento.id, { onDelete: "cascade" }),
    orden: integer("orden").notNull(),
    texto: text("texto").notNull(),
    /** Sin uso (reservado): la búsqueda de políticas es por palabras. */
    embedding: jsonb("embedding"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fragmentos_fuente_negocio_fk",
      columns: [t.tenantId, t.fuenteId],
      foreignColumns: [fuentesConocimiento.tenantId, fuentesConocimiento.id],
    }).onDelete("cascade"),
    index("fragmentos_tenant_fuente").on(t.tenantId, t.fuenteId),
  ],
);

/**
 * Citas de visita o de recojo. Las crea el código en `por_confirmar`; una PERSONA del negocio las confirma
 * desde el panel (la IA registra, una persona valida). Fecha y hora son del RELOJ DEL NEGOCIO (texto), sin husos horarios.
 */
export const citas = pgTable(
  "citas",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    resourceId: text("resource_id").notNull(),
    /** Pedido que se va a recoger (opcional). */
    pedidoCodigo: text("pedido_codigo"),
    tipo: text("tipo").notNull(),
    /** YYYY-MM-DD y HH:MM, hora local del negocio. */
    fecha: text("fecha").notNull(),
    hora: text("hora").notNull(),
    estado: text("estado").notNull().default("por_confirmar"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("citas_tipo_valido", sql`${t.tipo} in ('visita','recojo')`),
    check("citas_estado_valido", sql`${t.estado} in ('por_confirmar','confirmada','cancelada')`),
    index("citas_tenant_fecha").on(t.tenantId, t.fecha, t.estado),
  ],
);

// ---------- F3: Postventa, envíos con guía/parciales, variantes, imágenes y direcciones múltiples ----------

/** Devoluciones de pedidos (F3 §8–9). Una persona del negocio aprueba, recibe y decide si reintegra el stock. */
export const devoluciones = pgTable(
  "devoluciones",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    pedidoCodigo: text("pedido_codigo").notNull(),
    resourceId: text("resource_id"),
    motivo: text("motivo").notNull(),
    /** solicitada → aprobada → recibida | rechazada */
    estado: text("estado").notNull().default("solicitada"),
    motivoRechazo: text("motivo_rechazo"),
    reintegrarStock: boolean("reintegrar_stock").notNull().default(false),
    revisadoPor: text("revisado_por"),
    revisadoEn: timestamp("revisado_en", { withTimezone: true }),
    recibidoEn: timestamp("recibido_en", { withTimezone: true }),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("devoluciones_tenant_id_id_unico").on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }).onDelete("cascade"),
    check("devoluciones_estado_valido", sql`${t.estado} in ('solicitada','aprobada','rechazada','recibida')`),
    index("devoluciones_tenant_pedido").on(t.tenantId, t.pedidoCodigo),
    index("devoluciones_tenant_estado").on(t.tenantId, t.estado),
  ],
);

export const devolucionLineas = pgTable(
  "devolucion_lineas",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    devolucionId: integer("devolucion_id").notNull().references(() => devoluciones.id, { onDelete: "cascade" }),
    productoId: text("producto_id").notNull(),
    cantidad: integer("cantidad").notNull(),
    montoBs: dinero("monto_bs").notNull(),
  },
  (t) => [
    foreignKey({
      name: "devolucion_lineas_devolucion_negocio_fk",
      columns: [t.tenantId, t.devolucionId],
      foreignColumns: [devoluciones.tenantId, devoluciones.id],
    }).onDelete("cascade"),
    check("devolucion_lineas_cantidad_positiva", sql`${t.cantidad} > 0`),
    check("devolucion_lineas_monto_no_negativo", sql`${t.montoBs} >= 0`),
    index("devolucion_lineas_devolucion").on(t.devolucionId),
  ],
);

/** Reembolsos manuales registrados por una persona del negocio tras una devolución o cancelación. */
export const reembolsos = pgTable(
  "reembolsos",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    pedidoCodigo: text("pedido_codigo").notNull(),
    devolucionId: integer("devolucion_id").references(() => devoluciones.id, { onDelete: "set null" }),
    montoBs: dinero("monto_bs").notNull(),
    metodo: text("metodo").notNull(),
    referencia: text("referencia"),
    estado: text("estado").notNull().default("completado"),
    registradoPor: text("registrado_por").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }).onDelete("cascade"),
    foreignKey({
      name: "reembolsos_devolucion_negocio_fk",
      columns: [t.tenantId, t.devolucionId],
      foreignColumns: [devoluciones.tenantId, devoluciones.id],
    }).onDelete("set null"),
    check("reembolsos_monto_positivo", sql`${t.montoBs} > 0`),
    check("reembolsos_estado_valido", sql`${t.estado} in ('pendiente','completado','fallido')`),
    index("reembolsos_tenant_pedido").on(t.tenantId, t.pedidoCodigo),
  ],
);

/** Envíos con transportista, número de guía, despachos parciales e incidencias (F3 §8–9). */
export const envios = pgTable(
  "envios",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    pedidoCodigo: text("pedido_codigo").notNull(),
    transportista: text("transportista").notNull(),
    nroGuia: text("nro_guia"),
    /** preparando → en_camino → entregado | incidencia */
    estado: text("estado").notNull().default("en_camino"),
    incidencia: text("incidencia"),
    despachadoPor: text("despachado_por").notNull(),
    despachadoEn: timestamp("despachado_en", { withTimezone: true }).notNull().defaultNow(),
    entregadoEn: timestamp("entregado_en", { withTimezone: true }),
  },
  (t) => [
    unique("envios_tenant_id_id_unico").on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }).onDelete("cascade"),
    check("envios_estado_valido", sql`${t.estado} in ('preparando','en_camino','entregado','incidencia')`),
    index("envios_tenant_pedido").on(t.tenantId, t.pedidoCodigo),
  ],
);

export const envioLineas = pgTable(
  "envio_lineas",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    envioId: integer("envio_id").notNull().references(() => envios.id, { onDelete: "cascade" }),
    productoId: text("producto_id").notNull(),
    cantidad: integer("cantidad").notNull(),
  },
  (t) => [
    foreignKey({
      name: "envio_lineas_envio_negocio_fk",
      columns: [t.tenantId, t.envioId],
      foreignColumns: [envios.tenantId, envios.id],
    }).onDelete("cascade"),
    check("envio_lineas_cantidad_positiva", sql`${t.cantidad} > 0`),
    index("envio_lineas_envio").on(t.envioId),
  ],
);

/** Variantes de producto (talla, color, capacidad...) con SKU y stock propio (F3 §8–9). */
export const variantes = pgTable(
  "variantes",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    productoId: text("producto_id").notNull(),
    sku: text("sku").notNull(),
    nombre: text("nombre").notNull(),
    atributos: jsonb("atributos").notNull().default({}),
    /** Si es null, hereda el precio del producto padre. */
    precioBs: dinero("precio_bs"),
    stock: integer("stock").notNull().default(0),
    activo: boolean("activo").notNull().default(true),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.productoId], foreignColumns: [productos.tenantId, productos.id] }).onDelete("cascade"),
    unique("variantes_tenant_sku").on(t.tenantId, t.sku),
    check("variantes_stock_no_negativo", sql`${t.stock} >= 0`),
    index("variantes_tenant_producto").on(t.tenantId, t.productoId),
  ],
);

/** Imágenes asociadas a un producto del catálogo (F3 §8–9). */
export const imagenesProducto = pgTable(
  "imagenes_producto",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    productoId: text("producto_id").notNull(),
    imagenRef: text("imagen_ref").notNull(),
    orden: integer("orden").notNull().default(0),
    alt: text("alt"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.productoId], foreignColumns: [productos.tenantId, productos.id] }).onDelete("cascade"),
    index("imagenes_producto_tenant_prod").on(t.tenantId, t.productoId, t.orden),
  ],
);

/** Direcciones múltiples por cliente (F3 §8–9). La dirección principal se sincroniza con `clientes.direccion`. */
export const direcciones = pgTable(
  "direcciones",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    resourceId: text("resource_id").notNull(),
    etiqueta: text("etiqueta").notNull().default("Principal"),
    direccion: text("direccion").notNull(),
    referencia: text("referencia"),
    esPrincipal: boolean("es_principal").notNull().default(false),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("direcciones_tenant_cliente").on(t.tenantId, t.resourceId)],
);

// ---------- Módulo Ventas (Fase 4 · único libro de ventas, D6–D9) ----------

/** Contador por negocio para códigos `V-0001`, `V-0002`... */
export const contadoresVenta = pgTable("contadores_venta", {
  tenantId: text("tenant_id").primaryKey().references(() => negocios.tenantId, { onDelete: "cascade" }),
  ultimo: integer("ultimo").notNull().default(0),
});

/**
 * Único libro de ventas del negocio (mostrador y pedidos pagados).
 * Nunca se borra una venta: si se anula, `estado = 'anulada'` y el stock vuelve al inventario.
 */
export const ventas = pgTable(
  "ventas",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    codigo: text("codigo").notNull(),
    numero: integer("numero").notNull(),
    /** `mostrador` | `pedido` */
    origen: text("origen").notNull(),
    /** Código de pedido cuando `origen = 'pedido'`; null en ventas de mostrador. */
    pedidoCodigo: text("pedido_codigo"),
    /** Cliente asociado (por defecto `mostrador`, D10). */
    resourceId: text("resource_id"),
    /** `efectivo` | `qr` | `transferencia` (D8). */
    metodoPago: text("metodo_pago").notNull().default("efectivo"),
    subtotalBs: dinero("subtotal_bs").notNull(),
    descuentoBs: dinero("descuento_bs").notNull().default(0),
    motivoDescuento: text("motivo_descuento"),
    totalBs: dinero("total_bs").notNull(),
    /** `completada` | `anulada` */
    estado: text("estado").notNull().default("completada"),
    motivoAnulacion: text("motivo_anulacion"),
    anuladaPor: text("anulada_por"),
    anuladaEn: timestamp("anulada_en", { withTimezone: true }),
    registradoPor: text("registrado_por").notNull().default("sistema"),
    fecha: timestamp("fecha", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.codigo] }),
    foreignKey({
      name: "ventas_pedido_negocio_fk",
      columns: [t.tenantId, t.pedidoCodigo],
      foreignColumns: [pedidos.tenantId, pedidos.codigo],
    }).onDelete("set null"),
    unique("ventas_tenant_numero").on(t.tenantId, t.numero),
    uniqueIndex("ventas_tenant_pedido_unico").on(t.tenantId, t.pedidoCodigo).where(sql`${t.pedidoCodigo} is not null`),
    check("ventas_origen_valido", sql`${t.origen} in ('mostrador','pedido')`),
    check("ventas_metodo_pago_valido", sql`${t.metodoPago} in ('efectivo','qr','transferencia')`),
    check("ventas_estado_valido", sql`${t.estado} in ('completada','anulada')`),
    check("ventas_descuento_valido", sql`${t.descuentoBs} >= 0 and ${t.descuentoBs} <= ${t.subtotalBs}`),
    check("ventas_total_coherente", sql`${t.totalBs} = ${t.subtotalBs} - ${t.descuentoBs} and ${t.totalBs} >= 0`),
    index("ventas_tenant_fecha").on(t.tenantId, t.fecha),
  ],
);

/** Líneas de una venta con el nombre y precio congelados al momento de vender. */
export const ventaItems = pgTable(
  "venta_items",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    ventaCodigo: text("venta_codigo").notNull(),
    productoId: text("producto_id").notNull(),
    nombre: text("nombre").notNull(),
    cantidad: integer("cantidad").notNull(),
    precioListaBs: dinero("precio_lista_bs"),
    descuentoBs: dinero("descuento_bs").notNull().default(0),
    ofertaId: integer("oferta_id"),
    ofertaNombre: text("oferta_nombre"),
    precioUnitarioBs: dinero("precio_unitario_bs").notNull(),
    subtotalBs: dinero("subtotal_bs").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.ventaCodigo], foreignColumns: [ventas.tenantId, ventas.codigo] }).onDelete("cascade"),
    check("venta_items_cantidad_positiva", sql`${t.cantidad} > 0`),
    index("venta_items_venta").on(t.tenantId, t.ventaCodigo),
  ],
);

// ---------- API del ARM v1: credenciales por negocio e idempotencia ----------

/**
 * Credenciales de servicio para clientes de la API v1 (p. ej. el agente de WhatsApp).
 * La clave real nunca se guarda en claro: solo su hash SHA-256. Revocable por negocio.
 */
export const credencialesApiArm = pgTable(
  "credenciales_api_arm",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    nombre: text("nombre").notNull(),
    /** Primeros caracteres visibles de la clave (para identificarla sin exponer el secreto). */
    prefijo: text("prefijo").notNull(),
    claveHash: text("clave_hash").notNull(),
    /** Alcance de la credencial (v1: `agente_v1`). */
    alcance: text("alcance").notNull().default("agente_v1"),
    /** Límite de llamadas por minuto para esta credencial. */
    limitePorMinuto: integer("limite_por_minuto").notNull().default(120),
    /** ARM #5: con `true`, `crearPedido` responde `cotizacion_requerida` y solo se compra con `confirmarCotizacion`. */
    exigirCotizacion: boolean("exigir_cotizacion").notNull().default(false),
    revocadaEn: timestamp("revocada_en", { withTimezone: true }),
    ultimoUsoEn: timestamp("ultimo_uso_en", { withTimezone: true }),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("credenciales_api_arm_hash_unico").on(t.claveHash),
    check("credenciales_api_arm_limite_positivo", sql`${t.limitePorMinuto} > 0`),
    index("credenciales_api_arm_tenant").on(t.tenantId, t.revocadaEn),
  ],
);

/**
 * Registro de idempotencia para escrituras de la API v1 (`Idempotency-Key` obligatorio).
 * Retención de 24 h. Misma clave + mismos parámetros → misma respuesta; distintos → 422; en curso → 409.
 */
export const idempotenciaArm = pgTable(
  "idempotencia_arm",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    clave: text("clave").notNull(),
    operacion: text("operacion").notNull(),
    hashParametros: text("hash_parametros").notNull(),
    estado: text("estado").notNull().default("en_curso"),
    statusHttp: integer("status_http"),
    respuesta: jsonb("respuesta"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    expiraEn: timestamp("expira_en", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.clave, t.operacion] }),
    check("idempotencia_arm_estado_valido", sql`${t.estado} in ('en_curso','completado')`),
    index("idempotencia_arm_expira").on(t.expiraEn),
  ],
);

/**
 * Destino de los eventos firmados del ARM hacia el agente (uno por negocio).
 * `secreto` es el secreto compartido con el receptor para firmar (HMAC-SHA256); nunca se muestra en el panel.
 */
export const destinosEventosArm = pgTable(
  "destinos_eventos_arm",
  {
    tenantId: text("tenant_id")
      .primaryKey()
      .references(() => negocios.tenantId, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /** Base HTTP del agente para la bandeja (opcional; si es null se usa el origen de `url`). */
    urlApi: text("url_api"),
    secreto: text("secreto").notNull(),
    activo: boolean("activo").notNull().default(true),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
);

/**
 * Cola de salida (outbox): cada evento se escribe en la MISMA transacción que el cambio de negocio
 * y un proceso aparte lo entrega con reintentos. Entrega al menos una vez: el receptor deduplica por `id`
 * (se envía como `X-Arm-Delivery-Id`).
 */
export const eventosSalida = pgTable(
  "eventos_salida",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => negocios.tenantId, { onDelete: "cascade" }),
    tipo: text("tipo").notNull(),
    pedidoCodigo: text("pedido_codigo"),
    resourceId: text("resource_id"),
    datos: jsonb("datos").notNull(),
    estado: text("estado").notNull().default("pendiente"),
    intentos: integer("intentos").notNull().default(0),
    proximoIntentoEn: timestamp("proximo_intento_en", { withTimezone: true }).notNull().defaultNow(),
    ultimoError: text("ultimo_error"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    entregadoEn: timestamp("entregado_en", { withTimezone: true }),
  },
  (t) => [
    check("eventos_salida_estado_valido", sql`${t.estado} in ('pendiente','entregado','fallido')`),
    index("eventos_salida_cola").on(t.estado, t.proximoIntentoEn),
    index("eventos_salida_tenant").on(t.tenantId, t.estado, t.creado),
  ],
);

/**
 * Ofertas y descuentos publicados por el dueño del negocio (D1–D6).
 * El ARM calcula y aplica las ofertas; el agente solo las consulta y comunica.
 */
export const ofertas = pgTable(
  "ofertas",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    nombre: text("nombre").notNull(),
    descripcion: text("descripcion"),
    /** `porcentaje` | `monto` | `precio_especial` | `lleva_paga` */
    tipo: text("tipo").notNull(),
    /** Porcentaje (1–90), monto de descuento por unidad (Bs) o precio especial por unidad (Bs). */
    valor: dinero("valor"),
    /** Para `lleva_paga` (ej. lleva 3, paga 2). */
    lleva: integer("lleva"),
    paga: integer("paga"),
    /** `producto` | `categoria` | `tienda` */
    alcance: text("alcance").notNull(),
    /** Mínimo de unidades en la línea para que aplique (defecto 1). */
    desdeUnidades: integer("desde_unidades").notNull().default(1),
    inicia: timestamp("inicia", { withTimezone: true }).notNull(),
    termina: timestamp("termina", { withTimezone: true }),
    activa: boolean("activa").notNull().default(true),
    creadoPor: text("creado_por").notNull().default("sistema"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    actualizado: timestamp("actualizado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("ofertas_tenant_id_unique").on(t.tenantId, t.id),
    index("ofertas_tenant_vigencia").on(t.tenantId, t.activa, t.inicia, t.termina),
    check("ofertas_tipo_valido", sql`${t.tipo} in ('porcentaje','monto','precio_especial','lleva_paga')`),
    check("ofertas_alcance_valido", sql`${t.alcance} in ('producto','categoria','tienda')`),
    check("ofertas_porcentaje_rango", sql`${t.tipo} <> 'porcentaje' or (${t.valor} is not null and ${t.valor} >= 1 and ${t.valor} <= 90)`),
    check("ofertas_valor_positivo", sql`${t.tipo} not in ('monto','precio_especial') or (${t.valor} is not null and ${t.valor} > 0)`),
    check("ofertas_lleva_paga_valido", sql`${t.tipo} <> 'lleva_paga' or (${t.lleva} is not null and ${t.paga} is not null and ${t.paga} >= 1 and ${t.lleva} > ${t.paga})`),
    check("ofertas_desde_unidades_positivo", sql`${t.desdeUnidades} >= 1`),
    check("ofertas_fechas_validas", sql`${t.termina} is null or ${t.termina} >= ${t.inicia}`),
  ],
);

/** Productos alcanzados por una oferta de alcance `producto`. */
export const ofertaProductos = pgTable(
  "oferta_productos",
  {
    tenantId: text("tenant_id").notNull(),
    ofertaId: integer("oferta_id").notNull(),
    productoId: text("producto_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.ofertaId, t.productoId] }),
    foreignKey({
      name: "oferta_productos_oferta_fk",
      columns: [t.tenantId, t.ofertaId],
      foreignColumns: [ofertas.tenantId, ofertas.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "oferta_productos_producto_fk",
      columns: [t.tenantId, t.productoId],
      foreignColumns: [productos.tenantId, productos.id],
    }).onDelete("cascade"),
  ],
);

/** Categorías alcanzadas por una oferta de alcance `categoria`. */
export const ofertaCategorias = pgTable(
  "oferta_categorias",
  {
    tenantId: text("tenant_id").notNull(),
    ofertaId: integer("oferta_id").notNull(),
    categoriaId: integer("categoria_id").notNull().references(() => categorias.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.ofertaId, t.categoriaId] }),
    foreignKey({
      name: "oferta_categorias_oferta_fk",
      columns: [t.tenantId, t.ofertaId],
      foreignColumns: [ofertas.tenantId, ofertas.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "oferta_categorias_categoria_negocio_fk",
      columns: [t.tenantId, t.categoriaId],
      foreignColumns: [categorias.tenantId, categorias.id],
    }).onDelete("cascade"),
  ],
);

/**
 * Resumen enmascarado de conversaciones del canal para la bandeja del panel (D5, D9).
 * Los mensajes completos viven en el agente; aquí solo se guarda el resumen para listar y avisar en vivo.
 */
export const conversacionesCanal = pgTable(
  "conversaciones_canal",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    conversacionId: text("conversacion_id").notNull(),
    resourceId: text("resource_id").notNull(),
    nombre: text("nombre"),
    /** `agente` | `pide_persona` | `tomada` */
    estado: text("estado").notNull().default("agente"),
    tomadaPor: text("tomada_por"),
    /** `cliente` | `agente` | `persona` | `sistema` */
    ultimoAutor: text("ultimo_autor").notNull().default("cliente"),
    vistaPrevia: text("vista_previa").notNull().default(""),
    ultimoEn: timestamp("ultimo_en", { withTimezone: true }).notNull().defaultNow(),
    pidePersona: boolean("pide_persona").notNull().default(false),
    motivo: text("motivo"),
    noLeidos: integer("no_leidos").notNull().default(0),
    actualizado: timestamp("actualizado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.conversacionId] }),
    check("conversaciones_canal_estado_valido", sql`${t.estado} in ('agente','pide_persona','tomada')`),
    check("conversaciones_canal_autor_valido", sql`${t.ultimoAutor} in ('cliente','agente','persona','sistema')`),
    index("conversaciones_canal_bandeja").on(t.tenantId, t.pidePersona, t.ultimoEn),
  ],
);

// ---------- Plataforma multi-negocio (0034_plataforma) ----------

/** Planes comerciales administrados desde /admin. */
export const planes = pgTable(
  "planes",
  {
    id: text("id").primaryKey(),
    nombre: text("nombre").notNull(),
    precioBs: numeric("precio_bs", { precision: 10, scale: 2, mode: "number" }).notNull(),
    maxProductos: integer("max_productos").notNull(),
    maxConversaciones: integer("max_conversaciones").notNull(),
    orden: integer("orden").notNull().default(0),
    activo: boolean("activo").notNull().default(true),
    actualizado: timestamp("actualizado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "planes_valores_validos",
      sql`${t.precioBs} >= 0 and ${t.maxProductos} between 1 and 5000 and ${t.maxConversaciones} > 0`,
    ),
  ],
);

/** Suscripción, estado del servicio y versión de sincronización hacia Nova por negocio. */
export const suscripciones = pgTable(
  "suscripciones",
  {
    tenantId: text("tenant_id")
      .primaryKey()
      .references(() => negocios.tenantId, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => planes.id),
    servicio: text("servicio").notNull().default("activo"),
    motivo: text("motivo"),
    venceEn: date("vence_en"),
    agenteEncendido: boolean("agente_encendido").notNull().default(false),
    credencialVersion: integer("credencial_version").notNull().default(1),
    version: bigint("version", { mode: "number" }).notNull().default(1),
    versionEnviada: bigint("version_enviada", { mode: "number" }).notNull().default(0),
    proximoEnvioEn: timestamp("proximo_envio_en", { withTimezone: true }).notNull().defaultNow(),
    intentos: integer("intentos").notNull().default(0),
    ultimoError: text("ultimo_error"),
    actualizado: timestamp("actualizado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("suscripciones_servicio_valido", sql`${t.servicio} in ('activo','suspendido')`)],
);

/** Configuración del agente virtual propia de cada negocio. */
export const agenteConfig = pgTable(
  "agente_config",
  {
    tenantId: text("tenant_id")
      .primaryKey()
      .references(() => negocios.tenantId, { onDelete: "cascade" }),
    nombre: text("nombre").notNull().default("Asistente"),
    trato: text("trato").notNull().default("usted"),
    atiende: text("atiende").notNull().default("siempre"),
    indicaciones: text("indicaciones").notNull().default(""),
    probadoEn: timestamp("probado_en", { withTimezone: true }),
    actualizado: timestamp("actualizado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "agente_config_valido",
      sql`${t.trato} in ('usted','tu') and ${t.atiende} in ('siempre','fuera_de_horario') and char_length(${t.nombre}) between 2 and 30 and char_length(${t.indicaciones}) <= 600`,
    ),
  ],
);

/** Cuentas de superadministradores (/admin), separadas de los dueños de negocio. */
export const cuentasAdmin = pgTable(
  "cuentas_admin",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    nombre: text("nombre").notNull(),
    claveHash: text("clave_hash").notNull(),
    debeCambiarClave: boolean("debe_cambiar_clave").notNull().default(true),
    totpCifrado: text("totp_cifrado"),
    totpConfirmadoEn: timestamp("totp_confirmado_en", { withTimezone: true }),
    totpUltimoPaso: bigint("totp_ultimo_paso", { mode: "number" }).notNull().default(0),
    respaldos: jsonb("respaldos").notNull().default([]),
    sesionVersion: integer("sesion_version").notNull().default(1),
    activa: boolean("activa").notNull().default(true),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cuentas_admin_email_unico").on(t.email)],
);

/** Cobros del plan registrados por el administrador. */
export const cobrosPlataforma = pgTable(
  "cobros_plataforma",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => negocios.tenantId),
    planId: text("plan_id")
      .notNull()
      .references(() => planes.id),
    montoBs: numeric("monto_bs", { precision: 10, scale: 2, mode: "number" }).notNull(),
    metodo: text("metodo").notNull(),
    referencia: text("referencia").notNull().default(""),
    desde: date("desde").notNull(),
    hasta: date("hasta").notNull(),
    idempotencia: uuid("idempotencia").notNull(),
    registradoPor: text("registrado_por").notNull(),
    anuladoEn: timestamp("anulado_en", { withTimezone: true }),
    anuladoMotivo: text("anulado_motivo"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cobros_plataforma_idempotencia").on(t.idempotencia),
    index("cobros_plataforma_tenant").on(t.tenantId, t.creado),
    check(
      "cobros_plataforma_validos",
      sql`${t.montoBs} >= 0 and ${t.hasta} > ${t.desde} and ${t.metodo} in ('qr','transferencia','efectivo','cortesia')`,
    ),
  ],
);

/** Accesos temporales de soporte (solo lectura) auditados para el dueño. */
export const accesosSoporte = pgTable(
  "accesos_soporte",
  {
    id: uuid("id").primaryKey(),
    adminId: integer("admin_id")
      .notNull()
      .references(() => cuentasAdmin.id),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => negocios.tenantId, { onDelete: "cascade" }),
    motivo: text("motivo").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    expiraEn: timestamp("expira_en", { withTimezone: true }).notNull(),
    cerradoEn: timestamp("cerrado_en", { withTimezone: true }),
  },
  (t) => [index("accesos_soporte_tenant").on(t.tenantId, t.creado)],
);

/** Enlaces de un solo uso para invitación de negocio o cambio de clave. */
export const enlacesUnUso = pgTable(
  "enlaces_un_uso",
  {
    id: serial("id").primaryKey(),
    cuentaId: integer("cuenta_id")
      .notNull()
      .references(() => cuentas.id, { onDelete: "cascade" }),
    tipo: text("tipo").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiraEn: timestamp("expira_en", { withTimezone: true }).notNull(),
    usadoEn: timestamp("usado_en", { withTimezone: true }),
    creadoPor: text("creado_por").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("enlaces_un_uso_token").on(t.tokenHash),
    check("enlaces_un_uso_tipo_valido", sql`${t.tipo} in ('invitacion','clave')`),
  ],
);

/** Registro de auditoría de acciones administrativas en la plataforma. */
export const auditoriaPlataforma = pgTable(
  "auditoria_plataforma",
  {
    id: serial("id").primaryKey(),
    quien: text("quien").notNull(),
    accion: text("accion").notNull(),
    tenantId: text("tenant_id"),
    detalle: jsonb("detalle").notNull().default({}),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("auditoria_plataforma_creado").on(t.creado),
    index("auditoria_plataforma_tenant").on(t.tenantId, t.creado),
  ],
);

/** Control de frecuencia (intentos de acceso a /admin, pruebas del agente, recetas IA). */
export const intentosAcceso = pgTable(
  "intentos_acceso",
  {
    clave: text("clave").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("intentos_acceso_clave").on(t.clave, t.creado)],
);
