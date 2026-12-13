CREATE TABLE "credenciales_api_arm" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"nombre" text NOT NULL,
	"prefijo" text NOT NULL,
	"clave_hash" text NOT NULL,
	"alcance" text DEFAULT 'agente_v1' NOT NULL,
	"limite_por_minuto" integer DEFAULT 120 NOT NULL,
	"revocada_en" timestamp with time zone,
	"ultimo_uso_en" timestamp with time zone,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credenciales_api_arm_limite_positivo" CHECK ("credenciales_api_arm"."limite_por_minuto" > 0)
);
--> statement-breakpoint
CREATE TABLE "idempotencia_arm" (
	"tenant_id" text NOT NULL,
	"clave" text NOT NULL,
	"operacion" text NOT NULL,
	"hash_parametros" text NOT NULL,
	"estado" text DEFAULT 'en_curso' NOT NULL,
	"status_http" integer,
	"respuesta" jsonb,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotencia_arm_tenant_id_clave_operacion_pk" PRIMARY KEY("tenant_id","clave","operacion"),
	CONSTRAINT "idempotencia_arm_estado_valido" CHECK ("idempotencia_arm"."estado" in ('en_curso','completado'))
);
--> statement-breakpoint
ALTER TABLE "tareas_humanas" DROP CONSTRAINT "tareas_humanas_motivo_valido";--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD COLUMN "detalle" text;--> statement-breakpoint
ALTER TABLE "credenciales_api_arm" ADD CONSTRAINT "credenciales_api_arm_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotencia_arm" ADD CONSTRAINT "idempotencia_arm_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "credenciales_api_arm_hash_unico" ON "credenciales_api_arm" USING btree ("clave_hash");--> statement-breakpoint
CREATE INDEX "credenciales_api_arm_tenant" ON "credenciales_api_arm" USING btree ("tenant_id","revocada_en");--> statement-breakpoint
CREATE INDEX "idempotencia_arm_expira" ON "idempotencia_arm" USING btree ("expira_en");--> statement-breakpoint
ALTER TABLE "tareas_humanas" ADD CONSTRAINT "tareas_humanas_motivo_valido" CHECK ("tareas_humanas"."motivo" in ('validar_pago','cotizar_delivery','devolucion','confirmar_cita','pedir_delivery','atencion_cliente'));