import { sql } from "drizzle-orm";
import {
  boolean,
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
  recojoDireccion: text("recojo_direccion").notNull().default(""),
  recojoHorario: text("recojo_horario").notNull().default(""),
  /** `borrador` mientras el dueño configura; `publicado` cuando Nova ya puede atender a sus clientes. */
  estado: text("estado").notNull().default("borrador"),
  plan: text("plan").notNull().default("prueba"),
  /** { direccion, link, lat, lng } */
  ubicacion: jsonb("ubicacion"),
  /** Semana estructurada: { lunes: [{desde:"08:00",hasta:"18:30"}], ..., domingo: [] } */
  horario: jsonb("horario"),
  /** Qué secciones confirmó el dueño: { negocio:true, horario:true, ... } */
  onboarding: jsonb("onboarding").notNull().default({}),
  creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
});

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
  (t) => [unique("categorias_tenant_slug").on(t.tenantId, t.slug)],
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
    /** false = descontinuado: Nova ya no lo ofrece ni lo vende, pero los pedidos viejos que lo incluyen siguen intactos. */
    activo: boolean("activo").notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.id] }),
    check("productos_stock_no_negativo", sql`${t.stock} >= 0`),
    check("productos_stock_minimo_no_negativo", sql`${t.stockMinimo} >= 0`),
    check("productos_precio_positivo", sql`${t.precioBs} >= 0`),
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

export const pedidos = pgTable(
  "pedidos",
  {
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId),
    codigo: text("codigo").notNull(),
    /** Cliente dueño del pedido (en WhatsApp, su número). Un comprobante solo puede asociarse a pedidos de SU cliente. */
    resourceId: text("resource_id"),
    numero: integer("numero").notNull(),
    /**
     * Compatibilidad con el estado combinado previo (`pendiente_pago`, `por_validar`, `pagado`, `rechazado`, `cancelado`).
     * Desde F2 los tres carriles viven separados en `pedido_estado`, `pago_estado` y `entrega_estado`.
     */
    estado: text("estado").notNull().default("pendiente_pago"),
    /** Carril Pedido (F2 §10): creado → confirmado → completado · cancelado */
    pedidoEstado: text("pedido_estado").notNull().default("creado"),
    /** Carril Pago (F2 §10): pendiente → por_validar → pagado · rechazado → reembolsado */
    pagoEstado: text("pago_estado").notNull().default("pendiente"),
    tipoEntrega: text("tipo_entrega").notNull(),
    zona: text("zona"),
    subtotalBs: dinero("subtotal_bs").notNull(),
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
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.codigo] }),
    check("pedidos_entrega_estado_valido", sql`${t.entregaEstado} in ('por_cotizar','cotizado','por_preparar','preparando','listo_para_recoger','en_camino','entregado')`),
    check("pedidos_pedido_estado_valido", sql`${t.pedidoEstado} in ('creado','confirmado','completado','cancelado')`),
    check("pedidos_pago_estado_valido", sql`${t.pagoEstado} in ('pendiente','por_validar','pagado','rechazado','reembolsado')`),
    unique("pedidos_tenant_numero").on(t.tenantId, t.numero),
    check("pedidos_estado_valido", sql`${t.estado} in ('pendiente_pago','por_validar','pagado','rechazado','cancelado')`),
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
    nota: text("nota"),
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
    check("cotizaciones_estado_valido", sql`${t.estado} in ('pendiente_datos','pendiente','cotizada','por_pagar','por_validar','aceptada','pedida','cancelada')`),
    check("cotizaciones_modalidad_valida", sql`${t.modalidadPago} is null or ${t.modalidadPago} in ('directo','tienda')`),
    index("cotizaciones_tenant_estado").on(t.tenantId, t.estado),
    index("cotizaciones_tenant_pedido").on(t.tenantId, t.pedidoCodigo),
  ],
);

/**
 * Eventos del ARM hacia Nova (F2 §7 y §11): registro de salida para notificar al cliente
 * (`envio_cotizado`, `pago_aprobado`, `pago_rechazado`, `pedido_en_camino`, `pedido_listo_para_recoger`,
 * `pedido_entregado`, `cita_confirmada`, `devolucion_aprobada`). En F4 Kapso consume esta cola.
 */
export const eventosArm = pgTable(
  "eventos_arm",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    tipo: text("tipo").notNull(),
    resourceId: text("resource_id"),
    pedidoCodigo: text("pedido_codigo"),
    payload: jsonb("payload").notNull().default({}),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    procesadoEn: timestamp("procesado_en", { withTimezone: true }),
  },
  (t) => [
    check(
      "eventos_arm_tipo_valido",
      sql`${t.tipo} in ('envio_cotizado','pago_aprobado','pago_rechazado','pedido_en_camino','pedido_listo_para_recoger','pedido_entregado','cita_confirmada','devolucion_aprobada')`,
    ),
    index("eventos_arm_tenant_tipo").on(t.tenantId, t.tipo, t.creado),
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
 * Cola única de tareas humanas (F2 §11, evolución de `escalamientos`).
 * - Tareas conversacionales (`silencia_agente = true`: mayoreo, descuento, reclamo, pide_persona, otro):
 *   mientras haya una abierta para un cliente, Nova deja de responder (máx. 1 abierta por cliente).
 * - Tareas operativas (`silencia_agente = false`: validar_pago, cotizar_delivery, confirmar_cita, devolucion):
 *   la persona las resuelve en el panel sin silenciar a Nova.
 */
export const tareasHumanas = pgTable(
  "tareas_humanas",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull().references(() => negocios.tenantId, { onDelete: "cascade" }),
    /** Cliente: en WhatsApp será el número; en el chat de prueba, la sesión. */
    resourceId: text("resource_id").notNull(),
    threadId: text("thread_id"),
    /** Tipo de tarea (F2 §11): validar_pago, cotizar_delivery, mayoreo, descuento, reclamo, devolucion, confirmar_cita, pide_persona, otro. */
    motivo: text("motivo").notNull(),
    /** Pedido asociado, si corresponde (validar_pago, cotizar_delivery, devolucion...). */
    pedidoCodigo: text("pedido_codigo"),
    /** true = silencia a Nova para ese cliente hasta que una persona cierre el caso. */
    silenciaAgente: boolean("silencia_agente").notNull().default(true),
    /** Resumen para la persona: qué quiere el cliente y qué falta decidir. */
    resumen: text("resumen").notNull(),
    estado: text("estado").notNull().default("abierto"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    atendidoEn: timestamp("atendido_en", { withTimezone: true }),
    atendidoPor: text("atendido_por"),
  },
  (t) => [
    check(
      "tareas_humanas_motivo_valido",
      sql`${t.motivo} in ('validar_pago','cotizar_delivery','mayoreo','descuento','reclamo','devolucion','confirmar_cita','pide_persona','pedir_delivery','otro')`,
    ),
    check("tareas_humanas_estado_valido", sql`${t.estado} in ('abierto','atendido')`),
    uniqueIndex("tareas_humanas_un_silencio_abierto_por_cliente")
      .on(t.tenantId, t.resourceId)
      .where(sql`${t.estado} = 'abierto' and ${t.silenciaAgente} = true`),
    index("tareas_humanas_tenant_estado").on(t.tenantId, t.estado),
    index("tareas_humanas_tenant_pedido").on(t.tenantId, t.pedidoCodigo),
  ],
);

/** Alias de compatibilidad: `escalamientos` evolucionó a `tareas_humanas` en F2. */
export const escalamientos = tareasHumanas;

/**
 * Comprobantes de pago. El AGENTE solo los registra (estado `por_validar`); aprobar o rechazar lo hace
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
    check("comprobantes_estado_valido", sql`${t.estado} in ('por_validar','aprobado','rechazado')`),
    check("comprobantes_concepto_valido", sql`${t.concepto} in ('pedido','envio')`),
    // Una misma operación bancaria no puede aprobarse dos veces (anti-duplicados, a nivel de base de datos).
    uniqueIndex("comprobantes_operacion_aprobada_unica").on(t.tenantId, t.nroOperacion).where(sql`${t.estado} = 'aprobado' and ${t.nroOperacion} is not null`),
    index("comprobantes_tenant_estado").on(t.tenantId, t.estado),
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
 * Productos EXTRAÍDOS de un archivo, esperando que el dueño los revise. Nada de esto llega a Nova hasta que el dueño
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
 * NADA llega a Nova hasta que lo publica. Se parte en fragmentos; Nova solo afirma lo que figura en ellos.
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
    /** Vector del fragmento (lista de números) si hay modelo de embeddings (NOVA_EMBED_MODEL); si no, null y se busca por palabras. */
    embedding: jsonb("embedding"),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("fragmentos_tenant_fuente").on(t.tenantId, t.fuenteId)],
);

/**
 * Citas de visita o de recojo. Las crea el agente (o el código) en `por_confirmar`; una PERSONA del negocio las confirma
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

/**
 * Uso del modelo por mensaje (RF-09): qué se usó, cuánto tardó y cuánto costó en tokens, por negocio. NO guarda el texto del
 * cliente (privacidad): solo métricas. Sirve para costos, límites por plan y para ver por qué una respuesta salió lenta o falló.
 */
/** @deprecated El uso del modelo vive ahora en la base PROPIA de Nova (src/mastra/db). Esta tabla queda sin usar y se elimina en una migración futura. */
export const usoModelo = pgTable(
  "uso_modelo",
  {
    id: serial("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    /** agente | atajo | codigo | vision | audio */
    origen: text("origen").notNull(),
    modelo: text("modelo"),
    /** rapido | completo */
    nivel: text("nivel"),
    ms: integer("ms").notNull().default(0),
    tokensEntrada: integer("tokens_entrada").notNull().default(0),
    tokensSalida: integer("tokens_salida").notNull().default(0),
    herramientas: jsonb("herramientas").notNull().default([]),
    /** Cuántas veces la guardia de salida pidió rehacer la respuesta, y si el cliente recibió el mensaje neutro. */
    reintentosGuardia: integer("reintentos_guardia").notNull().default(0),
    cortada: integer("cortada").notNull().default(0),
    ok: integer("ok").notNull().default(1),
  },
  (t) => [index("uso_tenant_creado").on(t.tenantId, t.creado)],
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
