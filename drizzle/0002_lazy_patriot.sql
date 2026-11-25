CREATE TABLE "auditoria" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"quien" text NOT NULL,
	"accion" text NOT NULL,
	"entidad" text NOT NULL,
	"entidad_id" text NOT NULL,
	"detalle" jsonb,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comprobantes" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"pedido_codigo" text NOT NULL,
	"resource_id" text NOT NULL,
	"imagen_ref" text NOT NULL,
	"imagen_mime" text NOT NULL,
	"monto_bs" numeric(12, 2),
	"fecha_operacion" text,
	"nro_operacion" text,
	"destinatario" text,
	"extraido" jsonb,
	"validaciones" jsonb NOT NULL,
	"estado" text DEFAULT 'por_validar' NOT NULL,
	"motivo_rechazo" text,
	"revisado_por" text,
	"revisado_en" timestamp with time zone,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comprobantes_estado_valido" CHECK ("comprobantes"."estado" in ('por_validar','aprobado','rechazado'))
);
--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "resource_id" text;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_tenant_id_pedido_codigo_pedidos_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auditoria_tenant_creado" ON "auditoria" USING btree ("tenant_id","creado");--> statement-breakpoint
CREATE UNIQUE INDEX "comprobantes_operacion_aprobada_unica" ON "comprobantes" USING btree ("tenant_id","nro_operacion") WHERE "comprobantes"."estado" = 'aprobado' and "comprobantes"."nro_operacion" is not null;--> statement-breakpoint
CREATE INDEX "comprobantes_tenant_estado" ON "comprobantes" USING btree ("tenant_id","estado");