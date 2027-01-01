#!/usr/bin/env bash
# Copia aislada del ARM para mirarla en el navegador. Nunca escribe en `nova` ni usa los puertos del dueño.
#   bash plan-final/copia.sh crear       copia, base nova_ux_final, datos inventados y servidor en 3104
#   bash plan-final/copia.sh actualizar  vuelve a copiar el código tras un cambio
#   bash plan-final/copia.sh borrar      apaga el servidor y borra la copia y la base
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
C="${TMPDIR:-/tmp}/arm-final"; BD=nova_ux_final; PUERTO=3104; NEGOCIO=casa-electro-andina-4215
copiar() {
  rsync -a --delete --exclude node_modules --exclude .next --exclude .git --exclude /local --exclude '.env*' --exclude auditoria-arquitectura \
    --exclude next-env.d.ts --exclude servidor.pid --exclude servidor.log "$RAIZ/" "$C/"
}
case "${1:-}" in
crear)
  [ -e "$C" ] && { echo "Ya existe $C: use «actualizar» o «borrar»."; exit 1; }
  mkdir -p "$C/local"; copiar
  cp -cR "$RAIZ/node_modules" "$C/node_modules"; cp -cR "$RAIZ/local/storage" "$C/local/storage"
  createdb "$BD"; pg_dump nova | psql -q "$BD" >/dev/null
  (cd "$C/arm" && DATABASE_URL="postgresql://localhost:5432/$BD" npx drizzle-kit migrate >/dev/null)
  psql -q "$BD" -v ON_ERROR_STOP=1 -v t="'$NEGOCIO'" <<'SQL'
update destinos_eventos_arm set url='http://127.0.0.1:9/x', url_api='http://127.0.0.1:9', secreto='solo-prueba-local', activo=false;
insert into clientes(tenant_id,resource_id,nombre) values (:t,'wa:+59170000001','Rosa Prueba'),(:t,'wa:+59170000002','María Fernanda Quispe Mamani de Villarroel') on conflict do nothing;
insert into pedidos(tenant_id,codigo,numero,tipo_entrega,subtotal_bs,envio_bs,total_bs,resource_id,direccion,pedido_estado,pago_estado,entrega_estado) values
(:t,'P-9001',9001,'recojo',280,0,280,'wa:+59170000001',null,'creado','por_validar','por_preparar'),
(:t,'P-9002',9002,'recojo',280,0,280,'wa:+59170000001',null,'completado','pagado','entregado'),
(:t,'P-9003',9003,'recojo',220,0,220,'wa:+59170000001',null,'confirmado','pagado','por_preparar'),
(:t,'P-9004',9004,'delivery',690,0,690,'wa:+59170000002','Av. Cristo Redentor entre 4to y 5to anillo, edificio Los Tajibos, piso 12, depto 12-B','confirmado','pagado','por_preparar');
insert into pedido_items(tenant_id,pedido_codigo,producto_id,nombre,cantidad,precio_unitario_bs,subtotal_bs) values
(:t,'P-9001','CO-001','Licuadora de vaso de vidrio 600 W',1,280,280),(:t,'P-9002','CO-001','Licuadora de vaso de vidrio 600 W',1,280,280),
(:t,'P-9003','CO-005','Tostadora de 2 ranuras',1,220,220),(:t,'P-9004','CO-004','Freidora de aire 4 litros',1,690,690);
insert into comprobantes(tenant_id,pedido_codigo,resource_id,imagen_ref,imagen_mime,monto_bs,nro_operacion,validaciones) values
(:t,'P-9001','wa:+59170000001','prueba/no.jpg','image/jpeg',280,'PRUEBA-9001','{}'),(:t,'P-9001','wa:+59170000001','prueba/no.jpg','image/jpeg',280,'PRUEBA-9001-B','{}');
insert into cotizaciones_envio(tenant_id,pedido_codigo,direccion,telefono,estado) values (:t,'P-9004','Av. Cristo Redentor','70000002','pendiente');
insert into devoluciones(tenant_id,pedido_codigo,resource_id,motivo) values (:t,'P-9002','wa:+59170000001','Llegó con el vaso rajado');
insert into devolucion_lineas(tenant_id,devolucion_id,producto_id,cantidad,monto_bs) select :t,max(id),'CO-001',1,280 from devoluciones;
insert into tareas_humanas(tenant_id,resource_id,motivo,resumen) values (:t,'wa:+59170000001','atencion_cliente','Pide hablar con una persona');
insert into ventas(tenant_id,codigo,numero,origen,metodo_pago,subtotal_bs,total_bs) values (:t,'V-9000',9000,'mostrador','efectivo',10,10);
insert into cuentas(tenant_id,email,clave_hash,nombre,rol) select :t,'duena@prueba.test','x','Dueña de prueba','dueno' where not exists (select 1 from cuentas where email='duena@prueba.test');
SQL
  { echo "DATABASE_URL=postgresql://localhost:5432/$BD"; echo "PANEL_USUARIO=prueba"; echo "PANEL_CLAVE=prueba-local-3104"; echo "PANEL_SECRET=$(openssl rand -hex 24)"
    echo "PANEL_TENANT=$NEGOCIO"; echo "ALMACEN_DRIVER=local"; echo "ARM_URL_PUBLICA=http://localhost:$PUERTO"; echo "ARM_DEV_TOKEN=prueba-local"; echo "OLLAMA_BASE_URL=http://127.0.0.1:9"; } > "$C/.env.local"
  cp "$C/.env.local" "$C/arm/.env.local"
  (cd "$C/arm" && { nohup "$C/node_modules/.bin/next" dev -p "$PUERTO" >"$C/servidor.log" 2>&1 & echo $! >"$C/servidor.pid"; })
  for _ in $(seq 1 60); do curl -s -o /dev/null "http://localhost:$PUERTO/panel/login" && break; sleep 1; done
  echo "Lista: http://localhost:$PUERTO  usuario prueba  clave prueba-local-3104  (copia en $C, base $BD)" ;;
actualizar) copiar; (cd "$C/arm" && DATABASE_URL="postgresql://localhost:5432/$BD" npx drizzle-kit migrate >/dev/null); echo "Código actualizado." ;;
borrar)
  if [ -f "$C/servidor.pid" ]; then P="$(cat "$C/servidor.pid")"; pkill -P "$P" 2>/dev/null || true; kill "$P" 2>/dev/null || true; sleep 1; fi
  dropdb --if-exists --force "$BD"; rm -rf "$C"; echo "Copia borrada." ;;
*) sed -n 2,5p "$0"; exit 1 ;;
esac
