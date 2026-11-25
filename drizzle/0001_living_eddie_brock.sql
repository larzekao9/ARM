CREATE TABLE "escalamientos" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"thread_id" text,
	"motivo" text NOT NULL,
	"resumen" text NOT NULL,
	"estado" text DEFAULT 'abierto' NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"atendido_en" timestamp with time zone,
	CONSTRAINT "escalamientos_motivo_valido" CHECK ("escalamientos"."motivo" in ('mayoreo','descuento','reclamo','pide_persona','otro')),
	CONSTRAINT "escalamientos_estado_valido" CHECK ("escalamientos"."estado" in ('abierto','atendido'))
);
--> statement-breakpoint
ALTER TABLE "escalamientos" ADD CONSTRAINT "escalamientos_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "escalamientos_un_abierto_por_cliente" ON "escalamientos" USING btree ("tenant_id","resource_id") WHERE "escalamientos"."estado" = 'abierto';--> statement-breakpoint
CREATE INDEX "escalamientos_tenant_estado" ON "escalamientos" USING btree ("tenant_id","estado");