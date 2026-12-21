ALTER TABLE "cotizaciones_envio" DROP CONSTRAINT "cotizaciones_estado_valido";--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD COLUMN "nota_tienda" text;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD COLUMN "tiempo_estimado" text;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD CONSTRAINT "cotizaciones_estado_valido" CHECK ("cotizaciones_envio"."estado" in ('pendiente_datos','pendiente','cotizada','por_pagar','por_validar','aceptada','pedida','cancelada','rechazada'));