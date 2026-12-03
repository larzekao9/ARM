CREATE TABLE "fragmentos" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"fuente_id" integer NOT NULL,
	"orden" integer NOT NULL,
	"texto" text NOT NULL,
	"embedding" jsonb,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fuentes_conocimiento" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"titulo" text NOT NULL,
	"tipo" text DEFAULT 'texto' NOT NULL,
	"documento_id" integer,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fuentes_estado_valido" CHECK ("fuentes_conocimiento"."estado" in ('borrador','publicado'))
);
--> statement-breakpoint
ALTER TABLE "fragmentos" ADD CONSTRAINT "fragmentos_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fragmentos" ADD CONSTRAINT "fragmentos_fuente_id_fuentes_conocimiento_id_fk" FOREIGN KEY ("fuente_id") REFERENCES "public"."fuentes_conocimiento"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fuentes_conocimiento" ADD CONSTRAINT "fuentes_conocimiento_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fragmentos_tenant_fuente" ON "fragmentos" USING btree ("tenant_id","fuente_id");--> statement-breakpoint
CREATE INDEX "fuentes_tenant_estado" ON "fuentes_conocimiento" USING btree ("tenant_id","estado");