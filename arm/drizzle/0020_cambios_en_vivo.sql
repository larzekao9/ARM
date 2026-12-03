-- Panel en vivo: cada cambio en una tabla del negocio avisa (pg_notify) con el tenant_id, para que el panel se actualice solo.
CREATE OR REPLACE FUNCTION notificar_cambio() RETURNS trigger AS $$
DECLARE
  fila jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN fila := to_jsonb(OLD); ELSE fila := to_jsonb(NEW); END IF;
  PERFORM pg_notify('arm_cambios', COALESCE(fila->>'tenant_id', ''));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pedidos','pedido_items','comprobantes','tareas_humanas','clientes','productos','cotizaciones_envio','devoluciones','reembolsos','citas','envios','historial_pedido','movimientos_stock','categorias','direcciones','negocios','catalogo_borrador','zonas_envio']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS cambios_en_vivo ON %I', t);
    EXECUTE format('CREATE TRIGGER cambios_en_vivo AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION notificar_cambio()', t);
  END LOOP;
END $$;
