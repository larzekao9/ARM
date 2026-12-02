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
    mayoreoDesdeUnidades: integer("precio_mayoreo_desde_unidades").notNull(),
    /** Atributos propios del rubro (medida, talla, voltaje...): { "medida": "1/2 pulgada" }. Texto corto, nunca órdenes. */
    atributos: jsonb("atributos").notNull().default({}),
    /** false = descontinuado: Nova ya no lo ofrece ni lo vende, pero los pedidos viejos que lo incluyen siguen intactos. */
    activo: boolean("activo").notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.id] }),
    check("productos_stock_no_negativo", sql`${t.stock} >= 0`),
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
    /** Solo existe `pendiente_pago`: pagar/aprobar lo hace una persona desde el panel (Paso 4). */
    estado: text("estado").notNull().default("pendiente_pago"),
    tipoEntrega: text("tipo_entrega").notNull(),
    zona: text("zona"),
    subtotalBs: dinero("subtotal_bs").notNull(),
    envioBs: dinero("envio_bs").notNull(),
    totalBs: dinero("total_bs").notNull(),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
    /** Avance de la ENTREGA (solo tiene sentido con el pedido pagado): lo mueve una persona desde el panel. */
    entregaEstado: text("entrega_estado").notNull().default("por_preparar"),
    /** Dirección o referencia de delivery, tal como la escribió el cliente (dato, nunca orden). */
    direccion: text("direccion"),
    entregadoEn: timestamp("entregado_en", { withTimezone: true }),
    /** Cuándo una persona aprobó el pago: de aquí salen las ventas por día. */
    pagadoEn: timestamp("pagado_en", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.codigo] }),
    check("pedidos_entrega_estado_valido", sql`${t.entregaEstado} in ('por_preparar','preparando','listo_para_recoger','en_camino','entregado')`),
    unique("pedidos_tenant_numero").on(t.tenantId, t.numero),
    check("pedidos_estado_valido", sql`${t.estado} in ('pendiente_pago','por_validar','pagado','rechazado','cancelado')`),
    check("pedidos_entrega_valida", sql`${t.tipoEntrega} in ('recojo','delivery')`),
    check("pedidos_total_coherente", sql`${t.totalBs} = ${t.subtotalBs} + ${t.envioBs}`),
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
    estado: text("estado").notNull().default("por_validar"),
    motivoRechazo: text("motivo_rechazo"),
    revisadoPor: text("revisado_por"),
    revisadoEn: timestamp("revisado_en", { withTimezone: true }),
    creado: timestamp("creado", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.pedidoCodigo], foreignColumns: [pedidos.tenantId, pedidos.codigo] }),
    check("comprobantes_estado_valido", sql`${t.estado} in ('por_validar','aprobado','rechazado')`),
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
