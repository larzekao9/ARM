CREATE TABLE "catalogo_borrador" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"documento_id" integer,
	"nombre" text NOT NULL,
	"categoria" text DEFAULT 'general' NOT NULL,
	"marca" text DEFAULT '' NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	"precio_bs" numeric(12, 2),
	"stock" integer,
	"mayoreo_desde_unidades" integer,
	"avisos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "borrador_estado_valido" CHECK ("catalogo_borrador"."estado" in ('pendiente','descartado','publicado'))
);
--> statement-breakpoint
CREATE TABLE "cuentas" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"email" text NOT NULL,
	"clave_hash" text NOT NULL,
	"nombre" text NOT NULL,
	"rol" text DEFAULT 'dueno' NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cuentas_rol_valido" CHECK ("cuentas"."rol" in ('dueno','admin'))
);
--> statement-breakpoint
CREATE TABLE "documentos" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"nombre" text NOT NULL,
	"tipo" text NOT NULL,
	"ref" text NOT NULL,
	"estado" text DEFAULT 'procesado' NOT NULL,
	"resumen" text,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "negocios" ALTER COLUMN "recojo_direccion" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "negocios" ALTER COLUMN "recojo_horario" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "estado" text DEFAULT 'borrador' NOT NULL;--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "plan" text DEFAULT 'prueba' NOT NULL;--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "ubicacion" jsonb;--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "horario" jsonb;--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "onboarding" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "creado" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "catalogo_borrador" ADD CONSTRAINT "catalogo_borrador_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuentas" ADD CONSTRAINT "cuentas_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "borrador_tenant_estado" ON "catalogo_borrador" USING btree ("tenant_id","estado");--> statement-breakpoint
CREATE UNIQUE INDEX "cuentas_email_unico" ON "cuentas" USING btree ("email");--> statement-breakpoint
CREATE INDEX "documentos_tenant" ON "documentos" USING btree ("tenant_id");