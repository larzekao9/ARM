/** Lectura de una tienda web para traer sus fotos. Empareja solo por código; nunca por parecido del nombre. */
export type TarjetaWeb = { slug: string; imagen: string };

const plano = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Enlaces a productos que llevan una imagen dentro: `<a href="/productos/x"> … <img src="…">`. */
export function tarjetasDePagina(html: string, base: string): TarjetaWeb[] {
  const sitio = new URL(base);
  const salida: TarjetaWeb[] = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const img = /<img\b[^>]*?\b(?:data-src|src)="([^"]+)"/i.exec(m[2]);
    if (!img) continue;
    let enlace: URL, imagen: URL;
    try {
      enlace = new URL(m[1].replace(/&amp;/g, "&"), sitio);
      imagen = new URL(img[1].replace(/&amp;/g, "&"), sitio);
    } catch {
      continue;
    }
    // Solo el mismo sitio, por https: una página no puede mandarnos a pedir otra dirección.
    if (enlace.host !== sitio.host || imagen.host !== sitio.host || imagen.protocol !== sitio.protocol) continue;
    const slug = enlace.pathname.split("/").filter(Boolean).pop() ?? "";
    if (slug && /\.(jpe?g|png|webp)$/i.test(imagen.pathname)) salida.push({ slug: slug.toLowerCase(), imagen: imagen.href });
  }
  return salida;
}

/** El código del producto al final de la dirección (`…-quabt033`). Si dos códigos calzan, gana el más largo. */
export function emparejarPorCodigo(tarjetas: TarjetaWeb[], codigos: string[]): Map<string, string> {
  const porPlano = codigos.map((c) => ({ c, p: plano(c) })).filter((x) => x.p.length >= 4).sort((a, b) => b.p.length - a.p.length);
  const res = new Map<string, string>();
  for (const t of tarjetas) {
    const hallado = porPlano.find((x) => t.slug === x.p || t.slug.endsWith(`-${x.p}`));
    if (hallado && !res.has(hallado.c)) res.set(hallado.c, t.imagen);
  }
  return res;
}
