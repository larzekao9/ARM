import { eq } from "drizzle-orm";
import { db, schema } from "../models/db";
import {
  definirProducto,
} from "../models/catalogo";
import { cargarStockInicial } from "../models/inventario";

/**
 * Casos de uso que cruzan Catálogo + Inventario (docs/plan-modulos-arm.md §3.1 y Fase 1).
 * `models/catalogo/` define la ficha del producto sin escribir stock; `models/inventario` registra el stock inicial y su movimiento.
 */

export type NuevoProducto = {
  id: string;
  nombre: string;
  categoria: string;
  marca?: string;
  descripcion?: string;
  precioBs: number;
  stock: number;
  stockMinimo?: number;
  mayoreoDesdeUnidades?: number;
  atributos?: Record<string, string>;
  visibleClientes?: boolean;
};

/** Alta de producto suelto desde el panel del dueño: crea en catálogo y carga stock inicial en inventario dentro de una transacción. */
export async function crearProducto(
  tenantId: string,
  datos: NuevoProducto,
  usuario: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!usuario.trim()) throw new Error("Crear un producto requiere una persona identificada");
  if (!Number.isInteger(datos.stock) || datos.stock < 0) {
    return { ok: false, error: "El stock inicial debe ser un entero mayor o igual a 0." };
  }
  const stockMinimo = datos.stockMinimo ?? 0;
  if (!Number.isInteger(stockMinimo) || stockMinimo < 0) {
    return { ok: false, error: "El stock mínimo debe ser un entero mayor o igual a 0." };
  }

  return db.transaction(async (tx) => {
    const [negocio] = await tx.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
    const config = (negocio?.config ?? {}) as Record<string, any>;
    const controlaStock = config.inventario?.controla_stock !== false;

    const creado = await definirProducto(
      tx,
      tenantId,
      {
        id: datos.id,
        nombre: datos.nombre,
        categoria: datos.categoria,
        marca: datos.marca,
        descripcion: datos.descripcion,
        precioBs: datos.precioBs,
        mayoreoDesdeUnidades: datos.mayoreoDesdeUnidades ?? 10,
        atributos: datos.atributos,
        visibleClientes: datos.visibleClientes,
        marcaPorDefecto: "Genérico",
      },
      usuario,
    );
    if (!creado.ok) return creado;

    await cargarStockInicial(tx, tenantId, creado.id, {
      stock: datos.stock,
      stockMinimo,
      stockAntes: 0,
      controlaStock,
      motivo: "alta de producto",
      usuario,
    });

    return { ok: true as const, id: creado.id };
  });
}

export const altaProducto = crearProducto;
