CREATE TABLE "cotizacion_lineas" (
	"tenant_id" text NOT NULL,
	"quote_id" text NOT NULL,
	"version" integer NOT NULL,
	"producto_id" text NOT NULL,
	"nombre" text NOT NULL,
	"cantidad" integer NOT NULL,
	"precio_unitario_bs" numeric(12, 2) NOT NULL,
	"subtotal_bs" numeric(12, 2) NOT NULL,
	CONSTRAINT "cotizacion_lineas_tenant_id_quote_id_version_producto_id_pk" PRIMARY KEY("tenant_id","quote_id","version","producto_id"),
	CONSTRAINT "cotizacion_lineas_cantidad_positiva" CHECK ("cotizacion_lineas"."cantidad" > 0)
);
--> statement-breakpoint
CREATE TABLE "cotizaciones_carrito" (
	"tenant_id" text NOT NULL,
	"quote_id" text NOT NULL,
	"version" integer NOT NULL,
	"resource_id" text NOT NULL,
	"huella" text NOT NULL,
	"estado" text DEFAULT 'emitida' NOT NULL,
	"tipo_entrega" text NOT NULL,
	"delivery_externo" boolean DEFAULT false NOT NULL,
	"moneda" text NOT NULL,
	"subtotal_bs" numeric(12, 2) NOT NULL,
	"envio_bs" numeric(12, 2),
	"envio_por_cotizar" boolean NOT NULL,
	"total_bs" numeric(12, 2) NOT NULL,
	"vigente_hasta" timestamp with time zone NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"consumida_en" timestamp with time zone,
	CONSTRAINT "cotizaciones_carrito_tenant_id_quote_id_version_pk" PRIMARY KEY("tenant_id","quote_id","version"),
	CONSTRAINT "cotizaciones_carrito_estado_valido" CHECK ("cotizaciones_carrito"."estado" in ('emitida','consumida','reemplazada')),
	CONSTRAINT "cotizaciones_carrito_entrega_valida" CHECK ("cotizaciones_carrito"."tipo_entrega" in ('recojo','delivery')),
	CONSTRAINT "cotizaciones_carrito_version_positiva" CHECK ("cotizaciones_carrito"."version" > 0),
	CONSTRAINT "cotizaciones_carrito_envio_coherente" CHECK (("cotizaciones_carrito"."envio_por_cotizar" and "cotizaciones_carrito"."envio_bs" is null) or (not "cotizaciones_carrito"."envio_por_cotizar" and "cotizaciones_carrito"."envio_bs" is not null)),
	CONSTRAINT "cotizaciones_carrito_total_coherente" CHECK ("cotizaciones_carrito"."total_bs" = "cotizaciones_carrito"."subtotal_bs" + coalesce("cotizaciones_carrito"."envio_bs", 0)),
	CONSTRAINT "cotizaciones_carrito_consumo_coherente" CHECK (("cotizaciones_carrito"."estado" = 'consumida') = ("cotizaciones_carrito"."consumida_en" is not null))
);
--> statement-breakpoint
ALTER TABLE "credenciales_api_arm" ADD COLUMN "exigir_cotizacion" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "cotizacion_id" text;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "cotizacion_version" integer;--> statement-breakpoint
ALTER TABLE "cotizacion_lineas" ADD CONSTRAINT "cotizacion_lineas_tenant_id_quote_id_version_cotizaciones_carrito_tenant_id_quote_id_version_fk" FOREIGN KEY ("tenant_id","quote_id","version") REFERENCES "public"."cotizaciones_carrito"("tenant_id","quote_id","version") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizaciones_carrito" ADD CONSTRAINT "cotizaciones_carrito_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cotizaciones_carrito_una_emitida" ON "cotizaciones_carrito" USING btree ("tenant_id","resource_id") WHERE "cotizaciones_carrito"."estado" = 'emitida';--> statement-breakpoint
CREATE INDEX "cotizaciones_carrito_cliente" ON "cotizaciones_carrito" USING btree ("tenant_id","resource_id","creado");--> statement-breakpoint
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_cotizacion_fk" FOREIGN KEY ("tenant_id","cotizacion_id","cotizacion_version") REFERENCES "public"."cotizaciones_carrito"("tenant_id","quote_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pedidos_una_por_cotizacion" ON "pedidos" USING btree ("tenant_id","cotizacion_id","cotizacion_version") WHERE "pedidos"."cotizacion_id" is not null;--> statement-breakpoint
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_cotizacion_completa" CHECK (("pedidos"."cotizacion_id" is null) = ("pedidos"."cotizacion_version" is null));--> statement-breakpoint
-- ARM #5: el snapshot aceptado es inmutable. Solo cambia el estado (desde 'emitida') y consumida_en.
CREATE FUNCTION "cotizaciones_carrito_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.quote_id, NEW.version, NEW.resource_id, NEW.huella, NEW.tipo_entrega, NEW.delivery_externo,
      NEW.moneda, NEW.subtotal_bs, NEW.envio_bs, NEW.envio_por_cotizar, NEW.total_bs, NEW.vigente_hasta, NEW.creado)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.quote_id, OLD.version, OLD.resource_id, OLD.huella, OLD.tipo_entrega, OLD.delivery_externo,
      OLD.moneda, OLD.subtotal_bs, OLD.envio_bs, OLD.envio_por_cotizar, OLD.total_bs, OLD.vigente_hasta, OLD.creado) THEN
    RAISE EXCEPTION 'cotizacion inmutable' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.estado IS DISTINCT FROM OLD.estado AND OLD.estado <> 'emitida' THEN
    RAISE EXCEPTION 'cotizacion ya cerrada' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "cotizaciones_carrito_inmutable" BEFORE UPDATE ON "cotizaciones_carrito"
  FOR EACH ROW EXECUTE FUNCTION "cotizaciones_carrito_inmutable"();--> statement-breakpoint
CREATE FUNCTION "cotizacion_lineas_inmutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'lineas de cotizacion inmutables' USING ERRCODE = 'P0001';
END $$;--> statement-breakpoint
CREATE TRIGGER "cotizacion_lineas_inmutable" BEFORE UPDATE ON "cotizacion_lineas"
  FOR EACH ROW EXECUTE FUNCTION "cotizacion_lineas_inmutable"();
