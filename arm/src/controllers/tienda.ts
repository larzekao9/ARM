import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import type { OfertaEnProducto } from "@nova/contrato";
import {
  POR_PAGINA_TIENDA,
  categoriasPublicas,
  negocioPorSlug,
  productoPublico,
  productosPublicos,
  urlPublicaTienda,
  type CategoriaPublica,
  type NegocioPublico,
  type ProductoPublico,
  type ProductoPublicoResumen,
} from "@/models/catalogo";
import { mejorOfertaPorProducto } from "@/models/ofertas";

/**
 * Controlador de la tienda web pública (docs/plan-tienda-web.md §4.4).
 * Resuelve slugs (404 / redirección permanente) y nunca expone `tenantId` a las vistas.
 */

export type NegocioVista = Omit<NegocioPublico, "tenantId">;
export type ProductoPublicoResumenConOferta = ProductoPublicoResumen & { oferta?: OfertaEnProducto | null };
export type ProductoPublicoConOferta = ProductoPublico & { oferta?: OfertaEnProducto | null };

export type VistaTienda = {
  negocio: NegocioVista;
  categorias: CategoriaPublica[];
  productos: ProductoPublicoResumenConOferta[];
  total: number;
  pagina: number;
  totalPaginas: number;
  q: string;
};

export type VistaCategoria = {
  negocio: NegocioVista;
  categorias: CategoriaPublica[];
  categoriaActual: CategoriaPublica;
  productos: ProductoPublicoResumenConOferta[];
  total: number;
  pagina: number;
  totalPaginas: number;
};

export type VistaProducto = {
  negocio: NegocioVista;
  categorias: CategoriaPublica[];
  producto: ProductoPublicoConOferta;
};

const ROBOTS_NOINDEX = { index: false, follow: false } as const;

function sinTenant(n: NegocioPublico): NegocioVista {
  const { tenantId: _omit, ...publico } = n;
  void _omit;
  return publico;
}

function conQuery(ruta: string, f: { q?: string; pagina?: number }): string {
  const params = new URLSearchParams();
  if (f.q?.trim()) params.set("q", f.q.trim());
  if (f.pagina && f.pagina > 1) params.set("pagina", String(f.pagina));
  const qs = params.toString();
  return qs ? `${ruta}?${qs}` : ruta;
}

function precioTexto(moneda: string, precioBs: number): string {
  const n = Number.isInteger(precioBs) ? String(precioBs) : precioBs.toFixed(2);
  return `${moneda} ${n}`;
}

function textoUnaLinea(t: string, max = 140): string {
  return t.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Texto fijo «Quiero el producto <CÓDIGO>» (+ variante opcional): la Etapa 2 depende de él. */
export function enlaceWhatsApp(whatsapp: string, codigo: string, variante?: string): string {
  const soloDigitos = whatsapp.replace(/\D/g, "");
  const texto = `Quiero el producto ${codigo}` + (variante ? ` (${variante})` : "");
  return `https://wa.me/${soloDigitos}?text=${encodeURIComponent(texto)}`;
}

async function resolverNegocio(slug: string, destinoRedireccion: (slugActual: string) => string): Promise<NegocioPublico> {
  const r = await negocioPorSlug(slug);
  if (r.tipo === "no_existe") notFound();
  if (r.tipo === "redirigir") permanentRedirect(destinoRedireccion(r.slugActual));
  return r.negocio;
}

export async function cargarTienda(slug: string, f: { q?: string; pagina?: number } = {}): Promise<VistaTienda> {
  const pagina = Math.max(1, Math.floor(Number(f.pagina) || 1));
  const q = (f.q ?? "").trim().slice(0, 60);
  const negocio = await resolverNegocio(slug, (actual) => conQuery(`/tienda/${encodeURIComponent(actual)}`, { q, pagina }));

  const [categorias, { productos, total }] = await Promise.all([
    categoriasPublicas(negocio.tenantId),
    productosPublicos(negocio.tenantId, { q, pagina }),
  ]);
  const ofertas = await mejorOfertaPorProducto(
    negocio.tenantId,
    productos.map((p) => ({ id: p.codigo, precio_bs: p.precioBs })),
  );

  return {
    negocio: sinTenant(negocio),
    categorias,
    productos: productos.map((p) => ({ ...p, oferta: ofertas.get(p.codigo) ?? null })),
    total,
    pagina,
    totalPaginas: Math.max(1, Math.ceil(total / POR_PAGINA_TIENDA)),
    q,
  };
}

export async function cargarCategoria(slug: string, cat: string, paginaInput?: number): Promise<VistaCategoria> {
  const pagina = Math.max(1, Math.floor(Number(paginaInput) || 1));
  const negocio = await resolverNegocio(slug, (actual) =>
    conQuery(`/tienda/${encodeURIComponent(actual)}/c/${encodeURIComponent(cat)}`, { pagina }),
  );

  const categorias = await categoriasPublicas(negocio.tenantId);
  const categoriaActual = categorias.find((c) => c.slugUrl === cat);
  if (!categoriaActual) notFound();

  const { productos, total } = await productosPublicos(negocio.tenantId, { categoriaSlugUrl: cat, pagina });
  const ofertas = await mejorOfertaPorProducto(
    negocio.tenantId,
    productos.map((p) => ({ id: p.codigo, precio_bs: p.precioBs })),
  );

  return {
    negocio: sinTenant(negocio),
    categorias,
    categoriaActual,
    productos: productos.map((p) => ({ ...p, oferta: ofertas.get(p.codigo) ?? null })),
    total,
    pagina,
    totalPaginas: Math.max(1, Math.ceil(total / POR_PAGINA_TIENDA)),
  };
}

export async function cargarProducto(slug: string, codigo: string): Promise<VistaProducto> {
  const negocio = await resolverNegocio(
    slug,
    (actual) => `/tienda/${encodeURIComponent(actual)}/p/${encodeURIComponent(codigo)}`,
  );

  const [producto, categorias] = await Promise.all([
    productoPublico(negocio.tenantId, codigo),
    categoriasPublicas(negocio.tenantId),
  ]);
  if (!producto) notFound();

  const ofertas = await mejorOfertaPorProducto(negocio.tenantId, [
    { id: producto.codigo, precio_bs: producto.precioBs },
  ]);

  return {
    negocio: sinTenant(negocio),
    categorias,
    producto: { ...producto, oferta: ofertas.get(producto.codigo) ?? null },
  };
}

export async function metadataTienda(slug: string): Promise<Metadata> {
  const r = await negocioPorSlug(slug);
  if (r.tipo === "no_existe") notFound();
  if (r.tipo === "redirigir") permanentRedirect(`/tienda/${encodeURIComponent(r.slugActual)}`);

  const { negocio } = r;
  const categorias = await categoriasPublicas(negocio.tenantId);
  const primeraFoto = categorias.find((c) => c.fotoPortada)?.fotoPortada ?? null;
  const imagen = primeraFoto ? urlPublicaTienda(negocio.slug, `/foto/${primeraFoto}`) : null;
  const descripcion = textoUnaLinea(
    `Catálogo de ${negocio.nombre}${negocio.direccion ? ` · ${negocio.direccion}` : ""}`,
  );

  return {
    title: negocio.nombre,
    description: descripcion,
    robots: ROBOTS_NOINDEX,
    openGraph: {
      title: negocio.nombre,
      description: descripcion,
      ...(imagen ? { images: [imagen] } : {}),
    },
  };
}

export async function metadataCategoria(slug: string, cat: string): Promise<Metadata> {
  const r = await negocioPorSlug(slug);
  if (r.tipo === "no_existe") notFound();
  if (r.tipo === "redirigir") permanentRedirect(`/tienda/${encodeURIComponent(r.slugActual)}/c/${encodeURIComponent(cat)}`);

  const { negocio } = r;
  const categorias = await categoriasPublicas(negocio.tenantId);
  const categoriaActual = categorias.find((c) => c.slugUrl === cat);
  if (!categoriaActual) notFound();

  const imagen = categoriaActual.fotoPortada ? urlPublicaTienda(negocio.slug, `/foto/${categoriaActual.fotoPortada}`) : null;
  const title = `${categoriaActual.nombre} · ${negocio.nombre}`;
  const descripcion = textoUnaLinea(`${categoriaActual.nombre} en ${negocio.nombre} (${categoriaActual.total} productos).`);

  return {
    title,
    description: descripcion,
    robots: ROBOTS_NOINDEX,
    openGraph: {
      title,
      description: descripcion,
      ...(imagen ? { images: [imagen] } : {}),
    },
  };
}

export async function metadataProducto(slug: string, codigo: string): Promise<Metadata> {
  const r = await negocioPorSlug(slug);
  if (r.tipo === "no_existe") notFound();
  if (r.tipo === "redirigir") permanentRedirect(`/tienda/${encodeURIComponent(r.slugActual)}/p/${encodeURIComponent(codigo)}`);

  const { negocio } = r;
  const producto = await productoPublico(negocio.tenantId, codigo);
  if (!producto) notFound();

  const title = `${producto.nombre} · ${negocio.nombre}`;
  const descLimpia = textoUnaLinea(producto.descripcion, 140);
  const precio = precioTexto(negocio.moneda, producto.precioBs);
  const descripcion = descLimpia ? `${precio} · ${descLimpia}` : precio;
  const imagen = producto.foto ? urlPublicaTienda(negocio.slug, `/foto/${producto.foto}`) : null;

  return {
    title,
    description: descripcion,
    robots: ROBOTS_NOINDEX,
    openGraph: {
      title,
      description: descripcion,
      ...(imagen ? { images: [imagen] } : {}),
    },
  };
}
