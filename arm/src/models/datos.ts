import { formatearMonto, monedaDe } from "@nova/comun/moneda";
import { and, asc, eq, getTableColumns } from "drizzle-orm";
import { db, schema } from "./db";

/**
 * Lecturas simples del ARM (Postgres). Toda función recibe el tenantId y filtra por él.
 * Las escrituras de catálogo, inventario y pedidos viven en sus módulos propios (`catalogo/`, `inventario/`, `pedidos/`).
 */

import {
  SIN_CONTROL_STOCK,
  StockInsuficiente,
  hayControlDeStock,
  redondear,
  type Producto,
  type Tarifas,
} from "@nova/contrato";
export { SIN_CONTROL_STOCK, StockInsuficiente, hayControlDeStock, redondear };
export type { ItemPedido, Pedido, Producto, Tarifas, Zona } from "@nova/contrato";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** `soloVisibles`: lo que puede ver el cliente (agente). Sin él, todo lo que el negocio vende. */
export async function leerCatalogo(tenantId: string, opciones: { soloVisibles?: boolean } = {}): Promise<Producto[]> {
  const filas = await db
    .select({ ...getTableColumns(schema.productos), categoria: schema.categorias.nombre })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true), opciones.soloVisibles ? eq(schema.productos.visibleClientes, true) : undefined))
    .orderBy(asc(schema.productos.id));
  return filas.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    categoria: p.categoria,
    marca: p.marca,
    descripcion: p.descripcion,
    precio_bs: p.precioBs,
    stock: p.stock,
    precio_mayoreo_desde_unidades: p.mayoreoDesdeUnidades,
    atributos: (p.atributos ?? {}) as Record<string, string>,
  }));
}

export async function leerTarifas(tenantId: string): Promise<Tarifas> {
  const [negocio] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  if (!negocio) throw new Error(`No existe el negocio "${tenantId}". ¿Corriste npm run db:seed?`);
  const zonas = await db
    .select()
    .from(schema.zonasEnvio)
    .where(eq(schema.zonasEnvio.tenantId, tenantId))
    .orderBy(asc(schema.zonasEnvio.id));
  return {
    moneda: negocio.moneda,
    zonas: zonas.map((z) => ({ id: z.id, nombre: z.nombre, costo_bs: z.costoBs, descripcion: z.descripcion })),
    recojo: { direccion: negocio.recojoDireccion, horario: negocio.recojoHorario },
  };
}

// ---------- Cola de tareas humanas ----------

export type Escalamiento = {
  id: number;
  tenantId: string;
  resourceId: string;
  motivo: string;
  pedidoCodigo?: string | null;
  resumen: string;
  estado: string;
  creado: string;
};

const aEscalamiento = (e: typeof schema.tareasHumanas.$inferSelect): Escalamiento => ({
  id: e.id,
  tenantId: e.tenantId,
  resourceId: e.resourceId,
  motivo: e.motivo,
  pedidoCodigo: e.pedidoCodigo,
  resumen: e.resumen,
  estado: e.estado,
  creado: e.creado.toISOString(),
});

/** Cola completa de tareas humanas del negocio (validar_pago, cotizar_delivery, confirmar_cita, devolucion...). */
export async function leerTareasHumanas(tenantId: string, soloAbiertas = false): Promise<Escalamiento[]> {
  const conds = [eq(schema.tareasHumanas.tenantId, tenantId)];
  if (soloAbiertas) conds.push(eq(schema.tareasHumanas.estado, "abierto"));
  const filas = await db
    .select()
    .from(schema.tareasHumanas)
    .where(and(...conds))
    .orderBy(asc(schema.tareasHumanas.id));
  return filas.map(aEscalamiento);
}

/** Moneda y zona horaria del negocio. Sin configurar: bolivianos y La Paz, como siempre. */
export async function localDelNegocio(tenantId: string, ejecutor: Pick<typeof db, "select"> = db): Promise<{ moneda: string; zona: string }> {
  const [n] = await ejecutor
    .select({ moneda: schema.negocios.moneda, config: schema.negocios.config })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, tenantId));
  const zona = (n?.config as { negocio?: { zona_horaria?: unknown } } | null)?.negocio?.zona_horaria;
  return { moneda: monedaDe(n?.moneda).codigo, zona: typeof zona === "string" && zona ? zona : "America/La_Paz" };
}
/** Función que escribe montos en la moneda del negocio. */
export async function montosDe(tenantId: string, ejecutor: Pick<typeof db, "select"> = db): Promise<(n: number) => string> {
  const { moneda } = await localDelNegocio(tenantId, ejecutor);
  return (n) => formatearMonto(n, moneda);
}
