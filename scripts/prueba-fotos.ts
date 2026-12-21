/**
 * Pruebas de FOTOS DE PRODUCTO (ARM): subir, límites, archivos falsos, aislamiento entre negocios,
 * quitar (borra el archivo) y la ruta pública que las sirve.
 * Uso: npm run prueba:fotos
 */
import { existsSync, rmSync } from "node:fs";
import { BlobNotFoundError } from "@vercel/blob";
import path from "node:path";
import { GET } from "../arm/src/app/api/publico/fotos/[tenant]/[archivo]/route";
import { MAX_FOTOS_POR_PRODUCTO, codigoDesdeNombreArchivo, fotosDeProductos, quitarFotoProducto, subirFotoProducto, subirFotosEnLote } from "../arm/src/models/catalogo";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import { eq, and } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import {
  borrarFotoProducto,
  crearAlmacenBlob,
  existeFotoProducto,
  fijarAlmacenParaPruebas,
  guardarFotoProducto,
  guardarImagenPrivada,
  leerFotoProducto,
  leerImagenPrivada,
  type ClienteBlob,
} from "../arm/src/models/almacen";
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
    ok(!falsa.ok && falsa.motivo === "archivo_invalido", "un archivo que no es imagen se rechaza con motivo archivo_invalido");
    const grande = await subirFotoProducto(TENANT, { productoId: prod, bytes: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), usuario: "dueno" });
    ok(!grande.ok && grande.motivo === "archivo_invalido", "una foto de más de 5 MB se rechaza con motivo archivo_invalido");
    const inexistente = await subirFotoProducto(TENANT, { productoId: "NO-EXISTE", bytes: PNG, usuario: "dueno" });
    ok(!inexistente.ok && inexistente.motivo === "producto_no_existe", "no se sube foto a un producto que no existe (motivo producto_no_existe)");
    ok(((await fotosDeProductos(TENANT, ["NO-EXISTE"])).get("NO-EXISTE") ?? []).length === 0, "la foto rechazada no deja registro");

    for (let i = 0; i < MAX_FOTOS_POR_PRODUCTO - 2; i++) await subirFotoProducto(TENANT, { productoId: prod, bytes: PNG, usuario: "dueno" });
    const demas = await subirFotoProducto(TENANT, { productoId: prod, bytes: PNG, usuario: "dueno" });
    ok(!demas.ok && demas.motivo === "limite_fotos", `el límite es ${MAX_FOTOS_POR_PRODUCTO} fotos por producto (motivo limite_fotos)`);

    // Ruta pública
    const archivo = lista[0].imagenRef.split("/").pop()!;
    const r = await llamar(TENANT, archivo);
    ok(r.status === 200 && r.headers.get("content-type") === "image/png", "la ruta pública sirve la foto con su tipo");
    ok((await llamar(OTRO, archivo)).status === 404, "otro negocio no puede pedir la foto con su propio tenant");
    ok((await llamar(TENANT, "../../../etc/passwd")).status === 404, "una ruta con ../ no se sirve");
    ok((await llamar(TENANT, "00000000-0000-0000-0000-000000000000.png")).status === 404, "un nombre válido pero no registrado da 404");
    let leyo = true;
    try { await leerFotoProducto(OTRO, archivo); } catch { leyo = false; }
    ok(!leyo, "no se lee una foto bajo el negocio equivocado");

    // Quitar
    ok(!(await quitarFotoProducto(OTRO, lista[0].id, "dueno")), "otro negocio no puede quitar mi foto");
    ok(await quitarFotoProducto(TENANT, lista[0].id, "dueno"), "quitar una foto propia funciona");
    ok(!existsSync(ruta(lista[0].imagenRef)), "al quitarla se borra también el archivo");
    ok((await llamar(TENANT, archivo)).status === 404, "una foto quitada deja de servirse");
    let sinPersona = false;
    try { await quitarFotoProducto(TENANT, lista[1].id, " "); } catch { sinPersona = true; }
    ok(sinPersona, "quitar exige una persona identificada");

    // Subida en lote (Etapa 0 §3.3)
    ok(codigoDesdeNombreArchivo("he-002.jpg") === "HE-002", "extrae código en mayúsculas del nombre de archivo");
    ok(codigoDesdeNombreArchivo("he-002 (1).png") === null, "descarta nombres con espacios o paréntesis (no adivina)");

    await crearProducto(
      OTRO,
      {
        id: "SOLO-OTRO-1",
        nombre: "Producto exclusivo otro negocio",
        categoria: "General",
        precioBs: 50,
        stock: 5,
      },
      "dueno",
    );

    const lote1 = await subirFotosEnLote(
      TENANT,
      [
        { nombre: "HE-002.jpg", bytes: JPG },
        { nombre: "NOEXISTE.jpg", bytes: JPG },
        { nombre: "texto.jpg", bytes: Buffer.from("esto es texto plano, no una imagen") },
        { nombre: "he-002 (1).png", bytes: PNG },
        { nombre: "SOLO-OTRO-1.jpg", bytes: JPG },
      ],
      "dueno",
    );
    ok(lote1.ok && lote1.subidas === 1 && lote1.errores.length === 4, "lote mixto: 1 subida y 4 errores con su motivo");
    ok(lote1.errores.find((e) => e.archivo === "NOEXISTE.jpg")?.motivo === "producto_no_existe", "lote: producto inexistente → producto_no_existe");
    ok(lote1.errores.find((e) => e.archivo === "texto.jpg")?.motivo === "archivo_invalido", "lote: archivo falso → archivo_invalido");
    ok(lote1.errores.find((e) => e.archivo === "he-002 (1).png")?.motivo === "producto_no_existe", "lote: nombre con sufijo (1) descartado");
    ok(lote1.errores.find((e) => e.archivo === "SOLO-OTRO-1.jpg")?.motivo === "producto_no_existe", "lote: producto de otro negocio → producto_no_existe");

    // Límite de fotos en lote sobre HE-002 (ya tiene 1 foto)
    const paraLlenar = Array.from({ length: MAX_FOTOS_POR_PRODUCTO }, () => ({ nombre: "HE-002.png", bytes: PNG }));
    const loteLim = await subirFotosEnLote(TENANT, paraLlenar, "dueno");
    ok(
      loteLim.subidas === MAX_FOTOS_POR_PRODUCTO - 1 &&
        loteLim.errores.length === 1 &&
        loteLim.errores[0].motivo === "limite_fotos",
      "lote: respeta el límite de fotos por producto y reporta limite_fotos",
    );

    // Producto con código en minúsculas en la BD: el archivo en mayúsculas o minúsculas lo encuentra y guarda con el id real
    const [catDemo] = await db.select({ id: schema.categorias.id }).from(schema.categorias).where(eq(schema.categorias.tenantId, TENANT)).limit(1);
    await db.insert(schema.productos).values({
      tenantId: TENANT,
      id: "he-min-1",
      nombre: "Producto código minúsculas",
      categoriaId: catDemo.id,
      marca: "",
      descripcion: "",
      precioBs: 25,
      stock: 2,
      mayoreoDesdeUnidades: 10,
    });
    const loteMin = await subirFotosEnLote(TENANT, [{ nombre: "HE-MIN-1.jpg", bytes: JPG }], "dueno");
    const fotosMin = (await fotosDeProductos(TENANT, ["he-min-1"])).get("he-min-1") ?? [];
    ok(
      loteMin.subidas === 1 && loteMin.errores.length === 0 && fotosMin.length === 1,
      "lote: producto con código en minúsculas («he-min-1») sube usando su id real",
    );

    // Driver blob simulado (sin red): fotos y archivos privados pasan con access="private"
    const memoriaBlob = new Map<string, { bytes: Buffer; contentType: string; access: string }>();
    const clienteSimulado: ClienteBlob = {
      async put(pathname, body, opts) {
        memoriaBlob.set(pathname, { bytes: Buffer.from(body), contentType: opts.contentType, access: opts.access });
        return { pathname };
      },
      async get(pathname, opts) {
        if (opts.access !== "private") return null;
        const item = memoriaBlob.get(pathname);
        if (!item) return null;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(item.bytes));
            controller.close();
          },
        });
        return { statusCode: 200, stream };
      },
      async head(pathname) {
        if (!memoriaBlob.has(pathname)) throw new BlobNotFoundError();
        return { pathname };
      },
      async del(pathname) {
        memoriaBlob.delete(pathname);
      },
    };

    fijarAlmacenParaPruebas(crearAlmacenBlob(clienteSimulado));
    try {
      const refBlob = await guardarFotoProducto(TENANT, PNG);
      const archBlob = refBlob.split("/").pop()!;
      ok(
        refBlob.startsWith(`productos/${TENANT}/`) && memoriaBlob.get(refBlob)?.access === "private",
        "blob simulado: guarda foto manteniendo formato productos/<tenant>/<uuid>.<ext> con access='private'",
      );
      ok((await existeFotoProducto(refBlob)) === true, "blob simulado: existeFotoProducto devuelve true");
      ok((await leerFotoProducto(TENANT, archBlob)).equals(PNG), "blob simulado: lee los mismos bytes de la foto");
      await borrarFotoProducto(refBlob);
      ok((await existeFotoProducto(refBlob)) === false, "blob simulado: borra la foto correctamente");

      // Un fallo del servicio (red, permisos, límite) NO es «no existe»: debe propagarse para que fotos:revisar no borre filas buenas.
      const fallaRed = { ...clienteSimulado, async head(): Promise<never> { throw new Error("ECONNRESET"); } };
      fijarAlmacenParaPruebas(crearAlmacenBlob(fallaRed));
      let propagado = false;
      try { await existeFotoProducto(refBlob); } catch { propagado = true; }
      ok(propagado, "blob simulado: un fallo del servicio se propaga (no se confunde con «no existe»)");
      fijarAlmacenParaPruebas(crearAlmacenBlob(clienteSimulado));

      const privBlob = await guardarImagenPrivada(TENANT, JPG);
      ok(
        privBlob.ref.startsWith(`comprobantes/${TENANT}/`) && memoriaBlob.get(privBlob.ref)?.access === "private",
        "blob simulado: QR/comprobantes se guardan con access='private' (sin URL pública)",
      );
      ok((await leerImagenPrivada(privBlob.ref)).equals(JPG), "blob simulado: lee bytes de imagen privada");
    } finally {
      fijarAlmacenParaPruebas(null);
    }
  } finally {
    await limpiar(TENANT);
    await limpiar(OTRO);
    await pool.end();
  }
  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} comprobación(es) fallaron`);
  process.exit(fallos === 0 ? 0 : 1);
}
main();
