-- F3: stock_minimo en productos + devoluciones, devolucion_lineas, reembolsos, envios, envio_lineas,
-- variantes, imagenes_producto y direcciones múltiples.

ALTER TABLE "productos" ADD COLUMN "stock_minimo" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_stock_minimo_no_negativo" CHECK ("productos"."stock_minimo" >= 0);--> statement-breakpoint

CREATE TABLE "devoluciones" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"pedido_codigo" text NOT NULL,
	"resource_id" text,
	"motivo" text NOT NULL,
	"estado" text DEFAULT 'solicitada' NOT NULL,
	"motivo_rechazo" text,
	"reintegrar_stock" boolean DEFAULT false NOT NULL,
	"revisado_por" text,
	"revisado_en" timestamp with time zone,
	"recibido_en" timestamp with time zone,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devoluciones_estado_valido" CHECK ("devoluciones"."estado" in ('solicitada','aprobada','rechazada','recibida'))
);--> statement-breakpoint
ALTER TABLE "devoluciones" ADD CONSTRAINT "devoluciones_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devoluciones" ADD CONSTRAINT "devoluciones_tenant_id_pedido_codigo_pedidos_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "devoluciones_tenant_pedido" ON "devoluciones" USING btree ("tenant_id","pedido_codigo");--> statement-breakpoint
CREATE INDEX "devoluciones_tenant_estado" ON "devoluciones" USING btree ("tenant_id","estado");--> statement-breakpoint

CREATE TABLE "devolucion_lineas" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"devolucion_id" integer NOT NULL,
	"producto_id" text NOT NULL,
	"cantidad" integer NOT NULL,
	"monto_bs" numeric(12, 2) NOT NULL,
	CONSTRAINT "devolucion_lineas_cantidad_positiva" CHECK ("devolucion_lineas"."cantidad" > 0),
	CONSTRAINT "devolucion_lineas_monto_no_negativo" CHECK ("devolucion_lineas"."monto_bs" >= 0)
);--> statement-breakpoint
ALTER TABLE "devolucion_lineas" ADD CONSTRAINT "devolucion_lineas_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devolucion_lineas" ADD CONSTRAINT "devolucion_lineas_devolucion_id_devoluciones_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "public"."devoluciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "devolucion_lineas_devolucion" ON "devolucion_lineas" USING btree ("devolucion_id");--> statement-breakpoint

CREATE TABLE "reembolsos" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"pedido_codigo" text NOT NULL,
	"devolucion_id" integer,
	"monto_bs" numeric(12, 2) NOT NULL,
	"metodo" text NOT NULL,
	"referencia" text,
	"estado" text DEFAULT 'completado' NOT NULL,
	"registrado_por" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reembolsos_monto_positivo" CHECK ("reembolsos"."monto_bs" > 0),
	CONSTRAINT "reembolsos_estado_valido" CHECK ("reembolsos"."estado" in ('pendiente','completado','fallido'))
);--> statement-breakpoint
ALTER TABLE "reembolsos" ADD CONSTRAINT "reembolsos_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reembolsos" ADD CONSTRAINT "reembolsos_tenant_id_pedido_codigo_pedidos_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reembolsos" ADD CONSTRAINT "reembolsos_devolucion_id_devoluciones_id_fk" FOREIGN KEY ("devolucion_id") REFERENCES "public"."devoluciones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reembolsos_tenant_pedido" ON "reembolsos" USING btree ("tenant_id","pedido_codigo");--> statement-breakpoint

CREATE TABLE "envios" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"pedido_codigo" text NOT NULL,
	"transportista" text NOT NULL,
	"nro_guia" text,
	"estado" text DEFAULT 'en_camino' NOT NULL,
	"incidencia" text,
	"despachado_por" text NOT NULL,
	"despachado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"entregado_en" timestamp with time zone,
	CONSTRAINT "envios_estado_valido" CHECK ("envios"."estado" in ('preparando','en_camino','entregado','incidencia'))
);--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_tenant_id_pedido_codigo_pedidos_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "envios_tenant_pedido" ON "envios" USING btree ("tenant_id","pedido_codigo");--> statement-breakpoint

CREATE TABLE "envio_lineas" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"envio_id" integer NOT NULL,
	"producto_id" text NOT NULL,
	"cantidad" integer NOT NULL,
	CONSTRAINT "envio_lineas_cantidad_positiva" CHECK ("envio_lineas"."cantidad" > 0)
);--> statement-breakpoint
ALTER TABLE "envio_lineas" ADD CONSTRAINT "envio_lineas_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_lineas" ADD CONSTRAINT "envio_lineas_envio_id_envios_id_fk" FOREIGN KEY ("envio_id") REFERENCES "public"."envios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "envio_lineas_envio" ON "envio_lineas" USING btree ("envio_id");--> statement-breakpoint

CREATE TABLE "variantes" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"producto_id" text NOT NULL,
	"sku" text NOT NULL,
	"nombre" text NOT NULL,
	"atributos" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"precio_bs" numeric(12, 2),
	"stock" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variantes_tenant_sku" UNIQUE("tenant_id","sku"),
	CONSTRAINT "variantes_stock_no_negativo" CHECK ("variantes"."stock" >= 0)
);--> statement-breakpoint
ALTER TABLE "variantes" ADD CONSTRAINT "variantes_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variantes" ADD CONSTRAINT "variantes_tenant_id_producto_id_productos_tenant_id_id_fk" FOREIGN KEY ("tenant_id","producto_id") REFERENCES "public"."productos"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "variantes_tenant_producto" ON "variantes" USING btree ("tenant_id","producto_id");--> statement-breakpoint

CREATE TABLE "imagenes_producto" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"producto_id" text NOT NULL,
	"imagen_ref" text NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"alt" text,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "imagenes_producto" ADD CONSTRAINT "imagenes_producto_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imagenes_producto" ADD CONSTRAINT "imagenes_producto_tenant_id_producto_id_productos_tenant_id_id_fk" FOREIGN KEY ("tenant_id","producto_id") REFERENCES "public"."productos"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "imagenes_producto_tenant_prod" ON "imagenes_producto" USING btree ("tenant_id","producto_id","orden");--> statement-breakpoint

CREATE TABLE "direcciones" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"etiqueta" text DEFAULT 'Principal' NOT NULL,
	"direccion" text NOT NULL,
	"referencia" text,
	"es_principal" boolean DEFAULT false NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "direcciones" ADD CONSTRAINT "direcciones_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "direcciones_tenant_cliente" ON "direcciones" USING btree ("tenant_id","resource_id");
