// Carga el negocio de PRUEBA «Ferretería El Tornillo Feliz» (pequeño: 20 productos, 3 zonas) con datos en TODAS las tablas
// del ARM: cuenta del dueño, políticas, clientes, pedidos en distintos estados, pagos, envíos, devolución, cita, tarea humana, inventario.
// Uso: npm run db:ferreteria-prueba   (borra y recarga los datos de ESE negocio; no toca los demás)
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { hashClave } from "../arm/src/models/cuentas";
import { crearFuente, publicarFuente } from "../arm/src/models/conocimiento";
import { agregarDireccionCliente, registrarDatosDelCliente } from "../arm/src/models/clientes";
import { crearPedidoDe, cancelarPedido } from "../arm/src/models/pedidos";
import { aprobarComprobante, registrarComprobante } from "../arm/src/models/pagos";
import { avanzarEntrega } from "../arm/src/models/entregas";
import { crearEnvio, marcarEnvioEntregado } from "../arm/src/models/envios";
import { aprobarDevolucion, recibirDevolucion, registrarReembolso, solicitarDevolucion } from "../arm/src/models/postventa";
import { abrirEscalamiento } from "../arm/src/models/datos";
import { agendarCita, proximasDisponibilidades } from "../arm/src/models/agenda";
import { ajustarStock, fijarStockMinimo } from "../arm/src/models/inventario";
import { agregarImagenProducto, crearVariante } from "../arm/src/models/catalogo-extra";

export const CUENTA_FERRETERIA = { email: "dueno@tornillofeliz.test", nombre: "Don Tomás Vargas", clave: "Ferreteria-2026" };
const TENANT = "ferreteria-prueba";
const DUENO = CUENTA_FERRETERIA.email;
const HOY = new Date().toISOString().slice(0, 10);

async function main() {
  // 1. Negocio, categorías, 20 productos y 3 zonas (desde pruebas/data/demo).
  // Hijos que `sembrar` no limpia y que referencian al negocio.
  await db.delete(schema.cuentas).where(eq(schema.cuentas.tenantId, TENANT));
  await db.delete(schema.catalogoBorrador).where(eq(schema.catalogoBorrador.tenantId, TENANT));
  await db.delete(schema.documentos).where(eq(schema.documentos.tenantId, TENANT));
  await sembrar(TENANT, "demo");

  // 2. Plan, horario semanal y agenda.
  const tramo = (d: string, h: string) => [{ desde: d, hasta: h }];
  const semana = ["lunes", "martes", "miercoles", "jueves", "viernes"].map((d) => [d, tramo("08:00", "18:30")] as const);
  const [n] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, TENANT));
  await db
    .update(schema.negocios)
    .set({
      plan: "basico",
      horario: { ...Object.fromEntries(semana), sabado: tramo("08:00", "13:00"), domingo: [] },
      config: { ...(n.config as object), agenda: { activa: true, duracionMin: 30, capacidad: 2, anticipacionMin: 30 }, inventario: { controla_stock: true }, entrega: { delivery: true } },
    })
    .where(eq(schema.negocios.tenantId, TENANT));

  // 3. Cuenta del dueño.
  await db.delete(schema.cuentas).where(eq(schema.cuentas.email, CUENTA_FERRETERIA.email));
  await db.insert(schema.cuentas).values({ tenantId: TENANT, email: DUENO, claveHash: hashClave(CUENTA_FERRETERIA.clave), nombre: CUENTA_FERRETERIA.nombre, rol: "dueno" });

  // 4. Políticas publicadas (fuentes_conocimiento + fragmentos).
  for (const p of [
    { titulo: "Cambios y devoluciones", texto: "Se aceptan cambios dentro de los 7 días corridos desde la compra, con el producto sin uso y el comprobante. Los cortes a medida (cable, tubería, madera) no tienen cambio. Si el producto llegó dañado, avise dentro de las 48 horas y una persona del equipo resuelve." },
    { titulo: "Envíos y recojo", texto: "Hacemos delivery en Centro (Bs 10), Zona Norte (Bs 20) y Zona Sur (Bs 20). También puede recoger en tienda sin costo. El pedido se prepara una vez validado el pago." },
  ]) {
    const r = await crearFuente(TENANT, p);
    if (!r.ok) throw new Error(`${p.titulo}: ${r.error}`);
    await publicarFuente(TENANT, r.id);
  }

  // 5. Inventario: stock mínimo, movimientos y variante/imagen de un producto.
  await fijarStockMinimo(TENANT, "HE-001", 8, DUENO); // stock 6 → alerta de stock bajo
  await fijarStockMinimo(TENANT, "TO-003", 10, DUENO);
  await ajustarStock(TENANT, "BI-001", "entrada", 20, DUENO, "Compra a proveedor");
  await ajustarStock(TENANT, "PL-003", "salida", 5, DUENO, "Venta en mostrador");
  await ajustarStock(TENANT, "TO-001", "ajuste", 238, DUENO, "Conteo físico");
  await crearVariante(TENANT, { productoId: "PI-001", sku: "PI-001-BLA", nombre: "Blanco 1 galón", atributos: { color: "blanco" }, stock: 14, usuario: DUENO });
  await crearVariante(TENANT, { productoId: "PI-001", sku: "PI-001-GRI", nombre: "Gris 1 galón", atributos: { color: "gris" }, stock: 14, usuario: DUENO });
  await agregarImagenProducto(TENANT, { productoId: "HE-001", imagenRef: "productos/he-001-1.jpg", orden: 1, alt: "Taladro", usuario: DUENO });

  // 6. Clientes (ficha + direcciones).
  const cli = { juan: "wa-59170000001", rosa: "wa-59170000002", luis: "wa-59170000003", ana: "wa-59170000004", carlos: "wa-59170000005" };
  await registrarDatosDelCliente(TENANT, cli.juan, "Me llamo Juan Pérez, mi dirección es Av. Banzer 4to anillo #120");
  await registrarDatosDelCliente(TENANT, cli.rosa, "Me llamo Rosa Mendoza");
  await registrarDatosDelCliente(TENANT, cli.luis, "Me llamo Luis Gómez, vivo en Calle Sucre #45, Zona Centro");
  await registrarDatosDelCliente(TENANT, cli.ana, "Me llamo Ana Rojas");
  await registrarDatosDelCliente(TENANT, cli.carlos, "Me llamo Carlos Suárez, mi dirección es Av. Santos Dumont #800, Zona Sur");
  await agregarDireccionCliente(TENANT, cli.juan, { etiqueta: "Trabajo", direccion: "Calle Libertad #230, Centro", referencia: "Frente a la plaza" });

  const pagar = async (resourceId: string, codigo: string, total: number, nroOp: string, aprobar: boolean) => {
    const c = await registrarComprobante(TENANT, {
      resourceId,
      imagenRef: `comprobantes/${TENANT}/${nroOp}.png`,
      imagenMime: "image/png",
      extraido: { montoBs: total, nroOperacion: nroOp, destinatario: "El Tornillo Feliz", fechaOperacion: HOY },
    });
    if (!c.ok) throw new Error(`comprobante ${codigo}: ${c.motivo}`);
    if (aprobar) {
      const a = await aprobarComprobante(TENANT, c.comprobanteId, DUENO);
      if (!a.ok) throw new Error(`aprobar ${codigo}: ${a.motivo}`);
    }
  };

  // 7. Pedidos en distintos estados.
  // P1 · Juan: delivery pagado → enviado → entregado (completado).
  const p1 = await crearPedidoDe(TENANT, { resourceId: cli.juan, tipoEntrega: "delivery", zona: "Norte", items: [{ productoId: "PL-001", cantidad: 3 }, { productoId: "BI-001", cantidad: 10 }] });
  await pagar(cli.juan, p1.codigo, p1.total_bs, "OP-FT-0001", true);
  const e1 = await crearEnvio(TENANT, { pedidoCodigo: p1.codigo, transportista: "Moto Express", nroGuia: "ME-2001", usuario: DUENO });
  if (e1.ok) await marcarEnvioEntregado(TENANT, e1.envioId, DUENO);

  // P2 · Rosa: recojo con comprobante POR VALIDAR.
  const p2 = await crearPedidoDe(TENANT, { resourceId: cli.rosa, tipoEntrega: "recojo", zona: null, items: [{ productoId: "HE-003", cantidad: 1 }, { productoId: "TO-002", cantidad: 4 }] });
  await pagar(cli.rosa, p2.codigo, p2.total_bs, "OP-FT-0002", false);

  // P3 · Luis: delivery sin pagar (pendiente de pago).
  await crearPedidoDe(TENANT, { resourceId: cli.luis, tipoEntrega: "delivery", zona: "Centro", items: [{ productoId: "PI-002", cantidad: 2 }, { productoId: "PI-003", cantidad: 1 }] });

  // P4 · Ana: pedido cancelado por la cliente.
  const p4 = await crearPedidoDe(TENANT, { resourceId: cli.ana, tipoEntrega: "recojo", zona: null, items: [{ productoId: "CE-001", cantidad: 2 }] });
  await cancelarPedido(TENANT, { codigo: p4.codigo, resourceId: cli.ana, motivo: "Cambié de opinión", usuario: "cliente" });

  // P5 · Carlos: pagado, entrega en preparación.
  const p5 = await crearPedidoDe(TENANT, { resourceId: cli.carlos, tipoEntrega: "delivery", zona: "Sur", items: [{ productoId: "HE-004", cantidad: 1 }, { productoId: "PL-002", cantidad: 5 }] });
  await pagar(cli.carlos, p5.codigo, p5.total_bs, "OP-FT-0003", true);
  await avanzarEntrega(TENANT, p5.codigo, DUENO);

  // P6 · Juan: pedido entregado con devolución aprobada y recibida (reintegra stock).
  const p6 = await crearPedidoDe(TENANT, { resourceId: cli.juan, tipoEntrega: "recojo", zona: null, items: [{ productoId: "CE-002", cantidad: 2 }] });
  await pagar(cli.juan, p6.codigo, p6.total_bs, "OP-FT-0004", true);
  const sol = await solicitarDevolucion(TENANT, { pedidoCodigo: p6.codigo, resourceId: cli.juan, motivo: "Llegó una unidad rota", items: [{ productoId: "CE-002", cantidad: 1 }] });
  if (sol.ok) {
    await aprobarDevolucion(TENANT, sol.devolucionId, DUENO);
    await recibirDevolucion(TENANT, sol.devolucionId, DUENO, true);
    await registrarReembolso(TENANT, { pedidoCodigo: p6.codigo, devolucionId: sol.devolucionId, montoBs: 75, metodo: "transferencia", referencia: "REF-FT-1", usuario: DUENO });
  }

  // 8. Tarea humana (mayoreo) y cita de visita.
  await abrirEscalamiento(TENANT, { resourceId: "wa-59170000006", motivo: "mayoreo", resumen: "Cliente pide precio por 500 bolsas de cemento para una obra." });
  const [libre] = await proximasDisponibilidades(TENANT, 1);
  if (libre) await agendarCita(TENANT, { resourceId: cli.rosa, tipo: "visita", fecha: libre.fecha, hora: libre.horas[0] });

  // 9. Documento y borrador de catálogo (importador).
  const [doc] = await db.insert(schema.documentos).values({ tenantId: TENANT, nombre: "lista-precios-proveedor.xlsx", tipo: "excel", ref: "documentos/lista-precios-proveedor.xlsx", estado: "procesado", resumen: "2 productos detectados" }).returning();
  await db.insert(schema.catalogoBorrador).values([
    { tenantId: TENANT, documentoId: doc.id, nombre: "Llave stillson 14\"", categoria: "Herramientas", marca: "Truper", descripcion: "Llave para tubería", precioBs: 95, stock: 12, estado: "pendiente" },
    { tenantId: TENANT, documentoId: doc.id, nombre: "Cinta teflón", categoria: "Plomería", marca: "Genérica", descripcion: "Rollo 12 mm", precioBs: 4, stock: 150, estado: "pendiente" },
  ]);

  // Resumen.
  const tablas = await pool.query(
    `select relname as tabla, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I where tenant_id = %L', relname, $1::text), false, true, '')))[1]::text::int as filas
     from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and relname not like 'drizzle%' order by 1`,
    [TENANT],
  ).catch(() => null);
  console.log(`✅ Ferretería de prueba lista (${TENANT}). Ingreso: ${CUENTA_FERRETERIA.email} (clave en scripts/ferreteria-prueba.ts)`);
  if (tablas) console.table(tablas.rows);
}

main().catch((e) => { console.error("FALLÓ:", e); process.exitCode = 1; }).finally(() => pool.end());
