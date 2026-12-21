CREATE TABLE "oferta_categorias" (
	"tenant_id" text NOT NULL,
	"oferta_id" integer NOT NULL,
	"categoria_id" integer NOT NULL,
	CONSTRAINT "oferta_categorias_tenant_id_oferta_id_categoria_id_pk" PRIMARY KEY("tenant_id","oferta_id","categoria_id")
);
--> statement-breakpoint
CREATE TABLE "oferta_productos" (
	"tenant_id" text NOT NULL,
	"oferta_id" integer NOT NULL,
	"producto_id" text NOT NULL,
	CONSTRAINT "oferta_productos_tenant_id_oferta_id_producto_id_pk" PRIMARY KEY("tenant_id","oferta_id","producto_id")
);
--> statement-breakpoint
CREATE TABLE "ofertas" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"nombre" text NOT NULL,
	"descripcion" text,
	"tipo" text NOT NULL,
	"valor" numeric(12, 2),
	"lleva" integer,
	"paga" integer,
	"alcance" text NOT NULL,
	"desde_unidades" integer DEFAULT 1 NOT NULL,
	"inicia" timestamp with time zone NOT NULL,
	"termina" timestamp with time zone,
	"activa" boolean DEFAULT true NOT NULL,
	"creado_por" text DEFAULT 'sistema' NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ofertas_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "ofertas_tipo_valido" CHECK ("ofertas"."tipo" in ('porcentaje','monto','precio_especial','lleva_paga')),
	CONSTRAINT "ofertas_alcance_valido" CHECK ("ofertas"."alcance" in ('producto','categoria','tienda')),
	CONSTRAINT "ofertas_porcentaje_rango" CHECK ("ofertas"."tipo" <> 'porcentaje' or ("ofertas"."valor" is not null and "ofertas"."valor" >= 1 and "ofertas"."valor" <= 90)),
	CONSTRAINT "ofertas_valor_positivo" CHECK ("ofertas"."tipo" not in ('monto','precio_especial') or ("ofertas"."valor" is not null and "ofertas"."valor" > 0)),
	CONSTRAINT "ofertas_lleva_paga_valido" CHECK ("ofertas"."tipo" <> 'lleva_paga' or ("ofertas"."lleva" is not null and "ofertas"."paga" is not null and "ofertas"."paga" >= 1 and "ofertas"."lleva" > "ofertas"."paga")),
	CONSTRAINT "ofertas_desde_unidades_positivo" CHECK ("ofertas"."desde_unidades" >= 1),
	CONSTRAINT "ofertas_fechas_validas" CHECK ("ofertas"."termina" is null or "ofertas"."termina" >= "ofertas"."inicia")
);
--> statement-breakpoint
ALTER TABLE "cotizacion_lineas" ADD COLUMN "precio_lista_bs" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "cotizacion_lineas" ADD COLUMN "descuento_bs" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cotizacion_lineas" ADD COLUMN "oferta_id" integer;--> statement-breakpoint
ALTER TABLE "cotizacion_lineas" ADD COLUMN "oferta_nombre" text;--> statement-breakpoint
ALTER TABLE "pedido_items" ADD COLUMN "precio_lista_bs" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "pedido_items" ADD COLUMN "descuento_bs" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pedido_items" ADD COLUMN "oferta_id" integer;--> statement-breakpoint
ALTER TABLE "pedido_items" ADD COLUMN "oferta_nombre" text;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "descuento_bs" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "venta_items" ADD COLUMN "precio_lista_bs" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "venta_items" ADD COLUMN "descuento_bs" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "venta_items" ADD COLUMN "oferta_id" integer;--> statement-breakpoint
ALTER TABLE "venta_items" ADD COLUMN "oferta_nombre" text;--> statement-breakpoint
ALTER TABLE "oferta_categorias" ADD CONSTRAINT "oferta_categorias_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oferta_categorias" ADD CONSTRAINT "oferta_categorias_oferta_fk" FOREIGN KEY ("tenant_id","oferta_id") REFERENCES "public"."ofertas"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oferta_productos" ADD CONSTRAINT "oferta_productos_oferta_fk" FOREIGN KEY ("tenant_id","oferta_id") REFERENCES "public"."ofertas"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oferta_productos" ADD CONSTRAINT "oferta_productos_producto_fk" FOREIGN KEY ("tenant_id","producto_id") REFERENCES "public"."productos"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ofertas_tenant_vigencia" ON "ofertas" USING btree ("tenant_id","activa","inicia","termina");