-- Quita del ARM todo lo que existía solo para el agente: la cola de eventos, el uso del modelo
-- y las columnas/motivos de tareas humanas que silenciaban al agente.
DROP TABLE IF EXISTS "eventos_arm";--> statement-breakpoint
DROP TABLE IF EXISTS "uso_modelo";--> statement-breakpoint
DELETE FROM "tareas_humanas" WHERE "motivo" NOT IN ('validar_pago','cotizar_delivery','devolucion','confirmar_cita','pedir_delivery');--> statement-breakpoint
DROP INDEX IF EXISTS "tareas_humanas_un_silencio_abierto_por_cliente";--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP COLUMN IF EXISTS "silencia_agente";--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP COLUMN IF EXISTS "thread_id";--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP CONSTRAINT IF EXISTS "tareas_humanas_motivo_valido";--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD CONSTRAINT "tareas_humanas_motivo_valido" CHECK ("tareas_humanas"."motivo" in ('validar_pago','cotizar_delivery','devolucion','confirmar_cita','pedir_delivery'));
