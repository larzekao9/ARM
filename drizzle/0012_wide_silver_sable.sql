ALTER TABLE "pedidos" ADD COLUMN "pagado_en" timestamp with time zone;
--> statement-breakpoint
UPDATE "pedidos" p SET "pagado_en" = COALESCE((SELECT max(c."revisado_en") FROM "comprobantes" c WHERE c."tenant_id" = p."tenant_id" AND c."pedido_codigo" = p."codigo" AND c."estado" = 'aprobado'), p."creado") WHERE p."estado" = 'pagado' AND p."pagado_en" IS NULL;