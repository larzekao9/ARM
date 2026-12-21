/**
 * Auditoría de `imagenes_producto`: detecta filas cuyo `imagen_ref` no cumple `NOMBRE_FOTO`
 * (`productos/<tenant>/<uuid>.<ext>`) o cuyo archivo no existe en el driver de almacenamiento activo.
 *
 * Uso:
 *   npm run fotos:revisar             → solo informa (no modifica nada)
 *   npm run fotos:revisar -- --borrar → elimina esas filas rotas/huérfanas y deja rastro en `auditoria`
 */
import { and, asc, eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { NOMBRE_FOTO, almacenActual, existeFotoProducto } from "../arm/src/models/almacen";

const borrar = process.argv.includes("--borrar");

function refValidaParaTenant(tenantId: string, ref: string): boolean {
  const partes = ref.split("/");
  return partes.length === 3 && partes[0] === "productos" && partes[1] === tenantId && NOMBRE_FOTO.test(partes[2]);
}

async function main() {
  const driver = almacenActual();
  const filas = await db
    .select({
      id: schema.imagenesProducto.id,
      tenantId: schema.imagenesProducto.tenantId,
      productoId: schema.imagenesProducto.productoId,
      imagenRef: schema.imagenesProducto.imagenRef,
    })
    .from(schema.imagenesProducto)
    .orderBy(asc(schema.imagenesProducto.tenantId), asc(schema.imagenesProducto.productoId), asc(schema.imagenesProducto.id));

  console.log(`Driver activo: ${driver.nombre}`);
  console.log(`Modo: ${borrar ? "BORRAR (elimina filas inválidas y registra en auditoria)" : "SOLO LECTURA (usa --borrar para limpiar)"}`);
  console.log(`Filas revisadas en imagenes_producto: ${filas.length}`);

  const hallazgos: Array<{ id: number; tenantId: string; productoId: string; imagenRef: string; motivo: string }> = [];

  for (const f of filas) {
    if (!refValidaParaTenant(f.tenantId, f.imagenRef)) {
      hallazgos.push({ ...f, motivo: "nombre_invalido" });
      continue;
    }
    const existe = await existeFotoProducto(f.imagenRef);
    if (!existe) {
      hallazgos.push({ ...f, motivo: "archivo_no_existe" });
    }
  }

  if (hallazgos.length === 0) {
    console.log("✅ No se encontraron filas rotas ni huérfanas.");
    return;
  }

  console.log(`\n⚠️  Se encontraron ${hallazgos.length} fila(s) con problemas:`);
  for (const h of hallazgos) {
    console.log(`  - id=${h.id} tenant=${h.tenantId} producto=${h.productoId} ref=${h.imagenRef} (${h.motivo})`);
  }

  if (!borrar) {
    console.log("\nNinguna fila fue modificada. Ejecuta con --borrar para eliminarlas y auditarlo.");
    return;
  }

  for (const h of hallazgos) {
    await db.transaction(async (tx) => {
      await tx
        .delete(schema.imagenesProducto)
        .where(and(eq(schema.imagenesProducto.tenantId, h.tenantId), eq(schema.imagenesProducto.id, h.id)));
      await tx.insert(schema.auditoria).values({
        tenantId: h.tenantId,
        quien: "cli:revisar-fotos",
        accion: "imagen_producto_huerfana_eliminada",
        entidad: "producto",
        entidadId: h.productoId,
        detalle: { imagenId: h.id, imagenRef: h.imagenRef, motivo: h.motivo },
      });
    });
  }
  console.log(`\n✅ Se eliminaron y auditaron ${hallazgos.length} fila(s).`);
}

main()
  .catch((e) => {
    console.error("FALLÓ fotos:revisar:", (e as Error).message);
    process.exit(1);
  })
  .finally(() => pool.end());
