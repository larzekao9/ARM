CREATE TABLE "accesos_soporte" (
	"id" uuid PRIMARY KEY NOT NULL,
	"admin_id" integer NOT NULL,
	"tenant_id" text NOT NULL,
	"motivo" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"cerrado_en" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "agente_config" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"nombre" text DEFAULT 'Asistente' NOT NULL,
	"trato" text DEFAULT 'usted' NOT NULL,
	"atiende" text DEFAULT 'siempre' NOT NULL,
	"indicaciones" text DEFAULT '' NOT NULL,
	"probado_en" timestamp with time zone,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agente_config_valido" CHECK ("agente_config"."trato" in ('usted','tu') and "agente_config"."atiende" in ('siempre','fuera_de_horario') and char_length("agente_config"."nombre") between 2 and 30 and char_length("agente_config"."indicaciones") <= 600)
);
--> statement-breakpoint
CREATE TABLE "auditoria_plataforma" (
	"id" serial PRIMARY KEY NOT NULL,
	"quien" text NOT NULL,
	"accion" text NOT NULL,
	"tenant_id" text,
	"detalle" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cobros_plataforma" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"monto_bs" numeric(10, 2) NOT NULL,
	"metodo" text NOT NULL,
	"referencia" text DEFAULT '' NOT NULL,
	"desde" date NOT NULL,
	"hasta" date NOT NULL,
	"idempotencia" uuid NOT NULL,
	"registrado_por" text NOT NULL,
	"anulado_en" timestamp with time zone,
	"anulado_motivo" text,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cobros_plataforma_validos" CHECK ("cobros_plataforma"."monto_bs" >= 0 and "cobros_plataforma"."hasta" > "cobros_plataforma"."desde" and "cobros_plataforma"."metodo" in ('qr','transferencia','efectivo','cortesia'))
);
--> statement-breakpoint
CREATE TABLE "cuentas_admin" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"nombre" text NOT NULL,
	"clave_hash" text NOT NULL,
	"debe_cambiar_clave" boolean DEFAULT true NOT NULL,
	"totp_cifrado" text,
	"totp_confirmado_en" timestamp with time zone,
	"totp_ultimo_paso" bigint DEFAULT 0 NOT NULL,
	"respaldos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sesion_version" integer DEFAULT 1 NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "enlaces_un_uso" (
	"id" serial PRIMARY KEY NOT NULL,
	"cuenta_id" integer NOT NULL,
	"tipo" text NOT NULL,
	"token_hash" text NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"usado_en" timestamp with time zone,
	"creado_por" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enlaces_un_uso_tipo_valido" CHECK ("enlaces_un_uso"."tipo" in ('invitacion','clave'))
);
--> statement-breakpoint
CREATE TABLE "intentos_acceso" (
	"clave" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "planes" (
	"id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"precio_bs" numeric(10, 2) NOT NULL,
	"max_productos" integer NOT NULL,
	"max_conversaciones" integer NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planes_valores_validos" CHECK ("planes"."precio_bs" >= 0 and "planes"."max_productos" between 1 and 5000 and "planes"."max_conversaciones" > 0)
);
--> statement-breakpoint
CREATE TABLE "suscripciones" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"plan_id" text NOT NULL,
	"servicio" text DEFAULT 'activo' NOT NULL,
	"motivo" text,
	"vence_en" date,
	"agente_encendido" boolean DEFAULT false NOT NULL,
	"credencial_version" integer DEFAULT 1 NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"version_enviada" bigint DEFAULT 0 NOT NULL,
	"proximo_envio_en" timestamp with time zone DEFAULT now() NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"ultimo_error" text,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suscripciones_servicio_valido" CHECK ("suscripciones"."servicio" in ('activo','suspendido'))
);
--> statement-breakpoint
ALTER TABLE "accesos_soporte" ADD CONSTRAINT "accesos_soporte_admin_id_cuentas_admin_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."cuentas_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accesos_soporte" ADD CONSTRAINT "accesos_soporte_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agente_config" ADD CONSTRAINT "agente_config_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_plataforma" ADD CONSTRAINT "cobros_plataforma_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_plataforma" ADD CONSTRAINT "cobros_plataforma_plan_id_planes_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."planes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enlaces_un_uso" ADD CONSTRAINT "enlaces_un_uso_cuenta_id_cuentas_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suscripciones" ADD CONSTRAINT "suscripciones_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suscripciones" ADD CONSTRAINT "suscripciones_plan_id_planes_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."planes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accesos_soporte_tenant" ON "accesos_soporte" USING btree ("tenant_id","creado");--> statement-breakpoint
CREATE INDEX "auditoria_plataforma_creado" ON "auditoria_plataforma" USING btree ("creado");--> statement-breakpoint
CREATE INDEX "auditoria_plataforma_tenant" ON "auditoria_plataforma" USING btree ("tenant_id","creado");--> statement-breakpoint
CREATE UNIQUE INDEX "cobros_plataforma_idempotencia" ON "cobros_plataforma" USING btree ("idempotencia");--> statement-breakpoint
CREATE INDEX "cobros_plataforma_tenant" ON "cobros_plataforma" USING btree ("tenant_id","creado");--> statement-breakpoint
CREATE UNIQUE INDEX "cuentas_admin_email_unico" ON "cuentas_admin" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "enlaces_un_uso_token" ON "enlaces_un_uso" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "intentos_acceso_clave" ON "intentos_acceso" USING btree ("clave","creado");

--> statement-breakpoint
INSERT INTO "planes" ("id","nombre","precio_bs","max_productos","max_conversaciones","orden") VALUES
  ('prueba','Prueba',0,100,50,1),('basico','Básico',199,500,300,2),('pro','Pro',499,5000,1000,3);
--> statement-breakpoint
INSERT INTO "suscripciones" ("tenant_id","plan_id","agente_encendido","version","version_enviada")
  SELECT n."tenant_id", CASE WHEN n."plan" IN ('basico','pro') THEN n."plan" ELSE 'prueba' END, true, 0, 0 FROM "negocios" n;
--> statement-breakpoint
INSERT INTO "agente_config" ("tenant_id") SELECT "tenant_id" FROM "negocios";
