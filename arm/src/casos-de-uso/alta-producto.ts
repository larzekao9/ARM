import { eq } from "drizzle-orm";
import { db, schema } from "../models/db";
import {
  actualizarProductoDesdeBorrador,
  definirProducto,
  leerPendientesBorrador,
  marcarBorradorPublicado,
  normNombreProducto,
  validarMayoreo,
  validarNombreProducto,
  validarPrecioBs,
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
};

export type ResultadoPublicacion =
  | { ok: true; nuevos: number; actualizados: number; omitidos: number }
  | { ok: false; error: string };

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

/**
 * Publica el borrador del catálogo hacia `productos` usando las mismas validaciones unificadas que el alta suelta
 * y delegando la carga inicial/actualización de stock al módulo de inventario.
 */
export async function publicarBorrador(tenantId: string, maxProductos: number): Promise<ResultadoPublicacion> {
  return db.transaction(async (tx) => {
    const [negocio] = await tx.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).for("update");
    const config = (negocio?.config ?? {}) as Record<string, any>;
    const controlaStock = config.inventario?.controla_stock !== false;
    const umbralMayoreo = Number(config.politicas?.mayoreo_desde_unidades_default) || 5;

    const filas = await leerPendientesBorrador(tx, tenantId);
    const listas = filas.filter((f) => {
      const vNom = validarNombreProducto(f.nombre);
      const vPre = validarPrecioBs(f.precioBs);
      const vMay = validarMayoreo(f.mayoreoDesdeUnidades, umbralMayoreo);
      return vNom.ok && vPre.ok && vMay.ok;
    });
    const omitidos = filas.length - listas.length;
    if (listas.length === 0) {
      return { ok: false as const, error: "Ningún producto tiene precio todavía. Complete los precios y vuelva a publicar." };
    }

    const existentes = await tx
      .select({ id: schema.productos.id, nombre: schema.productos.nombre, stock: schema.productos.stock })
      .from(schema.productos)
      .where(eq(schema.productos.tenantId, tenantId));
    const porNombre = new Map(existentes.map((e) => [normNombreProducto(e.nombre), e.id]));
    const stockActual = new Map(existentes.map((e) => [e.id, e.stock]));
    let siguiente = existentes.reduce((m, e) => Math.max(m, Number(/^P-(\d+)$/.exec(e.id)?.[1] ?? 0)), 0) + 1;

    const nombresNuevos = new Set(listas.map((l) => normNombreProducto(l.nombre)).filter((n) => !porNombre.has(n)));
    if (existentes.length + nombresNuevos.size > maxProductos) {
      return {
        ok: false as const,
        error: `Su plan permite hasta ${maxProductos} productos y esto sumaría ${existentes.length + nombresNuevos.size}. Quite productos o cambie de plan.`,
      };
    }

    let nuevos = 0;
    let actualizados = 0;
    const publicadas: number[] = [];
    const vistosEnEstaTanda = new Set<string>();

    for (const f of listas) {
      const clave = normNombreProducto(f.nombre);
      const mayoreo = f.mayoreoDesdeUnidades ?? umbralMayoreo;
      const precioBs = f.precioBs as number;
      const idExistente = porNombre.get(clave);

      if (idExistente) {
        const upd = await actualizarProductoDesdeBorrador(tx, tenantId, idExistente, {
          categoria: f.categoria,
          marca: f.marca ?? "",
          descripcion: f.descripcion ?? "",
          precioBs,
          mayoreoDesdeUnidades: mayoreo,
        });
        if (!upd.ok) continue;

        const nuevoStock = await cargarStockInicial(tx, tenantId, idExistente, {
          stock: f.stock ?? 0,
          stockAntes: stockActual.get(idExistente) ?? 0,
          controlaStock,
          motivo: "catálogo publicado",
          usuario: "dueno",
        });
        stockActual.set(idExistente, nuevoStock);
        if (!vistosEnEstaTanda.has(clave)) actualizados++;
      } else {
        const id = `P-${String(siguiente++).padStart(4, "0")}`;
        const creado = await definirProducto(
          tx,
          tenantId,
          {
            id,
            nombre: f.nombre,
            categoria: f.categoria,
            marca: f.marca ?? "",
            descripcion: f.descripcion ?? "",
            precioBs,
            mayoreoDesdeUnidades: mayoreo,
            permitirCategoriaPorDefecto: true,
          },
          "dueno",
          { auditar: false },
        );
        if (!creado.ok) continue;

        const nuevoStock = await cargarStockInicial(tx, tenantId, id, {
          stock: f.stock ?? 0,
          stockAntes: 0,
          controlaStock,
          motivo: "producto nuevo",
          usuario: "dueno",
        });
        porNombre.set(clave, id);
        stockActual.set(id, nuevoStock);
        nuevos++;
      }

      vistosEnEstaTanda.add(clave);
      publicadas.push(f.id);
    }

    await marcarBorradorPublicado(tx, publicadas);
    await tx.insert(schema.auditoria).values({
      tenantId,
      quien: "dueno",
      accion: "catalogo_publicado",
      entidad: "catalogo",
      entidadId: tenantId,
      detalle: { nuevos, actualizados, omitidos },
    });
    return { ok: true as const, nuevos, actualizados, omitidos };
  });
}
