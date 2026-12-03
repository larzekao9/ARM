CREATE TABLE "contadores_pedido" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"ultimo" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "negocios" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"config" jsonb NOT NULL,
	"moneda" text DEFAULT 'Bs' NOT NULL,
	"recojo_direccion" text NOT NULL,
	"recojo_horario" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pedido_items" (
	"tenant_id" text NOT NULL,
	"pedido_codigo" text NOT NULL,
	"producto_id" text NOT NULL,
	"nombre" text NOT NULL,
	"cantidad" integer NOT NULL,
	"precio_unitario_bs" numeric(12, 2) NOT NULL,
	"subtotal_bs" numeric(12, 2) NOT NULL,
	CONSTRAINT "pedido_items_tenant_id_pedido_codigo_producto_id_pk" PRIMARY KEY("tenant_id","pedido_codigo","producto_id"),
	CONSTRAINT "items_cantidad_positiva" CHECK ("pedido_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE TABLE "pedidos" (
	"tenant_id" text NOT NULL,
	"codigo" text NOT NULL,
	"numero" integer NOT NULL,
	"estado" text DEFAULT 'pendiente_pago' NOT NULL,
	"tipo_entrega" text NOT NULL,
	"zona" text,
	"subtotal_bs" numeric(12, 2) NOT NULL,
	"envio_bs" numeric(12, 2) NOT NULL,
	"total_bs" numeric(12, 2) NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedidos_tenant_id_codigo_pk" PRIMARY KEY("tenant_id","codigo"),
	CONSTRAINT "pedidos_tenant_numero" UNIQUE("tenant_id","numero"),
	CONSTRAINT "pedidos_estado_valido" CHECK ("pedidos"."estado" in ('pendiente_pago','por_validar','pagado','rechazado','cancelado')),
	CONSTRAINT "pedidos_entrega_valida" CHECK ("pedidos"."tipo_entrega" in ('recojo','delivery')),
	CONSTRAINT "pedidos_total_coherente" CHECK ("pedidos"."total_bs" = "pedidos"."subtotal_bs" + "pedidos"."envio_bs")
);
--> statement-breakpoint
CREATE TABLE "productos" (
	"tenant_id" text NOT NULL,
	"id" text NOT NULL,
	"nombre" text NOT NULL,
	"categoria" text NOT NULL,
	"marca" text NOT NULL,
	"descripcion" text NOT NULL,
	"precio_bs" numeric(12, 2) NOT NULL,
	"stock" integer NOT NULL,
	"precio_mayoreo_desde_unidades" integer NOT NULL,
	CONSTRAINT "productos_tenant_id_id_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "productos_stock_no_negativo" CHECK ("productos"."stock" >= 0),
	CONSTRAINT "productos_precio_positivo" CHECK ("productos"."precio_bs" >= 0)
);
--> statement-breakpoint
CREATE TABLE "zonas_envio" (
	"tenant_id" text NOT NULL,
	"id" text NOT NULL,
	"nombre" text NOT NULL,
	"costo_bs" numeric(12, 2) NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	CONSTRAINT "zonas_envio_tenant_id_id_pk" PRIMARY KEY("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "contadores_pedido" ADD CONSTRAINT "contadores_pedido_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedido_items" ADD CONSTRAINT "pedido_items_tenant_id_pedido_codigo_pedidos_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedido_items" ADD CONSTRAINT "pedido_items_tenant_id_producto_id_productos_tenant_id_id_fk" FOREIGN KEY ("tenant_id","producto_id") REFERENCES "public"."productos"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zonas_envio" ADD CONSTRAINT "zonas_envio_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;