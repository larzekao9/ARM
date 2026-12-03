import { PALABRAS_VACIAS, nombraAlProducto, raiz, sinTildes } from "@nova/comun/busqueda";
import type { Producto } from "@nova/contrato";

/**
 * CARRITO ARMADO POR CÓDIGO. Un modelo chico (8B) no mantiene bien una lista que cambia («3 ventiladores… mejor 2… y también la lavadora…
 * sin la sandwichera»): se equivoca de producto o de cantidad. Aquí el CÓDIGO lee, en orden, lo que ESCRIBIÓ el cliente y arma la lista
 * (agregar, cambiar cantidad, quitar). Función pura: sin base ni modelo, se prueba con datos reales.
 *
 *  - Solo cuenta lo que dijo el CLIENTE (nunca lo que dijo Nova). Una pregunta («¿tienen licuadoras?») no agrega nada.
 *  - Si un pedido es ambiguo («la licuadora» y hay dos), NO se elige: queda como `ambiguos` y Nova debe preguntar cuál.
 *  - Lo que no se entiende simplemente no entra: si el carrito queda vacío, `crear_pedido` usa lo que pidió el modelo (comportamiento de siempre).
 *  - Los precios y totales siguen calculándolos `crear_pedido` desde el catálogo; el carrito solo dice QUÉ y CUÁNTO.
 */

export type LineaCarrito = { productoId: string; nombre: string; cantidad: number };
export type Ambiguo = { pedido: string; opciones: Array<{ id: string; nombre: string }> };
export type Carrito = { lineas: LineaCarrito[]; ambiguos: Ambiguo[]; noEncontrados?: string[] };

const NUMEROS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
const UNIDADES = new Set(["l", "lt", "lts", "litro", "litros", "kg", "kilo", "kilos", "w", "watt", "watts", "btu", "pulgada", "pulgadas", "cm", "mm", "gb", "tb", "mb", "va", "hz", "meses", "mes", "dias", "anos", "ranura", "ranuras", "hornalla", "hornallas", "tazas", "taza", "m", "metros", "metro", "programas", "velocidades", "bs", "pulg"]);

/** Mensajes que preguntan o comparan: no agregan nada al carrito. */
const RE_PREGUNTA = /\b(cuanto|cuanta|cuesta|precio|tienen|tiene|hay|cual|cuales|diferencia|compar\w+|sirve|sirven|funciona|garantia|medidas|consume|incluye)\b/;
/** Verbos de querer comprar o de modificar lo pedido. */
const RE_INTENCION = /\b(quiero|quisiera|necesito|me llevo|llevo|llevar|dame|deme|ponme|agreg\w+|sumar?|suma|compro|comprar|armen|arme|tambien|ademas|me interesa|mejor|solo|nomas|sin|quita\w*|saca\w*|elimina\w*|ya no|no quiero|que sean|cambia\w*)\b/;
const RE_QUITAR = /\b(sin|quita\w*|saca\w*|elimina\w*|cancela\w*|ya no (?:quiero|la|lo|las|los)|no quiero|olvida\w*)\b/;
const RE_CAMBIAR = /\b(mejor|solo|nomas|que sean|cambia\w*|en vez de|en lugar de)\b/;
const SEPARADORES = /\s*(?:,|;|\.(?=\s|$)|\by tambien\b|\bademas\b|\btambien\b|\bah y\b|\by\b|\be\b|\bcon\b|\bmas\b|\+)\s*/;

type Palabra = string;

const tokensDe = (t: string): string[] =>
  sinTildes(t)
    .split(/[^a-z0-9"/.]+/)
    .filter(Boolean);

/** Cantidad que pidió en la cláusula y el texto sin ese número. Primer número que NO es una medida («7 kg», «20 litros», «2 ranuras»). */
export function cantidadDe(clausula: string): { cantidad: number | null; resto: string } {
  const t = tokensDe(clausula);
  for (let i = 0; i < t.length; i++) {
    const n = /^\d+$/.test(t[i]) ? Number(t[i]) : NUMEROS[t[i]];
    if (!n || n > 500) continue;
    const sig = t[i + 1];
    if (!sig || UNIDADES.has(sig) || /^\d/.test(sig)) continue;
    // «un/una» solo cuentan como cantidad si lo siguiente no es una palabra vacía suelta.
    return { cantidad: n, resto: [...t.slice(0, i), ...t.slice(i + 1)].join(" ") };
  }
  return { cantidad: null, resto: t.join(" ") };
}

/** Palabras de «hacer el pedido» (no nombran ningún producto: «solo» o «sin» no deben confundirse con «aire solo frío»). */
const PALABRAS_DE_OPERACION = new Set(["mejor", "solo", "nomas", "sin", "quita", "quitar", "quitale", "saca", "sacar", "elimina", "eliminar", "cancela", "cancelar", "olvida", "ya", "no", "sean", "cambia", "cambiar", "agrega", "agregar", "suma", "sumar", "tambien", "ademas", "llevo", "llevar", "compro", "comprar", "armen", "arme", "pedido", "orden", "recojo", "recoger", "recogerlo", "recogerla", "retiro", "retirar", "delivery", "domicilio", "envio", "enviar", "zona", "tienda", "igual", "gracias", "quisiera", "deme", "ponme", "interesa", "ok", "dale", "listo", "confirmo", "adelante", "ahora", "otra", "otro", "ese", "esa", "eso", "bolsa", "bolsas", "caja", "cajas", "par", "pares", "unidad", "unidades", "paquete", "paquetes", "saco", "sacos", "rollo", "rollos"]);

/** Palabras de la cláusula que pueden nombrar un producto. */
const palabrasDeProducto = (texto: string): Palabra[] =>
  tokensDe(texto)
    .filter((w) => (w.length > 1 || /^\d$/.test(w)) && !PALABRAS_VACIAS.has(w) && !PALABRAS_DE_OPERACION.has(w) && !NUMEROS[w])
    .map(raiz);

const COLORES = new Set(["negro", "negra", "blanco", "blanca", "rojo", "roja", "gris", "inox", "plata", "plateado", "azul", "verde", "rosa", "rosado", "dorado", "beige", "amarillo", "naranja", "morado", "celeste"]);
/** Palabras que identifican al producto en su nombre (sin medidas pegadas ni palabras vacías). */
const palabrasDelNombre = (p: Producto): string[] => tokensDe(p.nombre).filter((t) => /[a-z]/.test(t) && t.length >= 3 && !PALABRAS_VACIAS.has(t)).map(raiz);

/** ¿El número coincide con una medida del producto («20» con «20L», «600» con «600W»)? Nunca como parte de otro número. */
const numeroEnProducto = (p: Producto, w: string): boolean =>
  tokensDe(`${p.nombre} ${Object.values(p.atributos ?? {}).join(" ")}`).some((t) => t === w || (t.startsWith(w) && /^[a-z"]/.test(t.slice(w.length))));

type Resolucion = { elegido: Producto | null; opciones: Producto[] };

/**
 * Qué producto del catálogo nombra el texto. Cada palabra del nombre (o su marca, o un número de su medida) suma 3; solo se elige uno
 * si le gana al siguiente por una palabra completa. Con empate → ambiguo (se pregunta); sin ninguna palabra de producto → nada.
 */
export function resolverProducto(catalogo: Producto[], texto: string, sinonimos: Record<string, string[]> = {}): Resolucion {
  const palabras = palabrasDeProducto(texto);
  const textuales = palabras.filter((w) => !/^\d+$/.test(w));
  if (textuales.length === 0) return { elegido: null, opciones: [] };
  const puntuados = catalogo
    .map((p) => {
      let puntos = 0;
      let textualesAcertadas = 0;
      for (const w of palabras) {
        if (/^\d+$/.test(w)) {
          if (numeroEnProducto(p, w)) puntos += 3;
        } else if (nombraAlProducto(p, w) || (sinonimos[w] ?? []).some((x) => nombraAlProducto(p, x))) {
          puntos += 3;
          textualesAcertadas++;
        }
      }
      return { p, puntos: textualesAcertadas > 0 ? puntos : 0, acertadas: textualesAcertadas };
    })
    .filter((r) => r.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos || Number(b.p.stock > 0) - Number(a.p.stock > 0));
  if (puntuados.length === 0) return { elegido: null, opciones: [] };
  const [mejor, segundo] = puntuados;
  if (!segundo || mejor.puntos - segundo.puntos >= 3) return { elegido: mejor.p, opciones: [mejor.p] };
  // «Tornillo drywall»: si SOLO uno nombra todas las palabras del cliente (los otros solo «tornillo»), ese es.
  if (mejor.acertadas >= textuales.length && puntuados.filter((r) => r.acertadas >= textuales.length).length === 1) return { elegido: mejor.p, opciones: [mejor.p] };
  const empatados = puntuados.filter((r) => mejor.puntos - r.puntos < 3);
  // Mismo modelo en otro color («Licuadora Oster 600W» vs «…negra»): si lo único que cambia es el color, manda el modelo base.
  const base = empatados.find((a) => {
    const aPalabras = new Set(palabrasDelNombre(a.p));
    return empatados.every((b) => b === a || (palabrasDelNombre(b.p).filter((t) => !aPalabras.has(t)).every((t) => COLORES.has(t)) && [...aPalabras].every((t) => palabrasDelNombre(b.p).includes(t))));
  });
  if (base) return { elegido: base.p, opciones: [base.p] };
  return { elegido: null, opciones: empatados.slice(0, 4).map((r) => r.p) };
}

/**
 * Lee los mensajes del CLIENTE en orden (los más viejos primero) y arma el carrito. `sinonimos` son los del negocio.
 */
export function armarCarrito(catalogo: Producto[], mensajesDelCliente: string[], sinonimos: Record<string, string[]> = {}): Carrito {
  const lineas = new Map<string, LineaCarrito>();
  let ultimo: string[] = []; // productos tocados por última vez: a ellos se refiere «mejor solo 2»
  let ambiguos: Ambiguo[] = [];
  let noEncontrados: string[] = []; // cosas que pidió y no existen en el catálogo («3 bolsas de cemento»)
  let contexto = ""; // lo último que dijo antes (para «la oster» después de «licuadoras»)

  for (const mensaje of mensajesDelCliente) {
    noEncontrados = []; // solo importa lo que no se encontró en el ÚLTIMO mensaje
    const original = sinTildes(mensaje); // la intención (querer / preguntar) se lee del mensaje completo
    let t = original;
    const ultimoAntes = [...ultimo]; // lo último que tenía: a eso se refiere «no, mejor la X»
    let reemplazaUltimo = /^\s*(no+|nel)\W+mejor\b/.test(t);
    // «cambia la X por la Y» / «la Y en lugar de (en vez de) la X»: la X sale del carrito y la Y entra.
    const quitarTextos: string[] = [];
    const porMatch = t.match(/\b(?:cambia\w*|reemplaz\w*|sustituy\w*)\s+(?:la |el |las |los )?(.+?)\s+por\s+(.+)$/);
    if (porMatch) {
      quitarTextos.push(porMatch[1]);
      t = porMatch[2];
    }
    const enLugar = t.match(/\b(?:en lugar de|en vez de)\b(.*)$/);
    if (enLugar) {
      quitarTextos.push(enLugar[1]);
      t = t.slice(0, enLugar.index);
      reemplazaUltimo = false;
    }
    for (const q of quitarTextos) {
      const enCarrito = catalogo.filter((p) => lineas.has(p.id));
      const rq = resolverProducto(enCarrito, q, sinonimos);
      if (rq.elegido) {
        lineas.delete(rq.elegido.id);
        ultimo = ultimo.filter((x) => x !== rq.elegido!.id);
      }
    }
    let yaReemplazo = false;
    const esPregunta = RE_PREGUNTA.test(original) || (original.includes("?") && !/\b(quiero|me llevo|armen|compro)\b/.test(original));
    // «Tornillo drywall 2 cajas»: sin verbo, pero con cantidad y sin ser pregunta, es un pedido.
    const conCantidad = !esPregunta && cantidadDe(original).cantidad !== null;
    const quiere = (RE_INTENCION.test(original) && !(esPregunta && !/\b(quiero|me llevo|armen|compro|agreg\w+)\b/.test(original))) || conCantidad;
    if (!quiere) {
      contexto = t; // «licuadoras»: no agrega nada, pero ayuda a entender el mensaje que sigue
      continue;
    }

    for (const clausula of t.split(SEPARADORES).filter((c) => c.trim().length > 1)) {
      const quitar = RE_QUITAR.test(clausula);
      const cambiar = RE_CAMBIAR.test(clausula) && !quitar;
      const { cantidad, resto } = cantidadDe(clausula);
      let r = resolverProducto(catalogo, resto, sinonimos);
      // Ambiguo: se reintenta con lo que dijo justo antes («licuadoras» + «quiero la oster»).
      if (!r.elegido && r.opciones.length > 1 && contexto) {
        const r2 = resolverProducto(catalogo, `${contexto} ${resto}`, sinonimos);
        if (r2.elegido) r = r2;
      }

      if (quitar) {
        // Se quita entre lo que YA está en el carrito.
        const enCarrito = catalogo.filter((p) => lineas.has(p.id));
        const q = resolverProducto(enCarrito, resto, sinonimos);
        if (q.elegido) {
          lineas.delete(q.elegido.id);
          ultimo = ultimo.filter((x) => x !== q.elegido!.id);
        }
        continue;
      }

      if (!r.elegido && r.opciones.length === 0) {
        // Pidió algo con cantidad o nombre y no hay nada parecido: se avisa en vez de callarlo.
        if (!cambiar && palabrasDeProducto(resto).some((w) => !/^\d+$/.test(w)) && /(\d|\b(un|una|dos|tres|cuatro|cinco)\b)/.test(clausula)) {
          const n = clausula.split(":").pop()!.replace(/^\s*(?:quiero|quisiera|necesito|dame|deme|me llevo|tambien|mejor|agrega\w*)\s+/g, "").trim();
          if (!noEncontrados.includes(n)) noEncontrados.push(n);
        }
        // «mejor solo 2» / «que sean 3»: cambia la cantidad de lo último que se pidió.
        if (cambiar && cantidad !== null && ultimo.length > 0) for (const id of ultimo) lineas.get(id)!.cantidad = cantidad;
        else if (cambiar && cantidad === null) {
          const n = tokensDe(clausula).map((x) => (/^\d+$/.test(x) ? Number(x) : NUMEROS[x])).find((x) => x && x <= 500);
          if (n && ultimo.length > 0) for (const id of ultimo) lineas.get(id)!.cantidad = n;
        }
        continue;
      }

      if (!r.elegido) {
        // Dos o más productos posibles: no se elige uno por el cliente.
        const pedido = clausula.trim();
        if (!ambiguos.some((a) => a.pedido === pedido)) ambiguos.push({ pedido, opciones: r.opciones.map((p) => ({ id: p.id, nombre: p.nombre })) });
        continue;
      }

      const p = r.elegido;
      // Si antes era ambiguo y ahora quedó claro, la ambigüedad se resuelve.
      ambiguos = ambiguos.filter((a) => !a.opciones.some((o) => o.id === p.id));
      const previa = lineas.get(p.id);
      if (cambiar && previa) {
        previa.cantidad = cantidad ?? previa.cantidad;
      } else {
        // «no, mejor la X»: la X reemplaza a lo último que se había pedido (si era otra cosa).
        if (reemplazaUltimo && !yaReemplazo && !previa) {
          for (const id of ultimoAntes) if (id !== p.id) lineas.delete(id);
          yaReemplazo = true;
        }
        lineas.set(p.id, { productoId: p.id, nombre: p.nombre, cantidad: cantidad ?? (previa ? previa.cantidad : 1) });
      }
      ultimo = [p.id];
    }
    contexto = "";
  }

  return { lineas: [...lineas.values()], ambiguos, noEncontrados };
}

/** Texto para el modelo: lo que el sistema entendió del pedido del cliente. */
export function describirCarrito(c: Carrito): string | null {
  if (c.lineas.length === 0 && c.ambiguos.length === 0) return null;
  const partes: string[] = ["CARRITO DEL CLIENTE (lo armó el sistema leyendo lo que él escribió; es la lista oficial de lo que quiere comprar):"];
  for (const l of c.lineas) partes.push(`* ${l.cantidad} x ${l.nombre} [id ${l.productoId}]`);
  if (c.lineas.length) partes.push("Cuando el cliente cierre el pedido, llame a crear_pedido: el sistema usa EXACTAMENTE esta lista. Si el cliente cambia algo, el carrito se actualiza solo en su próximo mensaje.");
  for (const a of c.ambiguos) partes.push(`NOTA INTERNA (no la repita tal cual al cliente; dígalo con sus palabras): falta que el cliente elija. Para «${a.pedido}» hay varias opciones: ${a.opciones.map((o) => o.nombre).join(" · ")}. No arme el pedido hasta que elija.`);
  return partes.join("\n");
}
