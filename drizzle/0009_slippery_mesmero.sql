CREATE TABLE "movimientos_stock" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"producto_id" text NOT NULL,
	"tipo" text NOT NULL,
	"cantidad" integer NOT NULL,
	"stock_despues" integer NOT NULL,
	"referencia" text,
	"motivo" text,
	"usuario" text DEFAULT 'sistema' NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "movimientos_tipo_valido" CHECK ("movimientos_stock"."tipo" in ('reserva','liberacion','entrada','salida','ajuste','carga'))
);
--> statement-breakpoint
ALTER TABLE "productos" ADD COLUMN "activo" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "movimientos_tenant_producto" ON "movimientos_stock" USING btree ("tenant_id","producto_id","creado");