import { MONEDA_DEFECTO, formatearMonto } from "@nova/comun/moneda";
import { redondear } from "@nova/contrato";

/**
 * Cálculo puro de ofertas (D1–D8): sin base de datos ni `new Date()` interno.
 * Recibe las líneas, las ofertas candidatas, el instante `ahora` y la zona horaria del negocio.
 */

export const ZONA_HORARIA_OFERTAS_DEFECTO = "America/La_Paz";

export type TipoOferta = "porcentaje" | "monto" | "precio_especial" | "lleva_paga";
export type AlcanceOferta = "producto" | "categoria" | "tienda";
export type EstadoOferta = "vigente" | "programada" | "vencida" | "pausada";

export type OfertaParaCalculo = {
  id: number;
  nombre: string;
  tipo: TipoOferta;
  valor: number | null;
  lleva: number | null;
  paga: number | null;
  alcance: AlcanceOferta;
  desdeUnidades: number;
  inicia: Date;
  termina: Date | null;
  activa: boolean;
  productoIds?: string[];
  categoriaIds?: number[];
  /** Moneda del negocio, para escribir la etiqueta. */
  moneda?: string;
};

export type LineaParaOferta = {
  productoId: string;
  categoriaId: number;
  precio_bs: number;
  cantidad: number;
};

export type OfertaAplicada = {
  id: number;
  nombre: string;
  etiqueta: string;
};

export type LineaConOferta = {
  productoId: string;
  precio_lista_bs: number;
  descuento_bs: number;
  precio_unitario_bs: number;
  subtotal_bs: number;
  oferta: OfertaAplicada | null;
};

function zonaValida(z?: string | null): string {
  if (!z || !z.trim() || z.length > 60) return ZONA_HORARIA_OFERTAS_DEFECTO;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: z.trim() });
    return z.trim();
  } catch {
    return ZONA_HORARIA_OFERTAS_DEFECTO;
  }
}

/** Día calendario (YYYY-MM-DD) de `fecha` en la zona horaria del negocio (D6). */
export function diaEnZona(fecha: Date, zonaHoraria?: string | null): string {
  return fecha.toLocaleDateString("en-CA", { timeZone: zonaValida(zonaHoraria) });
}

/** Formatea un monto en bolivianos al estilo local: `1.199,00` (o `50` si es entero con `sinDecimalesEntero`). */
export function formatearBs(n: number, sinDecimalesEntero = false): string {
  const r = redondear(n);
  if (sinDecimalesEntero && Number.isInteger(r)) {
    return r.toLocaleString("es-BO", { maximumFractionDigits: 0 });
  }
  return r.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** En bolivianos conserva el «Bs 50» corto de siempre; las demás monedas usan su formato. */
const etiquetaMonto = (n: number, moneda?: string, corto = false) =>
  moneda && moneda !== MONEDA_DEFECTO ? formatearMonto(redondear(n), moneda) : `Bs ${formatearBs(n, corto)}`;

/** Texto corto para mostrar una oferta al cliente o en el panel. */
export function etiquetaDeOferta(
  oferta: Pick<OfertaParaCalculo, "tipo" | "valor" | "lleva" | "paga" | "moneda">,
): string {
  switch (oferta.tipo) {
    case "porcentaje": {
      const v = redondear(Number(oferta.valor ?? 0));
      const txt = Number.isInteger(v) ? String(v) : String(v).replace(".", ",");
      return `${txt}% menos`;
    }
    case "monto":
      return `${etiquetaMonto(Number(oferta.valor ?? 0), oferta.moneda, true)} menos`;
    case "precio_especial":
      return `a ${etiquetaMonto(Number(oferta.valor ?? 0), oferta.moneda)}`;
    case "lleva_paga":
      return `lleva ${oferta.lleva ?? 0}, paga ${oferta.paga ?? 0}`;
  }
}

/** Estado de una oferta en `ahora` según la zona horaria del negocio (D6). */
export function estadoDeOferta(
  oferta: Pick<OfertaParaCalculo, "activa" | "inicia" | "termina">,
  ahora: Date,
  zonaHoraria?: string | null,
): EstadoOferta {
  if (!oferta.activa) return "pausada";
  const hoy = diaEnZona(ahora, zonaHoraria);
  const inicio = diaEnZona(oferta.inicia, zonaHoraria);
  if (hoy < inicio) return "programada";
  if (oferta.termina !== null) {
    const fin = diaEnZona(oferta.termina, zonaHoraria);
    if (hoy > fin) return "vencida";
  }
  return "vigente";
}

/** true si la oferta está activa y dentro de su vigencia (`inicia` incluido, `termina` incluido hasta 23:59:59). */
export function estaVigente(
  oferta: Pick<OfertaParaCalculo, "activa" | "inicia" | "termina">,
  ahora: Date,
  zonaHoraria?: string | null,
): boolean {
  return estadoDeOferta(oferta, ahora, zonaHoraria) === "vigente";
}

/** Descuento total en Bs que produce una oferta sobre una línea (D2, D4). Nunca mayor al bruto ni negativo. */
export function calcularDescuentoLinea(
  precioListaBs: number,
  cantidad: number,
  oferta: Pick<OfertaParaCalculo, "tipo" | "valor" | "lleva" | "paga" | "desdeUnidades">,
): number {
  if (precioListaBs <= 0 || cantidad <= 0) return 0;
  if (cantidad < Math.max(1, oferta.desdeUnidades || 1)) return 0;

  const bruto = redondear(precioListaBs * cantidad);
  let raw = 0;

  switch (oferta.tipo) {
    case "porcentaje": {
      const pct = Number(oferta.valor ?? 0);
      if (pct <= 0) return 0;
      raw = precioListaBs * cantidad * (pct / 100);
      break;
    }
    case "monto": {
      const m = Number(oferta.valor ?? 0);
      if (m <= 0) return 0;
      raw = Math.min(m, precioListaBs) * cantidad;
      break;
    }
    case "precio_especial": {
      const pe = Number(oferta.valor ?? 0);
      if (pe <= 0) return 0;
      raw = Math.max(precioListaBs - pe, 0) * cantidad;
      break;
    }
    case "lleva_paga": {
      const lleva = Number(oferta.lleva ?? 0);
      const paga = Number(oferta.paga ?? 0);
      if (lleva <= paga || paga < 1) return 0;
      raw = Math.floor(cantidad / lleva) * (lleva - paga) * precioListaBs;
      break;
    }
  }

  return Math.min(bruto, Math.max(0, redondear(raw)));
}

/** Aplica una oferta concreta a una línea y devuelve los montos congelados (D8, también usado en D9). */
export function aplicarOfertaALinea(
  productoId: string,
  precioListaBs: number,
  cantidad: number,
  oferta: Pick<OfertaParaCalculo, "id" | "nombre" | "tipo" | "valor" | "lleva" | "paga" | "desdeUnidades"> | null,
): LineaConOferta {
  const lista = redondear(precioListaBs);
  const bruto = redondear(lista * cantidad);
  if (!oferta) {
    return {
      productoId,
      precio_lista_bs: lista,
      descuento_bs: 0,
      precio_unitario_bs: lista,
      subtotal_bs: bruto,
      oferta: null,
    };
  }
  const descuento = calcularDescuentoLinea(lista, cantidad, oferta);
  if (descuento <= 0) {
    return {
      productoId,
      precio_lista_bs: lista,
      descuento_bs: 0,
      precio_unitario_bs: lista,
      subtotal_bs: bruto,
      oferta: null,
    };
  }
  const subtotal = redondear(Math.max(0, bruto - descuento));
  const unitario = redondear(subtotal / cantidad);
  return {
    productoId,
    precio_lista_bs: lista,
    descuento_bs: descuento,
    precio_unitario_bs: unitario,
    subtotal_bs: subtotal,
    oferta: {
      id: oferta.id,
      nombre: oferta.nombre,
      etiqueta: etiquetaDeOferta(oferta),
    },
  };
}

/** Precio final de 1 unidad para mostrar en ficha/catálogo (`null` para `lleva_paga` o `desde_unidades > 1`). */
export function precioOfertaUnitario(
  precioListaBs: number,
  oferta: Pick<OfertaParaCalculo, "tipo" | "valor" | "lleva" | "paga" | "desdeUnidades">,
): number | null {
  if (oferta.tipo === "lleva_paga" || oferta.desdeUnidades > 1) return null;
  const desc = calcularDescuentoLinea(precioListaBs, 1, oferta);
  if (desc <= 0) return null;
  return redondear(Math.max(0, precioListaBs - desc));
}

function ofertaAlcanzaLinea(oferta: OfertaParaCalculo, linea: LineaParaOferta): boolean {
  if (oferta.alcance === "tienda") return true;
  if (oferta.alcance === "producto") {
    const pid = linea.productoId.trim().toLowerCase();
    return (oferta.productoIds ?? []).some((x) => x.trim().toLowerCase() === pid);
  }
  if (oferta.alcance === "categoria") {
    return (oferta.categoriaIds ?? []).includes(linea.categoriaId);
  }
  return false;
}

/**
 * Aplica las ofertas vigentes a cada línea del carrito (D2, D4, D5, D6, D8).
 * Una oferta por línea (sin acumular): gana la que da mayor descuento; empate → menor `id`.
 */
export function aplicarOfertas(
  lineas: LineaParaOferta[],
  ofertas: OfertaParaCalculo[],
  ahora: Date,
  zonaHoraria = ZONA_HORARIA_OFERTAS_DEFECTO,
): LineaConOferta[] {
  const vigentes = ofertas.filter((o) => estaVigente(o, ahora, zonaHoraria));

  return lineas.map((linea) => {
    let mejor: OfertaParaCalculo | null = null;
    let mejorDesc = 0;

    for (const o of vigentes) {
      if (!ofertaAlcanzaLinea(o, linea)) continue;
      const desc = calcularDescuentoLinea(linea.precio_bs, linea.cantidad, o);
      if (desc <= 0) continue;
      if (desc > mejorDesc || (desc === mejorDesc && mejor !== null && o.id < mejor.id)) {
        mejor = o;
        mejorDesc = desc;
      }
    }

    return aplicarOfertaALinea(linea.productoId, linea.precio_bs, linea.cantidad, mejor);
  });
}
