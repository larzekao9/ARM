CREATE TABLE "uso_modelo" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"origen" text NOT NULL,
	"modelo" text,
	"nivel" text,
	"ms" integer DEFAULT 0 NOT NULL,
	"tokens_entrada" integer DEFAULT 0 NOT NULL,
	"tokens_salida" integer DEFAULT 0 NOT NULL,
	"herramientas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reintentos_guardia" integer DEFAULT 0 NOT NULL,
	"cortada" integer DEFAULT 0 NOT NULL,
	"ok" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "uso_tenant_creado" ON "uso_modelo" USING btree ("tenant_id","creado");