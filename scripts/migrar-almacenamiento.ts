/**
 * Migra los archivos de `local/storage/` (`productos/` y `comprobantes/`) al driver Vercel Blob (`access: "private"`).
 *
 * Uso:
 *   npm run almacen:migrar             → simulacro (solo informa qué copiaría; no escribe nada)
 *   npm run almacen:migrar -- --aplicar → copia los archivos que aún no existen en Blob (idempotente; no borra el origen)
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { MIME_FOTO, crearAlmacenBlob, raizStorage, type NivelAcceso } from "../arm/src/models/almacen";

const aplicar = process.argv.includes("--aplicar");

function listarArchivos(dir: string, base: string): string[] {
  if (!existsSync(dir)) return [];
  const salida: string[] = [];
  for (const entrada of readdirSync(dir)) {
    const completo = path.join(dir, entrada);
    const st = statSync(completo);
    if (st.isDirectory()) {
      salida.push(...listarArchivos(completo, base));
    } else if (st.isFile()) {
      salida.push(path.relative(base, completo).split(path.sep).join("/"));
    }
  }
  return salida.sort();
}

function mimePorExt(ref: string): string {
  const ext = ref.split(".").pop()?.toLowerCase() ?? "";
  return MIME_FOTO[ext] ?? "application/octet-stream";
}

async function main() {
  const base = raizStorage();
  const carpetas: Array<{ nombre: string; acceso: NivelAcceso }> = [
    { nombre: "productos", acceso: "publico" },
    { nombre: "comprobantes", acceso: "privado" },
  ];

  const candidatos: Array<{ ref: string; acceso: NivelAcceso; bytes: number }> = [];
  for (const c of carpetas) {
    for (const ref of listarArchivos(path.join(base, c.nombre), base)) {
      candidatos.push({ ref, acceso: c.acceso, bytes: statSync(path.join(base, ref)).size });
    }
  }

  console.log(`Origen: ${base}`);
  console.log(`Modo: ${aplicar ? "APLICAR (copia a Vercel Blob sin borrar origen)" : "SIMULACRO (usa --aplicar para copiar)"}`);
  console.log(`Archivos encontrados: ${candidatos.length}`);

  if (candidatos.length === 0) {
    console.log("No hay archivos locales por migrar.");
    return;
  }

  if (!aplicar) {
    for (const item of candidatos) {
      console.log(`  [simulacro] ${item.ref} (${item.bytes} bytes, ${item.acceso})`);
    }
    return;
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim() && !process.env.VERCEL_OIDC_TOKEN?.trim()) {
    console.error("❌ Falta BLOB_READ_WRITE_TOKEN en el entorno para aplicar la migración a Vercel Blob.");
    process.exit(1);
  }

  const blob = crearAlmacenBlob();
  let copiados = 0;
  let omitidos = 0;
  let errores = 0;

  for (const item of candidatos) {
    try {
      const yaExiste = await blob.existe(item.ref, { acceso: item.acceso });
      if (yaExiste) {
        omitidos++;
        console.log(`  [ya existe] ${item.ref}`);
        continue;
      }
      const bytes = readFileSync(path.join(base, item.ref));
      await blob.guardar(item.ref, bytes, { mime: mimePorExt(item.ref), acceso: item.acceso });
      copiados++;
      console.log(`  [copiado]   ${item.ref}`);
    } catch (e) {
      errores++;
      console.error(`  [error]     ${item.ref}: ${(e as Error).message}`);
    }
  }

  console.log(`\nResumen → copiados: ${copiados} · ya existían: ${omitidos} · errores: ${errores}`);
  if (errores > 0) process.exit(1);
}

main().catch((e) => {
  console.error("FALLÓ migración de almacenamiento:", (e as Error).message);
  process.exit(1);
});
