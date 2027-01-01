ALTER TABLE "categorias" ADD CONSTRAINT "categorias_tenant_id_id_unico" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "devoluciones" ADD CONSTRAINT "devoluciones_tenant_id_id_unico" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_tenant_id_id_unico" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "fuentes_conocimiento" ADD CONSTRAINT "fuentes_tenant_id_id_unico" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_categoria_negocio_fk" FOREIGN KEY ("tenant_id","categoria_id") REFERENCES "public"."categorias"("tenant_id","id") NOT VALID;--> statement-breakpoint
ALTER TABLE "oferta_categorias" ADD CONSTRAINT "oferta_categorias_categoria_negocio_fk" FOREIGN KEY ("tenant_id","categoria_id") REFERENCES "public"."categorias"("tenant_id","id") ON DELETE cascade NOT VALID;--> statement-breakpoint
ALTER TABLE "devolucion_lineas" ADD CONSTRAINT "devolucion_lineas_devolucion_negocio_fk" FOREIGN KEY ("tenant_id","devolucion_id") REFERENCES "public"."devoluciones"("tenant_id","id") ON DELETE cascade NOT VALID;--> statement-breakpoint
ALTER TABLE "envio_lineas" ADD CONSTRAINT "envio_lineas_envio_negocio_fk" FOREIGN KEY ("tenant_id","envio_id") REFERENCES "public"."envios"("tenant_id","id") ON DELETE cascade NOT VALID;--> statement-breakpoint
ALTER TABLE "fragmentos" ADD CONSTRAINT "fragmentos_fuente_negocio_fk" FOREIGN KEY ("tenant_id","fuente_id") REFERENCES "public"."fuentes_conocimiento"("tenant_id","id") ON DELETE cascade NOT VALID;--> statement-breakpoint
ALTER TABLE "reembolsos" ADD CONSTRAINT "reembolsos_devolucion_negocio_fk" FOREIGN KEY ("tenant_id","devolucion_id") REFERENCES "public"."devoluciones"("tenant_id","id") ON DELETE SET NULL ("devolucion_id") NOT VALID;--> statement-breakpoint
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_pedido_negocio_fk" FOREIGN KEY ("tenant_id","pedido_codigo") REFERENCES "public"."pedidos"("tenant_id","codigo") ON DELETE SET NULL ("pedido_codigo") NOT VALID;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_precio_mayor_cero" CHECK ("precio_bs" > 0) NOT VALID;
