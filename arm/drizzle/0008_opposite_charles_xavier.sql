ALTER TABLE "cuentas" DROP CONSTRAINT "cuentas_rol_valido";--> statement-breakpoint
ALTER TABLE "cuentas" ADD CONSTRAINT "cuentas_rol_valido" CHECK ("cuentas"."rol" in ('dueno','admin','vendedor'));