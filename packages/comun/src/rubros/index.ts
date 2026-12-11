/**
 * Plantillas por RUBRO (tipo de negocio de venta de productos).
 *
 * Una plantilla da el vocabulario (sinónimos) para buscar en el catálogo según el rubro.
 * El texto que escribe el dueño sigue siendo DATO y va aparte.
 *
 * Para sumar un rubro: agregar una plantilla aquí y sus palabras clave en `PALABRAS`. Nada más.
 */

export type PlantillaRubro = {
  id: string;
  nombre: string;
  /** Palabras del cliente → palabras del catálogo. Las del negocio mandan sobre estas. */
  sinonimos: Record<string, string[]>;
  /** Atributos útiles para el catálogo de este rubro (medida, talla, voltaje...). */
  atributos: string[];
};

const s = (palabras: string[], destino: string[]): Record<string, string[]> => Object.fromEntries(palabras.map((p) => [p, destino]));

export const PLANTILLAS: Record<string, PlantillaRubro> = {
  ferreteria: {
    id: "ferreteria",
    nombre: "Ferretería y construcción",
    sinonimos: {
      ...s(["pintar", "pintando", "pinte", "pintado", "repintar"], ["pintura", "rodillo", "esmalte"]),
      ...s(["brocha"], ["rodillo", "pintura"]),
      ...s(["perforar", "agujerear", "taladrar"], ["taladro", "rotomartillo"]),
      ...s(["asegurar", "seguridad", "proteger", "trancar"], ["cerradura", "candado"]),
      ...s(["fuga", "gotea", "gotera"], ["llave", "paso", "teflon"]),
      ...s(["cortar", "pulir", "lijar"], ["amoladora"]),
    },
    atributos: ["medida", "material", "unidad"],
  },
  electro: {
    id: "electro",
    nombre: "Electrodomésticos y tecnología",
    sinonimos: {
      ...s(["heladera", "refri", "frigorifico"], ["refrigerador", "refrigeradora"]),
      ...s(["tele", "televisión", "television"], ["televisor", "smart tv"]),
      ...s(["celu", "celular", "telefono"], ["smartphone", "celular"]),
      ...s(["lavarropas", "lavadora"], ["lavadora"]),
      ...s(["calor", "fresco", "refrescar", "ventilar", "bochorno", "verano"], ["ventilador", "enfriador", "aire"]),
      ...s(["frio", "invierno", "calentar"], ["calefactor", "estufa"]),
      ...s(["instalar", "instalarlo", "instalarla", "instalacion"], ["kit", "instalacion"]),
    },
    atributos: ["capacidad", "potencia", "garantia", "voltaje"],
  },
  ropa: {
    id: "ropa",
    nombre: "Ropa, calzado y accesorios",
    sinonimos: { ...s(["zapatillas", "tenis", "championes"], ["zapatilla", "calzado"]), ...s(["polera", "remera", "camiseta"], ["polera", "camiseta"]) },
    atributos: ["talla", "color", "genero"],
  },
  abarrotes: {
    id: "abarrotes",
    nombre: "Tienda de abarrotes y minimarket",
    sinonimos: {},
    atributos: ["peso", "marca", "presentacion"],
  },
  repuestos: {
    id: "repuestos",
    nombre: "Repuestos y autopartes",
    sinonimos: {},
    atributos: ["compatibilidad", "codigo", "origen"],
  },
  general: {
    id: "general",
    nombre: "Tienda de productos (general)",
    sinonimos: {},
    atributos: [],
  },
};

/** Palabras del rubro que escribió el dueño → plantilla. El orden importa: la primera que coincide gana. */
const PALABRAS: Array<{ id: string; re: RegExp }> = [
  { id: "ferreteria", re: /ferret|construcci|materiales|sanitari|pintur|herramient|electric(?!o)|plomer/ },
  { id: "electro", re: /electro|electrodom|tecnolog|celular|computa|televis|muebler[ií]a? y electro|artefact/ },
  { id: "ropa", re: /ropa|calzado|zapat|boutique|moda|vestim|textil|indument/ },
  { id: "abarrotes", re: /abarrot|minimarket|mini market|supermerc|tienda de barrio|almac[eé]n|bodega|despensa|comestible/ },
  { id: "repuestos", re: /repuesto|autoparte|autom[oó]vil|motos?\b|llantas|neum[aá]tic|lubricantes/ },
];

const sinTildes = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Elige la plantilla: una explícita (si es válida) o la que mejor coincida con el rubro escrito por el dueño. */
export function plantillaDe(rubro: string | undefined | null, explicita?: string | null): PlantillaRubro {
  if (explicita && PLANTILLAS[explicita]) return PLANTILLAS[explicita];
  const r = sinTildes(rubro ?? "");
  const hallada = PALABRAS.find((p) => p.re.test(r));
  return PLANTILLAS[hallada?.id ?? "general"];
}

