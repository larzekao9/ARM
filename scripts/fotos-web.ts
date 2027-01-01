/**
 * Trae las fotos de la tienda web del negocio y las pone en sus productos, por código.
 *   npm run fotos:web -- <tenant> <dirección del listado, p. ej. https://sitio.com/tienda?pagina=> [--guardar]
 * Sin --guardar solo cuenta. Salta los productos que ya tienen foto, así que se puede repetir. Va despacio a propósito.
 */
import { and, eq } from "drizzle-orm";
import { db, schema } from "../arm/src/models/db";
import { subirFotoProducto } from "../arm/src/models/catalogo";
import { emparejarPorCodigo, tarjetasDePagina, type TarjetaWeb } from "../arm/src/casos-de-uso/fotos-web";

const MAX_PAGINAS = 100, MAX_BYTES = 8 * 1024 * 1024;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function bajar(url: string, plazo: number): Promise<Buffer | null> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(plazo), redirect: "error", headers: { "User-Agent": "Mozilla/5.0 (importador de fotos)" } });
      if (r.ok && Number(r.headers.get("content-length") ?? 0) <= MAX_BYTES) {
        const b = Buffer.from(await r.arrayBuffer());
        return b.length <= MAX_BYTES ? b : null;
      }
      if (r.status < 500) return null;
    } catch {
      /* se reintenta */
    }
    await espera(2000 * (i + 1));
  }
  return null;
}

async function main() {
  const [tenant, listado] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const guardar = process.argv.includes("--guardar");
  if (!tenant || !/^https:\/\/[^\s]+$/.test(listado ?? "")) throw new Error("Uso: npm run fotos:web -- <tenant> <https://sitio/tienda?pagina=> [--guardar]");
  const prods = await db.select({ id: schema.productos.id, nombre: schema.productos.nombre }).from(schema.productos).where(and(eq(schema.productos.tenantId, tenant), eq(schema.productos.activo, true)));
  if (!prods.length) throw new Error("Ese negocio no tiene productos.");

  const tarjetas: TarjetaWeb[] = [], vistos = new Set<string>();
  for (let p = 1; p <= MAX_PAGINAS; p++) {
    const html = await bajar(`${listado}${p}`, 60_000);
    if (!html) { console.log(`página ${p}: no respondió`); break; }
    const nuevas = tarjetasDePagina(html.toString("utf8"), listado).filter((t) => !vistos.has(t.slug));
    nuevas.forEach((t) => vistos.add(t.slug));
    tarjetas.push(...nuevas);
    console.log(`página ${p}: ${nuevas.length} productos (${tarjetas.length} en total)`);
    if (nuevas.length === 0) break;
    await espera(500);
  }
  const fotos = emparejarPorCodigo(tarjetas, prods.map((p) => p.id));
  const con = new Set((await db.select({ id: schema.imagenesProducto.productoId }).from(schema.imagenesProducto).where(eq(schema.imagenesProducto.tenantId, tenant))).map((x) => x.id));
  const pendientes = [...fotos].filter(([c]) => !con.has(c));
  console.log(`En la web: ${tarjetas.length}. Coinciden por código: ${fotos.size} de ${prods.length} productos. Ya tenían foto: ${fotos.size - pendientes.length}.`);
  console.log("En la web pero no en la lista:", tarjetas.filter((t) => ![...fotos.values()].includes(t.imagen)).map((t) => t.slug).slice(0, 8).join(", ") || "ninguno");
  if (!guardar) return;

  const nombre = new Map(prods.map((p) => [p.id, p.nombre]));
  let bien = 0, mal = 0;
  const cola = [...pendientes];
  await Promise.all([0, 1].map(async () => {
    for (let x = cola.shift(); x; x = cola.shift()) {
      const b = await bajar(x[1], 30_000);
      const r = b ? await subirFotoProducto(tenant, { productoId: x[0], bytes: b, alt: nombre.get(x[0]), usuario: "fotos de la web" }) : { ok: false as const, error: "no se pudo bajar" };
      if (r.ok) bien++;
      else { mal++; if (mal <= 10) console.log(`  ${x[0]}: ${r.error}`); }
      if ((bien + mal) % 50 === 0) console.log(`fotos: ${bien} guardadas, ${mal} con problema, quedan ${cola.length}`);
      await espera(200);
    }
  }));
  console.log(`LISTO: ${bien} fotos guardadas, ${mal} con problema.`);
}
main().then(() => process.exit(0), (e) => { console.error("ERROR", e.message); process.exit(1); });
