CREATE TABLE "conversaciones_canal" (
	"tenant_id" text NOT NULL,
	"conversacion_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"nombre" text,
	"estado" text DEFAULT 'agente' NOT NULL,
	"tomada_por" text,
	"ultimo_autor" text DEFAULT 'cliente' NOT NULL,
	"vista_previa" text DEFAULT '' NOT NULL,
	"ultimo_en" timestamp with time zone DEFAULT now() NOT NULL,
	"pide_persona" boolean DEFAULT false NOT NULL,
	"motivo" text,
	"no_leidos" integer DEFAULT 0 NOT NULL,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversaciones_canal_tenant_id_conversacion_id_pk" PRIMARY KEY("tenant_id","conversacion_id"),
	CONSTRAINT "conversaciones_canal_estado_valido" CHECK ("conversaciones_canal"."estado" in ('agente','pide_persona','tomada')),
	CONSTRAINT "conversaciones_canal_autor_valido" CHECK ("conversaciones_canal"."ultimo_autor" in ('cliente','agente','persona','sistema'))
);
--> statement-breakpoint
ALTER TABLE "destinos_eventos_arm" ADD COLUMN "url_api" text;--> statement-breakpoint
ALTER TABLE "conversaciones_canal" ADD CONSTRAINT "conversaciones_canal_tenant_id_negocios_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."negocios"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversaciones_canal_bandeja" ON "conversaciones_canal" USING btree ("tenant_id","pide_persona","ultimo_en");

--> statement-breakpoint
DROP TRIGGER IF EXISTS cambios_en_vivo ON conversaciones_canal;
--> statement-breakpoint
CREATE TRIGGER cambios_en_vivo AFTER INSERT OR UPDATE OR DELETE ON conversaciones_canal FOR EACH ROW EXECUTE FUNCTION notificar_cambio();
