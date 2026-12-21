/**
 * Pruebas de la TIENDA WEB PÚBLICA (docs/plan-tienda-web.md §4.9):
 * configuración de slug/WhatsApp, redirección de slug viejo, tienda apagada,
 * visibilidad, aislamiento, cero fuga de stock/tenant_id, ruta de foto, WhatsApp y categorías con espacio.
 * Uso: npm run prueba:tienda
 */
import { rmSync } from "node:fs";
import path from "node:path";
import { GET as getFotoTienda } from "../arm/src/app/tienda/[negocio]/foto/[archivo]/route";
import { enlaceWhatsApp, metadataProducto } from "../arm/src/controllers/tienda";
import { crearProducto } from "../arm/src/casos-de-uso/alta-producto";
import {
  categoriasPublicas,
  fijarActivo,
  fijarVisibleClientes,
  fotosDeProductos,
  negocioPorSlug,
  productoPublico,
  productosPublicos,
  subirFotoProducto,
  urlPublicaTienda,
  validarUrlPublicaProduccion,
} from "../arm/src/models/catalogo";
import { pool } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { guardarTiendaNegocio, leerConfiguracion } from "../arm/src/models/negocio";
import { raizProyecto } from "../packages/comun/src/raiz";

const TENANT_A = "demo-tienda-a";
const TENANT_B = "demo-tienda-b";
const SLUG_A1 = "ferreteria-don-jose-test";
const SLUG_A2 = "ferreteria-jose-nuevo-test";
const SLUG_B = "tienda-competencia-test";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const llamarFoto = (negocio: string, archivo: string) =>
  getFotoTienda(new Request("http://x"), { params: Promise.resolve({ negocio, archivo }) });

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

async function limpiar(tenant: string) {
  await pool.query(`DO $$ DECLARE t text; p int; BEGIN
    FOR p IN 1..12 LOOP FOR t IN SELECT table_name FROM information_schema.columns WHERE column_name='tenant_id' AND table_schema='public' AND table_name <> 'negocios' LOOP
      BEGIN EXECUTE format('DELETE FROM %I WHERE tenant_id = %L', t, '${tenant}'); EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    END LOOP; END LOOP; DELETE FROM negocios WHERE tenant_id = '${tenant}'; END $$;`);
  rmSync(path.join(raizProyecto(), "local", "storage", "productos", tenant), { recursive: true, force: true });
}

function inspeccionarFugas(valor: unknown, prohibidas: Set<string>, tenants: string[]): string[] {
  const hallazgos: string[] = [];
  const visitar = (v: unknown, ruta: string) => {
    if (v == null) return;
    if (typeof v === "string") {
      for (const t of tenants) {
        if (v.includes(t)) hallazgos.push(`valor en ${ruta} contiene "${t}"`);
      }
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((item, i) => visitar(item, `${ruta}[${i}]`));
      return;
    }
    if (typeof v === "object") {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (prohibidas.has(k)) hallazgos.push(`clave prohibida "${k}" en ${ruta}`);
        visitar(val, `${ruta}.${k}`);
      }
    }
  };
  visitar(valor, "$");
  return hallazgos;
}

async function main() {
  await limpiar(TENANT_A);
  await limpiar(TENANT_B);
  await sembrar(TENANT_A, "demo");
  await sembrar(TENANT_B, "demo");

  try {
    // 1. guardarTiendaNegocio: normalización, reservado, sin WhatsApp, duplicado
    const reservado = await guardarTiendaNegocio(TENANT_A, { activa: true, slug: "panel", whatsapp: "59171234567" }, "dueno@a");
    ok(!reservado.ok, "1. rechaza slug reservado ('panel')");

    const sinWa = await guardarTiendaNegocio(TENANT_A, { activa: true, slug: "Ferretería Don José Test", whatsapp: "" }, "dueno@a");
    ok(!sinWa.ok, "1. no permite encender la tienda sin WhatsApp");

    const norm = await guardarTiendaNegocio(TENANT_A, { activa: true, slug: "Ferretería Don José Test", whatsapp: "+591 7123-4567" }, "dueno@a");
    ok(norm.ok, "1. guarda slug normalizado y WhatsApp válido");
    const cfgA = await leerConfiguracion(TENANT_A);
    ok(cfgA?.tienda.slug === SLUG_A1 && cfgA?.tienda.activa === true && cfgA?.tienda.whatsapp === "59171234567", "1. normaliza «Ferretería Don José Test» → ferreteria-don-jose-test y limpia dígitos de WhatsApp");

    const dup = await guardarTiendaNegocio(TENANT_B, { activa: true, slug: SLUG_A1, whatsapp: "59170000002" }, "dueno@b");
    ok(!dup.ok && dup.error.includes("uso"), "1. rechaza slug duplicado de otro negocio");

    // 2. Cambio de slug: viejo redirige y sigue reservado
    const cambio = await guardarTiendaNegocio(TENANT_A, { activa: true, slug: SLUG_A2, whatsapp: "59171234567" }, "dueno@a");
    ok(cambio.ok, "2. permite cambiar el slug del negocio");
    const resViejo = await negocioPorSlug(SLUG_A1);
    ok(resViejo.tipo === "redirigir" && resViejo.slugActual === SLUG_A2, "2. slug viejo devuelve redirigir al slug actual");
    const robarViejo = await guardarTiendaNegocio(TENANT_B, { activa: true, slug: SLUG_A1, whatsapp: "59170000002" }, "dueno@b");
    ok(!robarViejo.ok, "2. otro negocio no puede tomar el slug viejo");

    // Subir fotos para pruebas 3, 5, 6 y 7
    const fotoARes = await subirFotoProducto(TENANT_A, { productoId: "HE-001", bytes: PNG, alt: "Frente A", usuario: "dueno@a" });
    ok(fotoARes.ok, "prepara foto en negocio A");
    const archivoA = (await fotosDeProductos(TENANT_A, ["HE-001"])).get("HE-001")![0].imagenRef.split("/").pop()!;

    await guardarTiendaNegocio(TENANT_B, { activa: true, slug: SLUG_B, whatsapp: "59170000002" }, "dueno@b");
    await crearProducto(
      TENANT_B,
      { id: "SOLO-B-99", nombre: "Producto Exclusivo B", categoria: "General", precioBs: 99, stock: 4 },
      "dueno@b",
    );
    const fotoBRes = await subirFotoProducto(TENANT_B, { productoId: "SOLO-B-99", bytes: PNG, usuario: "dueno@b" });
    ok(fotoBRes.ok, "prepara foto en negocio B");
    const archivoB = (await fotosDeProductos(TENANT_B, ["SOLO-B-99"])).get("SOLO-B-99")![0].imagenRef.split("/").pop()!;

    // 3. Tienda apagada → no_existe y foto 404
    await guardarTiendaNegocio(TENANT_A, { activa: false, slug: SLUG_A2, whatsapp: "59171234567" }, "dueno@a");
    ok((await negocioPorSlug(SLUG_A2)).tipo === "no_existe", "3. tienda apagada: negocioPorSlug → no_existe");
    ok((await negocioPorSlug(SLUG_A1)).tipo === "no_existe", "3. tienda apagada: slug viejo también → no_existe");
    ok((await llamarFoto(SLUG_A2, archivoA)).status === 404, "3. tienda apagada: ruta de foto → 404");

    // Re-encender A para el resto de pruebas
    await guardarTiendaNegocio(TENANT_A, { activa: true, slug: SLUG_A2, whatsapp: "59171234567" }, "dueno@a");

    // 4. Productos con activo=false o visible_clientes=false no aparecen ni por enlace directo
    await fijarActivo(TENANT_A, "HE-002", false, "dueno@a");
    await fijarVisibleClientes(TENANT_A, "HE-003", false, "dueno@a");
    const listaA = await productosPublicos(TENANT_A, { pagina: 1 });
    ok(
      !listaA.productos.some((p) => p.codigo === "HE-002" || p.codigo === "HE-003"),
      "4. productosPublicos excluye activo=false y visible_clientes=false",
    );
    ok((await productoPublico(TENANT_A, "HE-002")) === null, "4. productoPublico de activo=false → null");
    ok((await productoPublico(TENANT_A, "HE-003")) === null, "4. productoPublico de visible_clientes=false → null");

    // 5. Aislamiento entre negocios
    ok((await productoPublico(TENANT_A, "SOLO-B-99")) === null, "5. aislamiento: productoPublico(A, codigoDeB) → null");
    ok((await llamarFoto(SLUG_A2, archivoB)).status === 404, "5. aislamiento: foto de B pedida con slug de A → 404");

    // 6. Cero claves prohibidas ni fuga de tenant_id en objetos públicos
    const catsA = await categoriasPublicas(TENANT_A);
    const prodA = await productoPublico(TENANT_A, "he-001");
    ok(prodA !== null && prodA.codigo === "HE-001", "6. productoPublico resuelve código en minúsculas");
    const prohibidas = new Set(["stock", "stockMinimo", "stock_minimo", "precioMayoreoDesdeUnidades", "mayoreoDesdeUnidades", "tenantId", "tenant_id"]);
    const fugas = [
      ...inspeccionarFugas(catsA, prohibidas, [TENANT_A, TENANT_B]),
      ...inspeccionarFugas(listaA, prohibidas, [TENANT_A, TENANT_B]),
      ...inspeccionarFugas(prodA, prohibidas, [TENANT_A, TENANT_B]),
    ];
    ok(fugas.length === 0, `6. cero fuga de stock/mayoreo/tenant_id en salidas públicas${fugas.length ? ` (${fugas.join("; ")})` : ""}`);

    // 7. Ruta de foto: validación de nombre y 200 con Content-Type correcto
    ok((await llamarFoto(SLUG_A2, "../x.jpg")).status === 404, "7. ruta de foto: nombre con ../ → 404");
    const respFoto = await llamarFoto(SLUG_A2, archivoA);
    ok(
      respFoto.status === 200 && respFoto.headers.get("content-type") === "image/png",
      "7. ruta de foto: foto registrada → 200 con Content-Type image/png",
    );

    // 8. enlaceWhatsApp
    ok(
      enlaceWhatsApp("59171234567", "HE-002") === "https://wa.me/59171234567?text=Quiero%20el%20producto%20HE-002",
      "8. enlaceWhatsApp genera el texto fijo exacto",
    );
    ok(
      enlaceWhatsApp("59171234567", "HE-002", "Rojo") === "https://wa.me/59171234567?text=Quiero%20el%20producto%20HE-002%20(Rojo)",
      "8. enlaceWhatsApp incluye variante entre paréntesis",
    );

    // 9. Categoría con espacio en el slug resuelve por slugUrl
    await crearProducto(
      TENANT_A,
      { id: "EL-900", nombre: "Taladro Eléctrico Pro", categoria: "Herramientas Eléctricas", precioBs: 450, stock: 3 },
      "dueno@a",
    );
    const catsConEspacio = await categoriasPublicas(TENANT_A);
    const catElec = catsConEspacio.find((c) => c.slugUrl === "herramientas-electricas");
    const prodsElec = await productosPublicos(TENANT_A, { categoriaSlugUrl: "herramientas-electricas" });
    ok(
      !!catElec && prodsElec.productos.some((p) => p.codigo === "EL-900"),
      "9. categoría con espacio («Herramientas Eléctricas») resuelve por slugUrl «herramientas-electricas»",
    );

    // 10. ARM_URL_PUBLICA en producción y og:image con prefijo HTTPS
    ok(!validarUrlPublicaProduccion("").ok, "10. rechaza ARM_URL_PUBLICA vacía en producción");
    ok(!validarUrlPublicaProduccion("http://arm.ejemplo.com").ok, "10. rechaza ARM_URL_PUBLICA sin https:// en producción");
    ok(!validarUrlPublicaProduccion("https://arm.ejemplo.com/").ok, "10. rechaza ARM_URL_PUBLICA terminada en / en producción");
    ok(validarUrlPublicaProduccion("https://arm.ejemplo.com").ok, "10. acepta https://arm.ejemplo.com sin / final");

    const envNodePrev = process.env.NODE_ENV;
    const envUrlPrev = process.env.ARM_URL_PUBLICA;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      delete process.env.ARM_URL_PUBLICA;
      ok(urlPublicaTienda(SLUG_A2) === null, "10. en producción sin ARM_URL_PUBLICA devuelve null");
      process.env.ARM_URL_PUBLICA = "http://inseguro.test";
      ok(urlPublicaTienda(SLUG_A2) === null, "10. en producción con http:// devuelve null");
      process.env.ARM_URL_PUBLICA = "https://tienda.ejemplo.com/";
      ok(urlPublicaTienda(SLUG_A2) === null, "10. en producción con / final devuelve null");
      process.env.ARM_URL_PUBLICA = "https://tienda.ejemplo.com";
      ok(
        urlPublicaTienda(SLUG_A2, "/p/HE-001") === `https://tienda.ejemplo.com/tienda/${SLUG_A2}/p/HE-001`,
        "10. en producción con https:// válido arma la URL absoluta",
      );
      const metaProd = await metadataProducto(SLUG_A2, "HE-001");
      const ogImgs = metaProd.openGraph?.images;
      const primeraOg = Array.isArray(ogImgs) ? String(ogImgs[0] ?? "") : String(ogImgs ?? "");
      ok(
        primeraOg === `https://tienda.ejemplo.com/tienda/${SLUG_A2}/foto/${archivoA}`,
        "10. og:image de la ficha usa el prefijo HTTPS de ARM_URL_PUBLICA",
      );
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = envNodePrev;
      if (envUrlPrev === undefined) delete process.env.ARM_URL_PUBLICA;
      else process.env.ARM_URL_PUBLICA = envUrlPrev;
    }
  } finally {
    await limpiar(TENANT_A);
    await limpiar(TENANT_B);
    await pool.end();
  }

  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} comprobación(es) fallaron`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
