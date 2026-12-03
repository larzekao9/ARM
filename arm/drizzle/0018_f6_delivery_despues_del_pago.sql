-- F6: el delivery es de una empresa externa y se ve DESPUÉS de pagar el pedido.
-- cotizaciones_envio guarda los datos del cliente (teléfono, nota, ubicación), quién paga el envío y las etapas nuevas;
-- comprobantes distingue el pago del pedido del pago del envío; tareas_humanas suma `pedir_delivery`.

ALTER TABLE "cotizaciones_envio" ADD COLUMN "telefono" text;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD COLUMN "nota" text;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD COLUMN "ubicacion" text;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD COLUMN "modalidad_pago" text;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD COLUMN "aceptada_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD COLUMN "pedida_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" DROP CONSTRAINT "cotizaciones_estado_valido";--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD CONSTRAINT "cotizaciones_estado_valido" CHECK ("cotizaciones_envio"."estado" in ('pendiente_datos','pendiente','cotizada','por_pagar','por_validar','aceptada','pedida','cancelada'));--> statement-breakpoint
ALTER TABLE "cotizaciones_envio" ADD CONSTRAINT "cotizaciones_modalidad_valida" CHECK ("cotizaciones_envio"."modalidad_pago" is null or "cotizaciones_envio"."modalidad_pago" in ('directo','tienda'));--> statement-breakpoint

ALTER TABLE "comprobantes" ADD COLUMN "concepto" text DEFAULT 'pedido' NOT NULL;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_concepto_valido" CHECK ("comprobantes"."concepto" in ('pedido','envio'));--> statement-breakpoint

ALTER TABLE "tareas_humanas" DROP CONSTRAINT "tareas_humanas_motivo_valido";--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD CONSTRAINT "tareas_humanas_motivo_valido" CHECK ("tareas_humanas"."motivo" in ('validar_pago','cotizar_delivery','mayoreo','descuento','reclamo','devolucion','confirmar_cita','pide_persona','pedir_delivery','otro'));
