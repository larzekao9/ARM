CREATE TABLE "contadores_venta" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"ultimo" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "venta_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"venta_codigo" text NOT NULL,
	"producto_id" text NOT NULL,
	"nombre" text NOT NULL,
	"cantidad" integer NOT NULL,
	"precio_unitario_bs" numeric(12, 2) NOT NULL,
	"subtotal_bs" numeric(12, 2) NOT NULL,
	CONSTRAINT "venta_items_cantidad_positiva" CHECK ("venta_items"."cantidad" > 0)
);
--> statement-breakpoint
CREATE TABLE "ventas" (
	"tenant_id" text NOT NULL,
	"codigo" text NOT NULL,
	"numero" integer NOT NULL,
	"origen" text NOT NULL,
	"pedido_codigo" text,
	"resource_id" text,
	"metodo_pago" text DEFAULT 'efectivo' NOT NULL,
	"subtotal_bs" numeric(12, 2) NOT NULL,
	"descuento_bs" numeric(12, 2) DEFAULT 0 NOT NULL,
	"motivo_descuento" text,
	"total_bs" numeric(12, 2) NOT NULL,
	"estado" text DEFAULT 'completada' NOT NULL,
	"motivo_anulacion" text,
	"anulada_por" text,
	"anulada_en" timestamp with time zone,
	"registrado_por" text DEFAULT 'sistema' NOT NULL,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ventas_tenant_id_codigo_pk" PRIMARY KEY("tenant_id","codigo"),
	CONSTRAINT "ventas_tenant_numero" UNIQUE("tenant_id","numero"),
	CONSTRAINT "ventas_origen_valido" CHECK ("ventas"."origen" in ('mostrador','pedido')),
	CONSTRAINT "ventas_metodo_pago_valido" CHECK ("ventas"."metodo_pago" in ('efectivo','qr','transferencia')),
	CONSTRAINT "ventas_estado_valido" CHECK ("ventas"."estado" in ('completada','anulada')),
	CONSTRAINT "ventas_descuento_valido" CHECK ("ventas"."descuento_bs" >= 0 and "ventas"."descuento_bs" <= "ventas"."subtotal_bs"),
	CONSTRAINT "ventas_total_coherente" CHECK ("ventas"."total_bs" = "ventas"."subtotal_bs" - "ventas"."descuento_bs" and "ventas"."total_bs" >= 0)
);
--> statement-breakpoint
ALTER TABLE "contadores_venta" ADD CONSTRAINT "contadores_venta_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_items" ADD CONSTRAINT "venta_items_tenant_id_venta_codigo_ventas_tenant_id_codigo_fk" FOREIGN KEY ("tenant_id","venta_codigo") REFERENCES "public"."ventas"("tenant_id","codigo") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venta_items_venta" ON "venta_items" USING btree ("tenant_id","venta_codigo");--> statement-breakpoint
CREATE UNIQUE INDEX "ventas_tenant_pedido_unico" ON "ventas" USING btree ("tenant_id","pedido_codigo") WHERE "ventas"."pedido_codigo" is not null;--> statement-breakpoint
CREATE INDEX "ventas_tenant_fecha" ON "ventas" USING btree ("tenant_id","fecha");

--> statement-breakpoint
WITH pagados AS (
  SELECT
    p.tenant_id,
    p.codigo AS pedido_codigo,
    p.resource_id,
    p.subtotal_bs,
    p.total_bs,
    COALESCE(p.pagado_en, p.creado) AS fecha,
    ROW_NUMBER() OVER (PARTITION BY p.tenant_id ORDER BY COALESCE(p.pagado_en, p.creado), p.numero) AS numero
  FROM "pedidos" p
  WHERE p.pago_estado IN ('pagado', 'reembolsado')
    AND p.pedido_estado <> 'cancelado'
)
INSERT INTO "ventas" (
  "tenant_id", "codigo", "numero", "origen", "pedido_codigo", "resource_id",
  "metodo_pago", "subtotal_bs", "descuento_bs", "total_bs", "estado", "registrado_por", "fecha"
)
SELECT
  tenant_id,
  'V-' || LPAD(numero::text, 4, '0'),
  numero,
  'pedido',
  pedido_codigo,
  COALESCE(resource_id, 'mostrador'),
  'transferencia',
  total_bs,
  0,
  total_bs,
  'completada',
  'migracion-0023',
  fecha
FROM pagados
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "venta_items" (
  "tenant_id", "venta_codigo", "producto_id", "nombre", "cantidad", "precio_unitario_bs", "subtotal_bs"
)
SELECT
  v.tenant_id,
  v.codigo,
  pi.producto_id,
  pi.nombre,
  pi.cantidad,
  pi.precio_unitario_bs,
  pi.subtotal_bs
FROM "ventas" v
JOIN "pedido_items" pi
  ON pi.tenant_id = v.tenant_id AND pi.pedido_codigo = v.pedido_codigo
WHERE v.origen = 'pedido';
--> statement-breakpoint
INSERT INTO "contadores_venta" ("tenant_id", "ultimo")
SELECT tenant_id, MAX(numero)
FROM "ventas"
GROUP BY tenant_id
ON CONFLICT ("tenant_id") DO UPDATE SET "ultimo" = GREATEST("contadores_venta"."ultimo", EXCLUDED."ultimo");
