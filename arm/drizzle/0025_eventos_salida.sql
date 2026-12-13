CREATE TABLE "destinos_eventos_arm" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"secreto" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eventos_salida" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"tipo" text NOT NULL,
	"pedido_codigo" text,
	"resource_id" text,
	"datos" jsonb NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"proximo_intento_en" timestamp with time zone DEFAULT now() NOT NULL,
	"ultimo_error" text,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"entregado_en" timestamp with time zone,
	CONSTRAINT "eventos_salida_estado_valido" CHECK ("eventos_salida"."estado" in ('pendiente','entregado','fallido'))
);
--> statement-breakpoint
ALTER TABLE "destinos_eventos_arm" ADD CONSTRAINT "destinos_eventos_arm_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_salida" ADD CONSTRAINT "eventos_salida_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eventos_salida_cola" ON "eventos_salida" USING btree ("estado","proximo_intento_en");--> statement-breakpoint
CREATE INDEX "eventos_salida_tenant" ON "eventos_salida" USING btree ("tenant_id","estado","creado");