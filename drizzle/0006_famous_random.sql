CREATE TABLE "citas" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"pedido_codigo" text,
	"tipo" text NOT NULL,
	"fecha" text NOT NULL,
	"hora" text NOT NULL,
	"estado" text DEFAULT 'por_confirmar' NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "citas_tipo_valido" CHECK ("citas"."tipo" in ('visita','recojo')),
	CONSTRAINT "citas_estado_valido" CHECK ("citas"."estado" in ('por_confirmar','confirmada','cancelada'))
);
--> statement-breakpoint
ALTER TABLE "citas" ADD CONSTRAINT "citas_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "citas_tenant_fecha" ON "citas" USING btree ("tenant_id","fecha","estado");