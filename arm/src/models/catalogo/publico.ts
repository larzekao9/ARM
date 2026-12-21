import { and, asc, count, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { hayControlDeStock } from "@nova/contrato";
import { db, schema } from "../db";
import { NOMBRE_FOTO } from "../almacen";
import { fotosDeProductos, listarVariantes } from "./extra";

/**
 * Lecturas PÚBLICAS para la tienda web (docs/plan-tienda-web.md §4.3 y §4.6).
 * Reglas:
 * - Solo productos con `activo = true` y `visible_clientes = true`.
 * - Nunca devolver `stock` numérico, `stockMinimo`, `precio_mayoreo_desde_unidades` ni `tenant_id` en vistas o URLs.
 * - Sin `"use cache"`: el precio y la disponibilidad salen siempre de la base en ese momento.
 */

export const POR_PAGINA_TIENDA = 24;
const CODIGO_PRODUCTO_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Convierte el `slug` de una categoría (que puede tener espacios) en un segmento limpio para URL. */
export function slugUrlCategoria(slug: string): string {
  return slug.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

let avisoUrlPublicaMostrado = false;

/** Valida `ARM_URL_PUBLICA` para producción: obligatoria, con `https://` y sin `/` final. */
export function validarUrlPublicaProduccion(
  valor: string | undefined = process.env.ARM_URL_PUBLICA,
): { ok: true; base: string } | { ok: false; motivo: string } {
  const crudo = (valor ?? "").trim();
  if (!crudo) return { ok: false, motivo: "ARM_URL_PUBLICA no está definida; no se enviarán enlaces de la tienda." };
  if (!crudo.startsWith("https://")) {
    return { ok: false, motivo: "ARM_URL_PUBLICA debe empezar por https:// en producción; no se enviarán enlaces." };
  }
  if (crudo.endsWith("/")) {
    return { ok: false, motivo: "ARM_URL_PUBLICA no debe terminar en «/»; no se enviarán enlaces." };
  }
  try {
    const u = new URL(crudo);
    if (u.protocol !== "https:" || !u.host) {
      return { ok: false, motivo: "ARM_URL_PUBLICA no es una URL https válida; no se enviarán enlaces." };
    }
    return { ok: true, base: crudo };
  } catch {
    return { ok: false, motivo: "ARM_URL_PUBLICA no es una URL válida; no se enviarán enlaces." };
  }
}

/** Registra una sola vez el aviso de configuración si `ARM_URL_PUBLICA` falta o es inválida en producción. */
export function verificarUrlPublicaAlArrancar(): void {
  if (process.env.NODE_ENV !== "production" || avisoUrlPublicaMostrado) return;
  const r = validarUrlPublicaProduccion();
  if (!r.ok) {
    avisoUrlPublicaMostrado = true;
    console.warn(`[tienda] Aviso: ${r.motivo}`);
  }
}

/** Construye la URL absoluta de la tienda. En producción exige `ARM_URL_PUBLICA` con `https://` y sin `/` final; si falla, avisa y devuelve `null`. */
export function urlPublicaTienda(slug: string, ruta = ""): string | null {
  let base: string;
  if (process.env.NODE_ENV === "production") {
    const v = validarUrlPublicaProduccion();
    if (!v.ok) {
      verificarUrlPublicaAlArrancar();
      return null;
    }
    base = v.base;
  } else {
    const baseEnv = (process.env.ARM_URL_PUBLICA ?? "").trim().replace(/\/+$/, "");
    base = baseEnv || "http://localhost:3000";
  }
  const sufijo = ruta ? (ruta.startsWith("/") ? ruta : `/${ruta}`) : "";
  return `${base}/tienda/${encodeURIComponent(slug)}${sufijo}`;
}

export type NegocioPublico = {
  /** Uso interno del servidor: NUNCA se pinta ni va en una URL. */
  tenantId: string;
  slug: string;
  nombre: string;
  moneda: string;
  horarioTexto: string;
  direccion: string;
  mapaLink: string;
  whatsapp: string;
};

export type ResultadoSlug =
  | { tipo: "ok"; negocio: NegocioPublico }
  | { tipo: "redirigir"; slugActual: string }
  | { tipo: "no_existe" };

function conCiudadYPais(direccion: string, negocio: { ciudad?: string; pais?: string } | undefined): string {
  if (!direccion) return "";
  const extras = [negocio?.ciudad, negocio?.pais].filter((x): x is string => !!x && !direccion.toLowerCase().includes(x.toLowerCase()));
  return [direccion, ...extras].join(", ");
}

/** Resuelve un slug de tienda (actual o antiguo). Si la tienda está apagada, devuelve `no_existe`. */
export async function negocioPorSlug(slug: string): Promise<ResultadoSlug> {
  const limpio = slug.trim().toLowerCase();
  if (!limpio) return { tipo: "no_existe" };

  const [fila] = await db
    .select({
      tenantId: schema.negocios.tenantId,
      nombre: schema.negocios.nombre,
      moneda: schema.negocios.moneda,
      config: schema.negocios.config,
      ubicacion: schema.negocios.ubicacion,
      recojoDireccion: schema.negocios.recojoDireccion,
      recojoHorario: schema.negocios.recojoHorario,
      tiendaSlug: schema.negocios.tiendaSlug,
      tiendaActiva: schema.negocios.tiendaActiva,
    })
    .from(schema.tiendaSlugs)
    .innerJoin(schema.negocios, eq(schema.negocios.tenantId, schema.tiendaSlugs.tenantId))
    .where(eq(schema.tiendaSlugs.slug, limpio));

  if (!fila || !fila.tiendaActiva || !fila.tiendaSlug) return { tipo: "no_existe" };
  if (fila.tiendaSlug !== limpio) return { tipo: "redirigir", slugActual: fila.tiendaSlug };

  const config = (fila.config ?? {}) as {
    negocio?: { nombre?: string; ciudad?: string; pais?: string };
    horario_atencion?: { texto?: string };
    tienda?: { whatsapp?: string };
  };
  const ubicacion = (fila.ubicacion ?? null) as { direccion?: string; link?: string } | null;

  return {
    tipo: "ok",
    negocio: {
      tenantId: fila.tenantId,
      slug: fila.tiendaSlug,
      nombre: config.negocio?.nombre || fila.nombre || "",
      moneda: fila.moneda || "Bs",
      horarioTexto: config.horario_atencion?.texto || fila.recojoHorario || "",
      direccion: conCiudadYPais(ubicacion?.direccion || fila.recojoDireccion || "", config.negocio),
      mapaLink: ubicacion?.link ?? "",
      whatsapp: String(config.tienda?.whatsapp ?? ""),
    },
  };
}

export type CategoriaPublica = {
  nombre: string;
  slugUrl: string;
  total: number;
  fotoPortada: string | null;
};

/** Solo categorías con ≥1 producto publicable (`activo = true` y `visible_clientes = true`). */
export async function categoriasPublicas(tenantId: string): Promise<CategoriaPublica[]> {
  const filas = await db
    .select({
      id: schema.categorias.id,
      nombre: schema.categorias.nombre,
      slug: schema.categorias.slug,
      total: sql<number>`count(${schema.productos.id})::int`,
    })
    .from(schema.categorias)
    .innerJoin(
      schema.productos,
      and(
        eq(schema.productos.categoriaId, schema.categorias.id),
        eq(schema.productos.tenantId, tenantId),
        eq(schema.productos.activo, true),
        eq(schema.productos.visibleClientes, true),
      ),
    )
    .where(eq(schema.categorias.tenantId, tenantId))
    .groupBy(schema.categorias.id)
    .orderBy(asc(schema.categorias.nombre));

  if (filas.length === 0) return [];

  const catIds = filas.map((f) => f.id);
  const imgs = await db
    .select({
      categoriaId: schema.productos.categoriaId,
      imagenRef: schema.imagenesProducto.imagenRef,
    })
    .from(schema.imagenesProducto)
    .innerJoin(
      schema.productos,
      and(
        eq(schema.productos.tenantId, schema.imagenesProducto.tenantId),
        eq(schema.productos.id, schema.imagenesProducto.productoId),
      ),
    )
    .where(
      and(
        eq(schema.imagenesProducto.tenantId, tenantId),
        eq(schema.productos.activo, true),
        eq(schema.productos.visibleClientes, true),
        inArray(schema.productos.categoriaId, catIds),
      ),
    )
    .orderBy(asc(schema.productos.nombre), asc(schema.imagenesProducto.orden), asc(schema.imagenesProducto.id));

  const portadaPorCat = new Map<number, string>();
  for (const img of imgs) {
    if (portadaPorCat.has(img.categoriaId)) continue;
    const archivo = extraerArchivoFoto(tenantId, img.imagenRef);
    if (archivo) portadaPorCat.set(img.categoriaId, archivo);
  }

  return filas.map((f) => ({
    nombre: f.nombre,
    slugUrl: slugUrlCategoria(f.slug),
    total: f.total,
    fotoPortada: portadaPorCat.get(f.id) ?? null,
  }));
}

export type ProductoPublicoResumen = {
  codigo: string;
  nombre: string;
  marca: string;
  precioBs: number;
  disponible: boolean;
  foto: string | null;
  categoriaSlugUrl: string;
};

function extraerArchivoFoto(tenantId: string, imagenRef: string): string | null {
  const partes = imagenRef.split("/");
  if (partes.length !== 3 || partes[0] !== "productos" || partes[1] !== tenantId) return null;
  return NOMBRE_FOTO.test(partes[2]) ? partes[2] : null;
}

function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, "\\$&");
}

/** Lista paginada (24 por página, orden por nombre) de productos publicables. */
export async function productosPublicos(
  tenantId: string,
  f: { categoriaSlugUrl?: string; q?: string; pagina?: number } = {},
): Promise<{ productos: ProductoPublicoResumen[]; total: number }> {
  const condiciones = [
    eq(schema.productos.tenantId, tenantId),
    eq(schema.productos.activo, true),
    eq(schema.productos.visibleClientes, true),
  ];

  if (f.categoriaSlugUrl) {
    const cats = await db
      .select({ id: schema.categorias.id, slug: schema.categorias.slug })
      .from(schema.categorias)
      .where(eq(schema.categorias.tenantId, tenantId));
    const cat = cats.find((c) => slugUrlCategoria(c.slug) === f.categoriaSlugUrl);
    if (!cat) return { productos: [], total: 0 };
    condiciones.push(eq(schema.productos.categoriaId, cat.id));
  }

  const qLimpia = (f.q ?? "").trim().slice(0, 60);
  if (qLimpia) {
    const patron = `%${escaparLike(qLimpia)}%`;
    condiciones.push(or(ilike(schema.productos.nombre, patron), ilike(schema.productos.marca, patron))!);
  }

  const pagina = Math.max(1, Math.floor(Number(f.pagina) || 1));
  const where = and(...condiciones);

  const [[conteo], filas] = await Promise.all([
    db.select({ total: count() }).from(schema.productos).where(where),
    db
      .select({
        id: schema.productos.id,
        nombre: schema.productos.nombre,
        marca: schema.productos.marca,
        precioBs: schema.productos.precioBs,
        stock: schema.productos.stock,
        categoriaSlug: schema.categorias.slug,
      })
      .from(schema.productos)
      .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
      .where(where)
      .orderBy(asc(schema.productos.nombre), asc(schema.productos.id))
      .limit(POR_PAGINA_TIENDA)
      .offset((pagina - 1) * POR_PAGINA_TIENDA),
  ]);

  const fotos = await fotosDeProductos(
    tenantId,
    filas.map((p) => p.id),
  );

  const productos: ProductoPublicoResumen[] = filas.map((p) => {
    const primera = fotos.get(p.id)?.[0];
    return {
      codigo: p.id,
      nombre: p.nombre,
      marca: p.marca,
      precioBs: p.precioBs,
      disponible: !hayControlDeStock(p.stock) || p.stock > 0,
      foto: primera ? extraerArchivoFoto(tenantId, primera.imagenRef) : null,
      categoriaSlugUrl: slugUrlCategoria(p.categoriaSlug),
    };
  });

  return { productos, total: Number(conteo?.total ?? 0) };
}

export type EnlacesPublicosProducto = {
  /** Ficha del producto. */
  enlace: string | null;
  /** Página de su categoría en la tienda. */
  enlaceCategoria: string | null;
  /** URL pública de su primera foto. */
  foto: string | null;
};

/**
 * Enlaces públicos que el agente puede mandar de cada producto (ficha, categoría y primera foto).
 * Los arma el código; con la tienda apagada (`slugTienda` null) todos son null.
 */
export async function enlacesPublicosDeProductos(
  tenantId: string,
  slugTienda: string | null,
  productos: Array<{ id: string; categoria: string }>,
): Promise<Map<string, EnlacesPublicosProducto>> {
  const out = new Map<string, EnlacesPublicosProducto>();
  if (!slugTienda) {
    for (const p of productos) out.set(p.id, { enlace: null, enlaceCategoria: null, foto: null });
    return out;
  }
  const [cats, fotos] = await Promise.all([
    categoriasPublicas(tenantId),
    fotosDeProductos(
      tenantId,
      productos.map((p) => p.id),
    ),
  ]);
  const slugPorNombre = new Map(cats.map((c) => [c.nombre, c.slugUrl]));
  for (const p of productos) {
    const slugCat = slugPorNombre.get(p.categoria);
    const primera = fotos.get(p.id)?.[0];
    const archivo = primera ? extraerArchivoFoto(tenantId, primera.imagenRef) : null;
    out.set(p.id, {
      enlace: urlPublicaTienda(slugTienda, `/p/${encodeURIComponent(p.id)}`),
      enlaceCategoria: slugCat ? urlPublicaTienda(slugTienda, `/c/${encodeURIComponent(slugCat)}`) : null,
      foto: archivo ? urlPublicaTienda(slugTienda, `/foto/${encodeURIComponent(archivo)}`) : null,
    });
  }
  return out;
}

export type ProductoPublico = ProductoPublicoResumen & {
  descripcion: string;
  atributos: Record<string, string>;
  categoria: string;
  fotos: Array<{ archivo: string; alt: string | null }>;
  variantes: Array<{ nombre: string; precioBs: number; disponible: boolean }>;
};

/** Ficha pública de un producto por código (insensible a mayúsculas tras `decodeURIComponent`). */
export async function productoPublico(tenantId: string, codigo: string): Promise<ProductoPublico | null> {
  let decodificado: string;
  try {
    decodificado = decodeURIComponent(codigo).trim().toUpperCase();
  } catch {
    return null;
  }
  if (!CODIGO_PRODUCTO_RE.test(decodificado)) return null;

  const [fila] = await db
    .select({
      id: schema.productos.id,
      nombre: schema.productos.nombre,
      marca: schema.productos.marca,
      descripcion: schema.productos.descripcion,
      precioBs: schema.productos.precioBs,
      stock: schema.productos.stock,
      atributos: schema.productos.atributos,
      categoria: schema.categorias.nombre,
      categoriaSlug: schema.categorias.slug,
    })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(
      and(
        eq(schema.productos.tenantId, tenantId),
        sql`upper(${schema.productos.id}) = ${decodificado}`,
        eq(schema.productos.activo, true),
        eq(schema.productos.visibleClientes, true),
      ),
    );

  if (!fila) return null;

  const [mapaFotos, vars] = await Promise.all([
    fotosDeProductos(tenantId, [fila.id]),
    listarVariantes(tenantId, fila.id),
  ]);

  const fotosLista: Array<{ archivo: string; alt: string | null }> = [];
  for (const img of mapaFotos.get(fila.id) ?? []) {
    const archivo = extraerArchivoFoto(tenantId, img.imagenRef);
    if (archivo) fotosLista.push({ archivo, alt: img.alt });
  }

  const atributosRaw = (fila.atributos ?? {}) as Record<string, unknown>;
  const atributos: Record<string, string> = {};
  for (const [k, v] of Object.entries(atributosRaw)) {
    if (typeof v === "string" && v.trim()) atributos[k] = v.trim();
    else if (typeof v === "number" || typeof v === "boolean") atributos[k] = String(v);
  }

  const variantes = vars
    .filter((v) => v.activo)
    .map((v) => ({
      nombre: v.nombre,
      precioBs: v.precioBs ?? fila.precioBs,
      disponible: !hayControlDeStock(v.stock) || v.stock > 0,
    }));

  return {
    codigo: fila.id,
    nombre: fila.nombre,
    marca: fila.marca,
    precioBs: fila.precioBs,
    disponible: !hayControlDeStock(fila.stock) || fila.stock > 0,
    foto: fotosLista[0]?.archivo ?? null,
    categoriaSlugUrl: slugUrlCategoria(fila.categoriaSlug),
    descripcion: fila.descripcion,
    atributos,
    categoria: fila.categoria,
    fotos: fotosLista,
    variantes,
  };
}

/** Comprueba que la foto esté registrada en `imagenes_producto` para un producto publicable de ese negocio. */
export async function fotoPublicaRegistrada(tenantId: string, archivo: string): Promise<boolean> {
  if (!NOMBRE_FOTO.test(archivo)) return false;
  const [reg] = await db
    .select({ id: schema.imagenesProducto.id })
    .from(schema.imagenesProducto)
    .innerJoin(
      schema.productos,
      and(
        eq(schema.productos.tenantId, schema.imagenesProducto.tenantId),
        eq(schema.productos.id, schema.imagenesProducto.productoId),
      ),
    )
    .where(
      and(
        eq(schema.imagenesProducto.tenantId, tenantId),
        eq(schema.imagenesProducto.imagenRef, `productos/${tenantId}/${archivo}`),
        eq(schema.productos.activo, true),
        eq(schema.productos.visibleClientes, true),
      ),
    );
  return !!reg;
}
