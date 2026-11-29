-- El rol «vendedor» desaparece: solo existen dueño y administrador. Se borran las cuentas de vendedor que hubiera.
DELETE FROM "cuentas" WHERE "rol" = 'vendedor';--> statement-breakpoint
ALTER TABLE "cuentas" DROP CONSTRAINT "cuentas_rol_valido";--> statement-breakpoint
ALTER TABLE "cuentas" ADD CONSTRAINT "cuentas_rol_valido" CHECK ("cuentas"."rol" in ('dueno','admin'));