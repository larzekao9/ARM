CREATE TABLE "tienda_slugs" (
	"slug" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "tienda_slug" text;--> statement-breakpoint
ALTER TABLE "negocios" ADD COLUMN "tienda_activa" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tienda_slugs" ADD CONSTRAINT "tienda_slugs_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tienda_slugs_tenant" ON "tienda_slugs" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "negocios_tienda_slug" ON "negocios" USING btree ("tienda_slug") WHERE "negocios"."tienda_slug" is not null;--> statement-breakpoint
ALTER TABLE "negocios" ADD CONSTRAINT "negocios_tienda_slug_valido" CHECK ("negocios"."tienda_slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$');