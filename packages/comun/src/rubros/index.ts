/**
 * Plantillas por RUBRO (tipo de negocio de venta de productos).
 *
 * Una plantilla NO cambia las reglas de seguridad (esas viven en el núcleo de las instrucciones, en agents/nova.ts):
 * solo le enseña a Nova cómo conversa y qué pregunta un vendedor de ese tipo de negocio, y le da el vocabulario
 * (sinónimos) para buscar en el catálogo. El texto que escribe el dueño sigue siendo DATO y va aparte.
 *
 * Para sumar un rubro: agregar una plantilla aquí y sus palabras clave en `PALABRAS`. Nada más.
 */

export type PlantillaRubro = {
  id: string;
  nombre: string;
  /** Qué suele necesitar saber un vendedor de este rubro antes de recomendar o armar el pedido. */
  preguntasClave: string[];
  /** Reglas de conversación propias del rubro (cortas y concretas). */
  reglas: string[];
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
    preguntasClave: ["para qué trabajo o instalación lo necesita", "la medida (pulgadas, milímetros, metros)", "el material (acero, PVC, bronce)", "la cantidad"],
    reglas: [
      "La medida es lo más importante: si el cliente no la dio y el producto existe en varias, pregúntela antes de recomendar.",
      "Respete la unidad de venta (par, caja, bolsa, metro): el precio es por esa unidad.",
      "No dé consejos técnicos de instalación que no estén en la descripción del producto.",
    ],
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
    preguntasClave: ["para cuántas personas o qué espacio", "el tipo o la capacidad", "si tiene algún presupuesto", "la marca que prefiere"],
    reglas: [
      "Compare solo productos del catálogo y por datos que figuren (capacidad, potencia, garantía); no invente especificaciones.",
      "La garantía y el servicio técnico solo se mencionan si están en la descripción o en las políticas del negocio.",
      "Si el cliente quiere comparar dos modelos, muestre ambos del catálogo, no más de tres.",
    ],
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
    preguntasClave: ["la talla o el número", "el color", "para quién es (hombre, mujer, niño)", "la ocasión de uso"],
    reglas: [
      "No ofrezca un producto sin saber la talla si el catálogo la maneja: pregúntela.",
      "No prometa cambios o devoluciones: eso lo decide una persona o está en las políticas del negocio.",
    ],
    sinonimos: { ...s(["zapatillas", "tenis", "championes"], ["zapatilla", "calzado"]), ...s(["polera", "remera", "camiseta"], ["polera", "camiseta"]) },
    atributos: ["talla", "color", "genero"],
  },
  abarrotes: {
    id: "abarrotes",
    nombre: "Tienda de abarrotes y minimarket",
    preguntasClave: ["la cantidad o el peso", "la marca", "si es para recojo o delivery"],
    reglas: [
      "Los pedidos suelen ser de muchos productos pequeños: arme la lista completa antes de crear el pedido.",
      "No ofrezca productos fuera del catálogo ni fiado o crédito: eso lo decide una persona.",
    ],
    sinonimos: {},
    atributos: ["peso", "marca", "presentacion"],
  },
  repuestos: {
    id: "repuestos",
    nombre: "Repuestos y autopartes",
    preguntasClave: ["marca, modelo y año del vehículo", "el nombre o código de la pieza", "si es original o alternativo"],
    reglas: [
      "La compatibilidad es lo más importante: sin marca, modelo y año no confirme que un repuesto sirve; pregunte.",
      "Si la compatibilidad no figura en el catálogo, no la afirme: ofrezca pasar con una persona.",
    ],
    sinonimos: {},
    atributos: ["compatibilidad", "codigo", "origen"],
  },
  general: {
    id: "general",
    nombre: "Tienda de productos (general)",
    preguntasClave: ["qué producto busca", "la cantidad", "si es para recojo o delivery"],
    reglas: ["Si el cliente es vago, haga UNA pregunta corta para aclarar y proponga opciones reales del catálogo."],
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

/** Bloque de instrucciones del rubro. Son reglas de oficio, nunca texto del cliente ni del dueño. */
export function bloqueRubro(p: PlantillaRubro): string {
  const preguntas = p.preguntasClave.length ? `Lo que suele necesitar saber para atender bien (pregunte solo lo que falte y de a una cosa): ${p.preguntasClave.join("; ")}.` : "";
  const reglas = p.reglas.map((r) => `- ${r}`).join("\n");
  return `## Cómo se atiende en este rubro (${p.nombre})\n${preguntas}\n${reglas}`.trim();
}
