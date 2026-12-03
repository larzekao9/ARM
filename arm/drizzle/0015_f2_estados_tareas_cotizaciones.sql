-- F2: Tres carriles separados en pedidos, historial_pedido, tareas_humanas (evolución de escalamientos),
-- cotizaciones_envio (delivery cotizado) y eventos_arm (outbox ARM -> Nova).

-- 1. Pedidos: separar carriles pedido_estado y pago_estado, y ampliar entrega_estado con por_cotizar / cotizado
ALTER TABLE "pedidos" ADD COLUMN "pedido_estado" text DEFAULT 'creado' NOT NULL;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "pago_estado" text DEFAULT 'pendiente' NOT NULL;--> statement-breakpoint
UPDATE "pedidos" SET
  "pedido_estado" = CASE
    WHEN "estado" = 'cancelado' THEN 'cancelado'
    WHEN "estado" = 'pagado' AND "entrega_estado" = 'entregado' THEN 'completado'
    WHEN "estado" = 'pagado' THEN 'confirmado'
    ELSE 'creado'
  END,
  "pago_estado" = CASE
    WHEN "estado" = 'pagado' THEN 'pagado'
    WHEN "estado" = 'por_validar' THEN 'por_validar'
    WHEN "estado" = 'rechazado' THEN 'rechazado'
    ELSE 'pendiente'
  END;--> statement-breakpoint
ALTER TABLE "pedidos" DROP CONSTRAINT IF EXISTS "pedidos_entrega_estado_valido";--> statement-breakpoint
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_entrega_estado_valido" CHECK ("pedidos"."entrega_estado" in ('por_cotizar','cotizado','por_preparar','preparando','listo_para_recoger','en_camino','entregado'));--> statement-breakpoint
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_pedido_estado_valido" CHECK ("pedidos"."pedido_estado" in ('creado','confirmado','completado','cancelado'));--> statement-breakpoint
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_pago_estado_valido" CHECK ("pedidos"."pago_estado" in ('pendiente','por_validar','pagado','rechazado','reembolsado'));--> statement-breakpoint

-- 2. Historial de cambios de estado de pedidos
CREATE TABLE "historial_pedido" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"pedido_codigo" text NOT NULL,
	"carril" text NOT NULL,
	"estado_anterior" text,
	"estado_nuevo" text NOT NULL,
	"usuario" text DEFAULT 'sistema' NOT NULL,
	"nota" text,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "historial_carril_valido" CHECK ("historial_pedido"."carril" in ('pedido','pago','envio'))
);--> statement-breakpoint
ALTER TABLE "historial_pedido" ADD CONSTRAINT "historial_pedido_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historial_pedido" ADD CONSTRAINT "historial_pedido_tenant_id_pedido_codigo_pedidos_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "historial_pedido_tenant_codigo" ON "historial_pedido" USING btree ("tenant_id","pedido_codigo","creado");--> statement-breakpoint

-- 3. Evolución de escalamientos -> tareas_humanas (conserva todos los datos previos)
ALTER TABLE "escalamientos" RENAME TO "tareas_humanas";--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD COLUMN "pedido_codigo" text;--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD COLUMN "silencia_agente" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD COLUMN "atendido_por" text;--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP CONSTRAINT IF EXISTS "escalamientos_motivo_valido";--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP CONSTRAINT IF EXISTS "escalamientos_estado_valido";--> statement-breakpoint
DROP INDEX IF EXISTS "escalamientos_un_abierto_por_cliente";--> statement-breakpoint
DROP INDEX IF EXISTS "escalamientos_tenant_estado";--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD CONSTRAINT "tareas_humanas_motivo_valido" CHECK ("tareas_humanas"."motivo" in ('validar_pago','cotizar_delivery','mayoreo','descuento','reclamo','devolucion','confirmar_cita','pide_persona','otro'));--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD CONSTRAINT "tareas_humanas_estado_valido" CHECK ("tareas_humanas"."estado" in ('abierto','atendido'));--> statement-breakpoint
CREATE UNIQUE INDEX "tareas_humanas_un_silencio_abierto_por_cliente" ON "tareas_humanas" USING btree ("tenant_id","resource_id") WHERE "tareas_humanas"."estado" = 'abierto' and "tareas_humanas"."silencia_agente" = true;--> statement-breakpoint
CREATE INDEX "tareas_humanas_tenant_estado" ON "tareas_humanas" USING btree ("tenant_id","estado");--> statement-breakpoint
CREATE INDEX "tareas_humanas_tenant_pedido" ON "tareas_humanas" USING btree ("tenant_id","pedido_codigo");--> statement-breakpoint

-- 4. Cotizaciones de envío (delivery externo cotizado por una persona)
CREATE TABLE "cotizaciones_envio" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"pedido_codigo" text NOT NULL,
	"direccion" text,
	"transportista" text,
	"costo_cliente_bs" numeric(12, 2),
	"costo_real_bs" numeric(12, 2),
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"cotizado_por" text,
	"cotizado_en" timestamp with time zone,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cotizaciones_estado_valido" CHECK ("cotizaciones_envio"."estado" in ('pendiente','cotizada','cancelada'))
);--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD CONSTRAINT "cotizaciones_envio_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD CONSTRAINT "cotizaciones_envio_tenant_id_pedido_codigo_pedidos_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cotizaciones_tenant_estado" ON "cotizaciones_envio" USING btree ("tenant_id","estado");--> statement-breakpoint
CREATE INDEX "cotizaciones_tenant_pedido" ON "cotizaciones_envio" USING btree ("tenant_id","pedido_codigo");--> statement-breakpoint

-- 5. Eventos del ARM hacia Nova (outbox)
CREATE TABLE "eventos_arm" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"tipo" text NOT NULL,
	"resource_id" text,
	"pedido_codigo" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"procesado_en" timestamp with time zone,
	CONSTRAINT "eventos_arm_tipo_valido" CHECK ("eventos_arm"."tipo" in ('envio_cotizado','pago_aprobado','pago_rechazado','pedido_en_camino','pedido_listo_para_recoger','pedido_entregado','cita_confirmada','devolucion_aprobada'))
);--> statement-breakpoint
ALTER TABLE "eventos_arm" ADD CONSTRAINT "eventos_arm_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eventos_arm_tenant_tipo" ON "eventos_arm" USING btree ("tenant_id","tipo","creado");
