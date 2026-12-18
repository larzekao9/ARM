ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
CREATE TABLE "imagenes_comprobante" (
    "tenant_id" text NOT NULL,
    "comprobante_id" integer NOT NULL,
    "contenido_base64" text NOT NULL,
    CONSTRAINT "imagenes_comprobante_tenant_id_comprobante_id_pk" PRIMARY KEY("tenant_id","comprobante_id"),
    CONSTRAINT "imagenes_comprobante_tamano" CHECK (length("imagenes_comprobante"."contenido_base64") between 1 and 11184812)
);--> statement-breakpoint
ALTER TABLE "imagenes_comprobante" ADD CONSTRAINT "imagenes_comprobante_comprobante_tenant_fk" FOREIGN KEY ("tenant_id","comprobante_id") REFERENCES "public"."comprobantes"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
