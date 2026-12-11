import { readFileSync } from "node:fs";
import path from "node:path";
import { db, pool, schema } from ".";
import { eq } from "drizzle-orm";
import { raizProyecto } from "@nova/comun/raiz";
import { asegurarCategoria } from "../catalogo";

/**
 * Carga (o RECARGA desde cero) los datos de un negocio desde pruebas/data/<fuente>/*.json.
 * Borra antes los productos, zonas y pedidos de ese tenant: es para desarrollo y evals.
 *   npm run db:seed                → tenant "demo" desde pruebas/data/demo
 *   sembrar("demo-evals", "demo")  → copia de la demo con otro tenantId (lo usan las evals)
 */
const TENANT_OK = /^[a-z0-9_-]+$/i;

const leer = <T>(fuente: string, archivo: string): T =>
  JSON.parse(readFileSync(path.join(raizProyecto(), "pruebas", "data", fuente, archivo), "utf-8")) as T;

export async function sembrar(tenantId: string, fuente = tenantId) {
  if (!TENANT_OK.test(tenantId) || !TENANT_OK.test(fuente)) throw new Error("tenantId o fuente inválidos");

  const negocio = leer<any>(fuente, "negocio.json");
  const catalogo = leer<any[]>(fuente, "catalogo.json");
  const tarifas = leer<any>(fuente, "tarifas-envio.json");

  await db.transaction(async (tx) => {
    // Orden por claves foráneas: hijos primero.
    await tx.delete(schema.ventaItems).where(eq(schema.ventaItems.tenantId, tenantId));
    await tx.delete(schema.ventas).where(eq(schema.ventas.tenantId, tenantId));
    await tx.delete(schema.contadoresVenta).where(eq(schema.contadoresVenta.tenantId, tenantId));
    await tx.delete(schema.reembolsos).where(eq(schema.reembolsos.tenantId, tenantId));
    await tx.delete(schema.devolucionLineas).where(eq(schema.devolucionLineas.tenantId, tenantId));
    await tx.delete(schema.devoluciones).where(eq(schema.devoluciones.tenantId, tenantId));
    await tx.delete(schema.envioLineas).where(eq(schema.envioLineas.tenantId, tenantId));
    await tx.delete(schema.envios).where(eq(schema.envios.tenantId, tenantId));
    await tx.delete(schema.variantes).where(eq(schema.variantes.tenantId, tenantId));
    await tx.delete(schema.imagenesProducto).where(eq(schema.imagenesProducto.tenantId, tenantId));
    await tx.delete(schema.direcciones).where(eq(schema.direcciones.tenantId, tenantId));
    await tx.delete(schema.cotizacionesEnvio).where(eq(schema.cotizacionesEnvio.tenantId, tenantId));
    await tx.delete(schema.historialPedido).where(eq(schema.historialPedido.tenantId, tenantId));
    await tx.delete(schema.clientes).where(eq(schema.clientes.tenantId, tenantId));
    await tx.delete(schema.movimientosStock).where(eq(schema.movimientosStock.tenantId, tenantId));
    await tx.delete(schema.citas).where(eq(schema.citas.tenantId, tenantId));
    await tx.delete(schema.fragmentos).where(eq(schema.fragmentos.tenantId, tenantId));
    await tx.delete(schema.fuentesConocimiento).where(eq(schema.fuentesConocimiento.tenantId, tenantId));
    await tx.delete(schema.comprobantes).where(eq(schema.comprobantes.tenantId, tenantId));
    await tx.delete(schema.auditoria).where(eq(schema.auditoria.tenantId, tenantId));
    await tx.delete(schema.tareasHumanas).where(eq(schema.tareasHumanas.tenantId, tenantId));
    await tx.delete(schema.pedidoItems).where(eq(schema.pedidoItems.tenantId, tenantId));
    await tx.delete(schema.pedidos).where(eq(schema.pedidos.tenantId, tenantId));
    await tx.delete(schema.contadoresPedido).where(eq(schema.contadoresPedido.tenantId, tenantId));
    await tx.delete(schema.catalogoBorrador).where(eq(schema.catalogoBorrador.tenantId, tenantId));
    await tx.delete(schema.documentos).where(eq(schema.documentos.tenantId, tenantId));
    await tx.delete(schema.productos).where(eq(schema.productos.tenantId, tenantId));
    await tx.delete(schema.categorias).where(eq(schema.categorias.tenantId, tenantId));
    await tx.delete(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, tenantId));
    await tx.delete(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));

    await tx.insert(schema.negocios).values({
      tenantId,
      nombre: negocio.negocio.nombre,
      config: { ...negocio, tenantId },
      moneda: tarifas.moneda ?? negocio.negocio.moneda ?? "Bs",
      estado: "publicado",
      ubicacion: { direccion: tarifas.recojo.direccion, link: "", lat: null, lng: null },
      onboarding: { negocio: true, horario: true, ubicacion: true, pagos: true, envios: true },
      recojoDireccion: tarifas.recojo.direccion,
      recojoHorario: tarifas.recojo.horario,
    });
    await tx.insert(schema.contadoresPedido).values({ tenantId, ultimo: 0 });
    const categoriaIds = new Map<string, number>();
    for (const c of new Set(catalogo.map((p) => p.categoria))) categoriaIds.set(c, await asegurarCategoria(tx, tenantId, c));
    await tx.insert(schema.productos).values(
      catalogo.map((p) => ({
        tenantId,
        id: p.id,
        nombre: p.nombre,
        categoriaId: categoriaIds.get(p.categoria)!,
        marca: p.marca,
        descripcion: p.descripcion,
        precioBs: p.precio_bs,
        stock: p.stock,
        mayoreoDesdeUnidades: p.precio_mayoreo_desde_unidades,
        atributos: p.atributos ?? {},
      })),
    );
    await tx.insert(schema.zonasEnvio).values(
      tarifas.zonas.map((z: any) => ({ tenantId, id: z.id, nombre: z.nombre, costoBs: z.costo_bs, descripcion: z.descripcion ?? "" })),
    );
  });

  return { tenantId, productos: catalogo.length, zonas: tarifas.zonas.length };
}

// Ejecución directa: npm run db:seed
if (process.argv[1]?.endsWith("seed.ts")) {
  sembrar("demo")
    .then((r) => console.log(`✅ Datos cargados:`, r))
    .catch((e) => {
      console.error("FALLÓ la carga:", e);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
