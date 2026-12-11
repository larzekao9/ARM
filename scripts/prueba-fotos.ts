/**
 * Pruebas de FOTOS DE PRODUCTO (ARM): subir, límites, archivos falsos, aislamiento entre negocios,
 * quitar (borra el archivo) y la ruta pública que las sirve.
 * Uso: npm run prueba:fotos
 */
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { GET } from "../arm/src/app/api/publico/fotos/[tenant]/[archivo]/route";
import { MAX_FOTOS_POR_PRODUCTO, fotosDeProductos, quitarFotoProducto, subirFotoProducto } from "../arm/src/models/catalogo";
import { pool } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { leerFotoProducto } from "../arm/src/models/almacen";
import { raizProyecto } from "../packages/comun/src/raiz";

const TENANT = "demo-fotos";
const OTRO = "demo-fotos-otro";
let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

// PNG mínimo válido (1x1) y JPEG con cabecera real: lo que importa es la firma de bytes.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)]);
const ruta = (ref: string) => path.join(raizProyecto(), "local", "storage", ref);
const llamar = (tenant: string, archivo: string) => GET(new Request("http://x"), { params: Promise.resolve({ tenant, archivo }) });

async function limpiar(tenant: string) {
  await pool.query(`DO $$ DECLARE t text; p int; BEGIN
    FOR p IN 1..12 LOOP FOR t IN SELECT table_name FROM information_schema.columns WHERE column_name='tenant_id' AND table_schema='public' AND table_name <> 'negocios' LOOP
      BEGIN EXECUTE format('DELETE FROM %I WHERE tenant_id = %L', t, '${tenant}'); EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    END LOOP; END LOOP; DELETE FROM negocios WHERE tenant_id = '${tenant}'; END $$;`);
  rmSync(path.join(raizProyecto(), "local", "storage", "productos", tenant), { recursive: true, force: true });
}

async function main() {
  await sembrar(TENANT, "demo");
  await sembrar(OTRO, "demo");
  try {
    const prod = "HE-001";

    const a = await subirFotoProducto(TENANT, { productoId: prod, bytes: PNG, alt: "Frente", usuario: "dueno" });
    ok(a.ok, "sube una foto PNG");
    const b = await subirFotoProducto(TENANT, { productoId: prod, bytes: JPG, usuario: "dueno" });
    ok(b.ok, "sube una segunda foto JPG");
    const lista = (await fotosDeProductos(TENANT, [prod])).get(prod) ?? [];
    ok(lista.length === 2 && lista[0].alt === "Frente", "quedan 2 fotos en orden, con su descripción");
    ok(lista.every((f) => existsSync(ruta(f.imagenRef))), "los archivos existen en el almacén");

    const falsa = await subirFotoProducto(TENANT, { productoId: prod, bytes: Buffer.from("MZ esto no es una imagen"), usuario: "dueno" });
    ok(!falsa.ok, "un archivo que no es imagen se rechaza (aunque diga ser JPG)");
    const grande = await subirFotoProducto(TENANT, { productoId: prod, bytes: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), usuario: "dueno" });
    ok(!grande.ok, "una foto de más de 5 MB se rechaza");
    const inexistente = await subirFotoProducto(TENANT, { productoId: "NO-EXISTE", bytes: PNG, usuario: "dueno" });
    ok(!inexistente.ok, "no se sube foto a un producto que no existe");
    ok(((await fotosDeProductos(TENANT, ["NO-EXISTE"])).get("NO-EXISTE") ?? []).length === 0, "la foto rechazada no deja registro");

    for (let i = 0; i < MAX_FOTOS_POR_PRODUCTO - 2; i++) await subirFotoProducto(TENANT, { productoId: prod, bytes: PNG, usuario: "dueno" });
    const demas = await subirFotoProducto(TENANT, { productoId: prod, bytes: PNG, usuario: "dueno" });
    ok(!demas.ok, `el límite es ${MAX_FOTOS_POR_PRODUCTO} fotos por producto`);

    // Ruta pública
    const archivo = lista[0].imagenRef.split("/").pop()!;
    const r = await llamar(TENANT, archivo);
    ok(r.status === 200 && r.headers.get("content-type") === "image/png", "la ruta pública sirve la foto con su tipo");
    ok((await llamar(OTRO, archivo)).status === 404, "otro negocio no puede pedir la foto con su propio tenant");
    ok((await llamar(TENANT, "../../../etc/passwd")).status === 404, "una ruta con ../ no se sirve");
    ok((await llamar(TENANT, "00000000-0000-0000-0000-000000000000.png")).status === 404, "un nombre válido pero no registrado da 404");
    let leyo = true;
    try { leerFotoProducto(OTRO, archivo); } catch { leyo = false; }
    ok(!leyo, "no se lee una foto bajo el negocio equivocado");

    // Quitar
    ok(!(await quitarFotoProducto(OTRO, lista[0].id, "dueno")), "otro negocio no puede quitar mi foto");
    ok(await quitarFotoProducto(TENANT, lista[0].id, "dueno"), "quitar una foto propia funciona");
    ok(!existsSync(ruta(lista[0].imagenRef)), "al quitarla se borra también el archivo");
    ok((await llamar(TENANT, archivo)).status === 404, "una foto quitada deja de servirse");
    let sinPersona = false;
    try { await quitarFotoProducto(TENANT, lista[1].id, " "); } catch { sinPersona = true; }
    ok(sinPersona, "quitar exige una persona identificada");
  } finally {
    await limpiar(TENANT);
    await limpiar(OTRO);
    await pool.end();
  }
  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} comprobación(es) fallaron`);
  process.exit(fallos === 0 ? 0 : 1);
}
main();
