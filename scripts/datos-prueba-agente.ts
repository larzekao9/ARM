/**
 * Deja un negocio listo para probar el agente de WhatsApp con datos FICTICIOS:
 * - Formas de pago: QR de prueba («PRUEBA - NO PAGAR»), titular y cuenta ficticios, y efectivo.
 * - Tienda web encendida (si ya lo estaba, se respeta su enlace y su WhatsApp).
 * - Fotos de ejemplo («FOTO DE PRUEBA») para los productos que existan y aún no tengan foto.
 *
 * Las imágenes salen de scripts/fixtures (ver generar_imagenes_prueba.py): el QR del negocio es
 * `qr-pago-<tenantId>.png` si existe; si no, `qr-pago-prueba.png`. Se puede repetir: no duplica fotos.
 * Uso: npm run db:datos-prueba-agente [-- <tenantId>]   (por defecto casa-electro-andina-4215)
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pool } from "../arm/src/models/db";
import { cargarInformacionNegocio, guardarPagosNegocio, guardarTiendaNegocio, leerSlugTiendaActiva } from "../arm/src/models/negocio";
import { listarImagenesProducto, subirFotoProducto } from "../arm/src/models/catalogo";
import { leerCatalogo } from "../arm/src/models/datos";

const TENANT = process.argv[2] ?? "casa-electro-andina-4215";
const USUARIO = "script:datos-prueba-agente";
const FIXTURES = path.join(__dirname, "fixtures");

// Todo ficticio: no corresponde a ninguna cuenta ni teléfono real.
const CUENTA = "000-0000000-0-00";
const WHATSAPP_FICTICIO = "59170000000";
const TITULARES: Record<string, string> = {
  "ferreteria-prueba": "Ferretería El Tornillo Feliz S.R.L.",
  "casa-electro-andina-4215": "Casa Electro Andina S.R.L.",
};

function slugDe(nombre: string): string {
  return nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

async function main(): Promise<void> {
  const info = await cargarInformacionNegocio(TENANT);
  const titular = TITULARES[TENANT] ?? `${info.nombre} (prueba)`;
  const archivoQr = [`qr-pago-${TENANT}.png`, "qr-pago-prueba.png"].map((f) => path.join(FIXTURES, f)).find(existsSync);
  if (!archivoQr) throw new Error("Falta la imagen del QR en scripts/fixtures (genérela con generar_imagenes_prueba.py).");

  const pagos = await guardarPagosNegocio(
    TENANT,
    { qr: true, titular, cuenta: CUENTA, efectivo: true, imagenQr: readFileSync(archivoQr), confirmaVigencia: true },
    USUARIO,
  );
  if (!pagos.ok) throw new Error(`Formas de pago: ${pagos.error}`);
  console.log(`✅ ${info.nombre}: QR de prueba + efectivo (titular ${titular}, cuenta ${CUENTA}, ficticios)`);

  const slugActual = await leerSlugTiendaActiva(TENANT);
  if (slugActual) {
    console.log(`✅ Tienda web ya encendida en /tienda/${slugActual} (no se cambia)`);
  } else {
    const slug = slugDe(info.nombre);
    const tienda = await guardarTiendaNegocio(TENANT, { activa: true, slug, whatsapp: WHATSAPP_FICTICIO }, USUARIO);
    if (!tienda.ok) throw new Error(`Tienda web: ${tienda.error}`);
    console.log(`✅ Tienda web encendida en /tienda/${slug} (WhatsApp ficticio ${WHATSAPP_FICTICIO})`);
  }

  const carpeta = path.join(FIXTURES, "fotos-prueba");
  if (!existsSync(carpeta)) return;
  const existentes = new Set((await leerCatalogo(TENANT)).map((p) => p.id));
  let subidas = 0;
  for (const archivo of readdirSync(carpeta).filter((f) => f.endsWith(".png")).sort()) {
    const productoId = path.basename(archivo, ".png");
    if (!existentes.has(productoId) || (await listarImagenesProducto(TENANT, productoId)).length > 0) continue;
    const r = await subirFotoProducto(TENANT, {
      productoId,
      bytes: readFileSync(path.join(carpeta, archivo)),
      alt: "Foto de prueba",
      usuario: USUARIO,
    });
    if (!r.ok) throw new Error(`Foto de ${productoId}: ${r.error}`);
    subidas += 1;
  }
  console.log(`✅ Fotos de prueba subidas: ${subidas} (solo a productos de este negocio sin foto)`);
}

main()
  .catch((e) => {
    console.error("FALLÓ:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
