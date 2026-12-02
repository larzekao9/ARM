CREATE TABLE "categorias" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"nombre" text NOT NULL,
	"slug" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categorias_tenant_slug" UNIQUE("tenant_id","slug")
);
--> statement-breakpoint
ALTER TABLE "productos" ADD COLUMN "categoria_id" integer;--> statement-breakpoint
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO "categorias" ("tenant_id","nombre","slug")
SELECT "tenant_id", min(btrim("categoria")), lower(translate(regexp_replace(btrim("categoria"),'\s+',' ','g'),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN'))
FROM "productos" GROUP BY 1, 3;--> statement-breakpoint
UPDATE "productos" p SET "categoria_id" = c."id" FROM "categorias" c
WHERE c."tenant_id" = p."tenant_id" AND c."slug" = lower(translate(regexp_replace(btrim(p."categoria"),'\s+',' ','g'),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN'));--> statement-breakpoint
ALTER TABLE "productos" ALTER COLUMN "categoria_id" SET NOT NULL;
