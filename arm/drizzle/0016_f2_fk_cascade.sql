-- Asegurar ON DELETE CASCADE desde negocios hacia las tablas de F2 (y tareas_humanas)
-- para que la limpieza de negocios de prueba en los tests nunca falle por FK.
ALTER TABLE "historial_pedido" DROP CONSTRAINT IF EXISTS "historial_pedido_tenant_id_negocios_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "historial_pedido" ADD CONSTRAINT "historial_pedido_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" DROP CONSTRAINT IF EXISTS "cotizaciones_envio_tenant_id_negocios_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD CONSTRAINT "cotizaciones_envio_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_arm" DROP CONSTRAINT IF EXISTS "eventos_arm_tenant_id_negocios_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "eventos_arm" ADD CONSTRAINT "eventos_arm_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP CONSTRAINT IF EXISTS "escalamientos_tenant_id_negocios_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP CONSTRAINT IF EXISTS "tareas_humanas_tenant_id_negocios_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD CONSTRAINT "tareas_humanas_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;
