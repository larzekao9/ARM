import { eq } from "drizzle-orm";
import { db, schema } from "../models/db";
import {
  definirProducto,
  normalizarCodigoManual,
  siguienteCodigo,
} from "../models/catalogo";
import { cargarStockInicial } from "../models/inventario";
import { existenTablasPlataforma, verificarTopeProductosTx } from "../models/plataforma";

/**
 * Casos de uso que cruzan Catálogo + Inventario (docs/plan-modulos-arm.md §3.1 y Fase 1).
 * `models/catalogo/` define la ficha del producto sin escribir stock; `models/inventario` registra el stock inicial y su movimiento.
 */

export type NuevoProducto = {
  id?: string;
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

const MAX_REINTENTOS_CODIGO = 5;

function esErrorUnico(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === "23505" || e.cause?.code === "23505";
}

/** Alta de producto suelto desde el panel del dueño: crea en catálogo y carga stock inicial en inventario dentro de una transacción. */
export async function crearProducto(
  tenantId: string,
  datos: NuevoProducto,
  usuario: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string; campo?: string }> {
  if (!usuario.trim()) throw new Error("Crear un producto requiere una persona identificada");
  if (!Number.isInteger(datos.stock) || datos.stock < 0) {
    return { ok: false, error: "El stock inicial debe ser un entero mayor o igual a 0.", campo: "stock" };
  }
  const stockMinimo = datos.stockMinimo ?? 0;
  if (!Number.isInteger(stockMinimo) || stockMinimo < 0) {
    return { ok: false, error: "El stock mínimo debe ser un entero mayor o igual a 0.", campo: "stock_minimo" };
  }

  const codigoManual = datos.id?.trim() ? normalizarCodigoManual(datos.id) : null;
  const intentos = codigoManual ? 1 : MAX_REINTENTOS_CODIGO;
  const conPlataforma = await existenTablasPlataforma();

  for (let intento = 0; intento < intentos; intento++) {
    try {
      const resultado = await db.transaction(async (tx) => {
        if (conPlataforma) {
          const tope = await verificarTopeProductosTx(tx, tenantId, 1);
          if (!tope.ok) return { ok: false as const, error: tope.error };
        }
        const [negocio] = await tx
          .select({ config: schema.negocios.config })
          .from(schema.negocios)
          .where(eq(schema.negocios.tenantId, tenantId));
        const config = (negocio?.config ?? {}) as { inventario?: { controla_stock?: boolean } };
        const controlaStock = config.inventario?.controla_stock !== false;

        const codigo = codigoManual ?? (await siguienteCodigo(tx, tenantId, datos.nombre));

        const creado = await definirProducto(
          tx,
          tenantId,
          {
            id: codigo,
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
        if (!creado.ok) {
          const campo = creado.error.includes("código")
            ? "id"
            : creado.error.includes("nombre")
              ? "nombre"
              : creado.error.includes("categoría")
                ? "categoria"
                : creado.error.includes("precio")
                  ? "precio"
                  : creado.error.includes("mayoreo")
                    ? "mayoreo"
                    : undefined;
          return { ok: false as const, error: creado.error, campo };
        }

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
      return resultado;
    } catch (err) {
      if (esErrorUnico(err)) {
        if (codigoManual) {
          return { ok: false, error: `Ya existe un producto con el código ${codigoManual}.`, campo: "id" };
        }
        if (intento < intentos - 1) continue;
        return { ok: false, error: "No se pudo generar un código libre. Intente de nuevo." };
      }
      throw err;
    }
  }

  return { ok: false, error: "No se pudo crear el producto. Intente de nuevo." };
}

export const altaProducto = crearProducto;
