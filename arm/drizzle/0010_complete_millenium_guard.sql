CREATE TABLE "clientes" (
	"tenant_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"nombre" text,
	"direccion" text,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clientes_tenant_id_resource_id_pk" PRIMARY KEY("tenant_id","resource_id")
);
--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "entrega_estado" text DEFAULT 'por_preparar' NOT NULL;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "direccion" text;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "entregado_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_entrega_estado_valido" CHECK ("pedidos"."entrega_estado" in ('por_preparar','preparando','listo_para_recoger','en_camino','entregado'));