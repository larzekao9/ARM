import { PALABRAS_VACIAS, nombraAlProducto, raiz, sinTildes } from "@nova/comun/busqueda";
import { pareceConsultaDePolitica, tieneProblemaDeclarado } from "@nova/comun/intenciones";
import type { EstadoDePedido, Producto } from "@nova/contrato";
import { arm } from "../arm-cliente";

/**
 * Flujo conversacional estructurado de DEVOLUCIÓN en Nova (Punto 1).
 * Cuando el cliente pide devolver algo de un pedido suyo:
 *  - Pregunta lo que falte: qué pedido, qué producto/cantidad y el motivo.
 *  - Llama a `arm.solicitarDevolucion` (que verifica pertenencia al `resourceId` y crea la tarea `devolucion`).
 *  - Informa que "una persona del equipo revisará su solicitud" (nunca promete aprobación ni reembolso).
 * Si el cliente no tiene pedidos y hace un reclamo genérico, devuelve `null` para que `entrada.ts` escale a humano.
 */

const RE_CODIGO = /\bp-\d{3,}\b/i;
const RE_DEVOLUCION = /\b(devolver\w*|devolucion\w*)\b/;
const RE_ABANDONAR = /\b(olvida\w*|mejor no|ya no quiero devolver|no quiero devolver|cancela\w* la solicitud|deja\w* asi)\b/;
const RE_TODO = /\b(todo el pedido|pedido completo|todo|todos|todas|ambos|ambas|completo)\b/;

const NUMEROS: Record<string, number> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
};

const TTL_BORRADOR_MS = 30 * 60 * 1000;

type ItemSeleccionado = { productoId: string; nombre: string; cantidad: number };

type BorradorDevolucion = {
  pedidoCodigo?: string;
  items?: ItemSeleccionado[];
  productoPendienteCantidad?: { productoId: string; nombre: string; maxCantidad: number };
  motivo?: string;
  esperando?: "pedido" | "items" | "cantidad" | "motivo";
  actualizadoEn: number;
};

const borradoresDevolucion = new Map<string, BorradorDevolucion>();

const claveDe = (tenantId: string, resourceId: string, threadId?: string | null) =>
  `${tenantId}::${resourceId}::${threadId ?? ""}`;

function leerBorrador(clave: string): BorradorDevolucion | undefined {
  const b = borradoresDevolucion.get(clave);
  if (!b) return undefined;
  if (Date.now() - b.actualizadoEn > TTL_BORRADOR_MS) {
    borradoresDevolucion.delete(clave);
    return undefined;
  }
  return b;
}

export function tieneBorradorDevolucion(tenantId: string, resourceId: string, threadId?: string | null): boolean {
  return !!leerBorrador(claveDe(tenantId, resourceId, threadId));
}

export function limpiarBorradoresPostventa(tenantId?: string) {
  for (const k of borradoresCancelacion.keys()) if (!tenantId || k.startsWith(`${tenantId}::`)) borradoresCancelacion.delete(k);
  if (!tenantId) {
    borradoresDevolucion.clear();
    return;
  }
  for (const k of borradoresDevolucion.keys()) {
    if (k.startsWith(`${tenantId}::`)) borradoresDevolucion.delete(k);
  }
}

const esPagado = (p: EstadoDePedido) => p.pagoEstado === "pagado" || p.estado === "pagado";

/** Extrae una cantidad entera positiva dicha en el texto (ignorando códigos P-0001 y medidas como 20L, 600W). */
function extraerCantidad(texto: string): number | null {
  const sinCodigos = sinTildes(texto).replace(/\bp-\d{3,}\b/g, " ");
  const unidadesMedida = new Set(["l", "lt", "lts", "litros", "litro", "kg", "w", "watts", "btu", "pulgadas", "cm", "mm", "bs", "dias", "meses", "horas"]);
  const tokens = sinCodigos.split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const n = /^\d+$/.test(tok) ? Number(tok) : NUMEROS[tok];
    if (!n || n <= 0 || n > 500) continue;
    const sig = tokens[i + 1];
    if (sig && unidadesMedida.has(sig)) continue;
    // Evitar confundir "un pedido / una devolución / un producto" con cantidad 1 salvo que diga "1" o acompañe al ítem.
    if ((tok === "un" || tok === "una") && sig && /^(pedido|devolucion|solicitud|producto|compra|motivo|cambio)$/.test(sig)) continue;
    return n;
  }
  return null;
}

/** Extrae el motivo si el cliente ya lo explicó en el mensaje. */
function extraerMotivoExplicito(texto: string): string | null {
  const limpio = texto.replace(/\s+/g, " ").trim();
  const porConector = limpio.match(/\b(?:porque|ya que|debido a(?: que)?|por motivo de|motivo\s*[:=-]?|es que)\s+(.{3,300})$/i);
  if (porConector) return porConector[1].replace(/[.]+$/, "").trim();

  const t = sinTildes(limpio);
  const frasesProblema = [
    /\b(llego\s+(?:roto|rota|golpead\w*|danad\w*|mal|incomplet\w*|fallad\w*|abiert\w*|rayad\w*)[^.;]{0,80})/i,
    /\b(vino\s+(?:roto|rota|golpead\w*|danad\w*|mal|incomplet\w*|fallad\w*|sin\s+\w+)[^.;]{0,80})/i,
    /\b(esta\s+(?:roto|rota|golpead\w*|danad\w*|defectuos\w*|fallad\w*|en mal estado)[^.;]{0,80})/i,
    /\b(no\s+(?:funciona|enciende|prende|sirve|calienta|enfria|carga|lava|seca|arranca)[^.;]{0,80})/i,
    /\b(dejo\s+de\s+\w+[^.;]{0,60})/i,
    /\b(tiene\s+(?:un\s+)?(?:defecto|falla|golpe|rayon)[^.;]{0,60})/i,
    /\b(me\s+equivoqu\w*[^.;]{0,60})/i,
    /\b(no\s+era\s+(?:lo\s+que|la\s+medida|el\s+modelo|el\s+tamano)[^.;]{0,60})/i,
    /\b(compre\s+(?:por\s+error|de\s+mas)[^.;]{0,60})/i,
    /\b(arrepentimiento|cambio\s+de\s+opinion)/i,
  ];
  for (const re of frasesProblema) {
    const m = t.match(re);
    if (m) {
      // Recuperar el tramo equivalente del texto original para conservar tildes/mayúsculas legibles.
      const idx = t.indexOf(m[1]);
      return idx >= 0 ? limpio.slice(idx, idx + m[1].length).trim() : m[1].trim();
    }
  }
  return null;
}

const PALABRAS_IGNORAR_ITEM = new Set([
  ...PALABRAS_VACIAS,
  "quiero",
  "quisiera",
  "necesito",
  "solicito",
  "solicitar",
  "hacer",
  "pedir",
  "devolver",
  "devolverlo",
  "devolverla",
  "devolucion",
  "pedido",
  "compra",
  "orden",
  "unidad",
  "unidades",
  "producto",
  "productos",
  "articulo",
  "porque",
  "motivo",
  "llego",
  "vino",
  "esta",
  "roto",
  "rota",
  "golpeado",
  "golpeada",
  "danado",
  "danada",
  "defectuoso",
  "defectuosa",
  "funciona",
  "sirve",
  "enciende",
  "prende",
  "favor",
  "hola",
  "buenas",
]);

function palabrasDeItem(texto: string): string[] {
  // Si hay conector de motivo ("porque..."), buscamos el producto principalmente antes del motivo.
  const antesDeMotivo = sinTildes(texto).split(/\b(?:porque|ya que|debido a|por motivo de)\b/)[0] ?? sinTildes(texto);
  return antesDeMotivo
    .replace(/\bp-\d{3,}\b/g, " ")
    .split(/[^a-z0-9"/.]+/)
    .filter((w) => w.length > 2 && !PALABRAS_IGNORAR_ITEM.has(w) && !NUMEROS[w] && !/^\d+$/.test(w))
    .map(raiz);
}

function coincideNombre(nombre: string, palabraRaiz: string): boolean {
  const fakeProd: Producto = {
    id: "_",
    nombre,
    categoria: "",
    marca: "",
    descripcion: "",
    precio_bs: 0,
    stock: 1,
    precio_mayoreo_desde_unidades: 10,
    atributos: {},
  };
  return nombraAlProducto(fakeProd, palabraRaiz);
}

export function pareceIntencionDevolucion(texto: string): boolean {
  const t = sinTildes(texto);
  if (!RE_DEVOLUCION.test(t)) return false;
  // "¿Cuántos días tengo para devolver un producto?" es consulta de política, no una solicitud sobre un pedido.
  if (pareceConsultaDePolitica(texto) && !tieneProblemaDeclarado(texto) && !RE_CODIGO.test(texto)) return false;
  return true;
}

const resumenLineas = (items: ItemSeleccionado[]) => items.map((i) => `${i.cantidad} × ${i.nombre}`).join(", ");

export type ResultadoFlujoPostventa = {
  respuesta: string;
  detalleTraza: string;
};

export async function gestionarDevolucion(p: {
  tenantId: string;
  resourceId: string;
  threadId?: string | null;
  texto: string;
}): Promise<ResultadoFlujoPostventa | null> {
  const texto = p.texto.trim();
  if (!texto) return null;

  const clave = claveDe(p.tenantId, p.resourceId, p.threadId);
  const existente = leerBorrador(clave);
  const inicia = !existente && pareceIntencionDevolucion(texto);
  if (!existente && !inicia) return null;

  if (existente && RE_ABANDONAR.test(sinTildes(texto))) {
    borradoresDevolucion.delete(clave);
    return {
      respuesta: "De acuerdo, dejé sin efecto la solicitud de devolución. ¿En qué más le puedo ayudar?",
      detalleTraza: "El cliente desistió de iniciar la solicitud de devolución.",
    };
  }

  const codigoEnTexto = texto.match(RE_CODIGO)?.[0]?.toUpperCase() ?? null;

  // Si menciona un código explícito, verificamos pertenencia y elegibilidad contra el ARM.
  if (codigoEnTexto) {
    const delCodigo = await arm.estadoPedido({ tenantId: p.tenantId }, { resourceId: p.resourceId, codigo: codigoEnTexto });
    if (delCodigo.length === 0) {
      // Llamamos también a arm.solicitarDevolucion para que el ARM rechace formalmente y audite/valide pertenencia sin filtrar datos.
      await arm.solicitarDevolucion(
        { tenantId: p.tenantId },
        { resourceId: p.resourceId, pedidoCodigo: codigoEnTexto, motivo: "verificación", items: [{ productoId: "_", cantidad: 1 }] },
      );
      borradoresDevolucion.delete(clave);
      return {
        respuesta: `No encuentro el pedido ${codigoEnTexto} registrado a su nombre. Por favor verifique el código de su pedido; si necesita ayuda, una persona del equipo puede atenderle.`,
        detalleTraza: `Solicitud de devolución rechazada por el ARM: ${codigoEnTexto} no pertenece a este cliente.`,
      };
    }
    if (!esPagado(delCodigo[0])) {
      const rNoElegible = await arm.solicitarDevolucion(
        { tenantId: p.tenantId },
        {
          resourceId: p.resourceId,
          pedidoCodigo: delCodigo[0].codigo,
          motivo: "verificación",
          items: [{ productoId: delCodigo[0].items[0]?.productoId ?? "_", cantidad: 1 }],
        },
      );
      borradoresDevolucion.delete(clave);
      return {
        respuesta: `${rNoElegible.ok ? "Solo se pueden devolver pedidos ya pagados." : rNoElegible.mensaje} Su pedido ${delCodigo[0].codigo} figura como: ${delCodigo[0].situacion}. Si ya no desea ese pedido, puede indicarme que desea cancelarlo.`,
        detalleTraza: `Solicitud de devolución rechazada por el ARM: el pedido ${delCodigo[0].codigo} no está pagado.`,
      };
    }
  }

  const todosPedidos = await arm.estadoPedido({ tenantId: p.tenantId }, { resourceId: p.resourceId });
  // Si el cliente no tiene ningún pedido en el sistema y no dio un código P-XXXX, se deja pasar a entrada.ts (reclamo humano).
  if (!existente && !codigoEnTexto && todosPedidos.length === 0) {
    return null;
  }

  const pagados = todosPedidos.filter(esPagado);
  if (!existente && !codigoEnTexto && pagados.length === 0) {
    const lista = todosPedidos.map((x) => `${x.codigo} (${x.situacion})`).join("; ");
    return {
      respuesta: `Solo se puede solicitar devolución sobre pedidos con pago confirmado. Sus pedidos actuales figuran como: ${lista}. Si desea cancelar un pedido aún no pagado, indíquemelo por favor.`,
      detalleTraza: "El cliente pidió devolución pero no tiene pedidos pagados elegibles.",
    };
  }

  const borrador: BorradorDevolucion = existente ?? { actualizadoEn: Date.now() };
  borrador.actualizadoEn = Date.now();

  if (codigoEnTexto) {
    if (borrador.pedidoCodigo && borrador.pedidoCodigo !== codigoEnTexto) {
      borrador.items = undefined;
      borrador.productoPendienteCantidad = undefined;
    }
    borrador.pedidoCodigo = codigoEnTexto;
  } else if (!borrador.pedidoCodigo && pagados.length === 1) {
    borrador.pedidoCodigo = pagados[0].codigo;
  }

  // Extraer motivo explícito en cualquier turno, o capturar respuesta directa cuando se esperaba el motivo.
  const motivoExplicito = extraerMotivoExplicito(texto);
  if (motivoExplicito) {
    borrador.motivo = motivoExplicito;
  } else if (borrador.esperando === "motivo" && !borrador.motivo && !codigoEnTexto) {
    const limpio = texto.replace(/\s+/g, " ").trim();
    if (limpio.length >= 3) borrador.motivo = limpio.slice(0, 300);
  }

  // 1) ¿Falta saber cuál pedido es?
  if (!borrador.pedidoCodigo) {
    borrador.esperando = "pedido";
    borradoresDevolucion.set(clave, borrador);
    const opciones = pagados
      .map((x) => `${x.codigo} (${x.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(", ")})`)
      .join(" · ");
    return {
      respuesta: `¿De cuál de sus pedidos desea solicitar la devolución? Sus pedidos elegibles son: ${opciones}.`,
      detalleTraza: "Flujo de devolución: falta identificar el pedido entre varios pedidos pagados.",
    };
  }

  const [ped] = await arm.estadoPedido({ tenantId: p.tenantId }, { resourceId: p.resourceId, codigo: borrador.pedidoCodigo });
  if (!ped || !esPagado(ped)) {
    borradoresDevolucion.delete(clave);
    return {
      respuesta: `No encuentro un pedido pagado con código ${borrador.pedidoCodigo} a su nombre.`,
      detalleTraza: "Flujo de devolución: el pedido dejó de ser elegible.",
    };
  }

  // 2) ¿Falta saber qué producto(s) y cantidad devolver?
  if (!borrador.items) {
    const tNorm = sinTildes(texto);
    const cantDicha = extraerCantidad(texto);

    if (borrador.esperando === "cantidad" && borrador.productoPendienteCantidad) {
      const pend = borrador.productoPendienteCantidad;
      const cant = RE_TODO.test(tNorm) ? pend.maxCantidad : cantDicha;
      if (cant !== null) {
        borrador.items = [{ productoId: pend.productoId, nombre: pend.nombre, cantidad: cant }];
        borrador.productoPendienteCantidad = undefined;
      }
    } else if (RE_TODO.test(tNorm)) {
      borrador.items = ped.items
        .filter((i) => i.productoId)
        .map((i) => ({ productoId: i.productoId!, nombre: i.nombre, cantidad: i.cantidad }));
    } else {
      const palabras = palabrasDeItem(texto);
      const coincidencias = palabras.length
        ? ped.items.filter((i) => i.productoId && palabras.some((w) => coincideNombre(i.nombre, w)))
        : [];

      if (coincidencias.length === 1) {
        const item = coincidencias[0];
        if (item.cantidad === 1) {
          borrador.items = [{ productoId: item.productoId!, nombre: item.nombre, cantidad: 1 }];
        } else if (cantDicha !== null) {
          borrador.items = [{ productoId: item.productoId!, nombre: item.nombre, cantidad: cantDicha }];
        } else {
          borrador.productoPendienteCantidad = { productoId: item.productoId!, nombre: item.nombre, maxCantidad: item.cantidad };
        }
      } else if (coincidencias.length > 1 && cantDicha === null) {
        // Nombró varios productos del pedido: si todos son de 1 unidad, se toman; si no, pedir aclarar cantidades.
        if (coincidencias.every((i) => i.cantidad === 1)) {
          borrador.items = coincidencias.map((i) => ({ productoId: i.productoId!, nombre: i.nombre, cantidad: 1 }));
        }
      } else if (palabras.length > 0 && coincidencias.length === 0) {
        // ¿Nombró un producto del catálogo que NO está en este pedido? Lo validamos contra el ARM para que rechace `items_invalidos`.
        const catalogo = await arm.buscarProductos({ tenantId: p.tenantId });
        const ajeno = catalogo.find((c) => palabras.some((w) => nombraAlProducto(c, w)));
        if (ajeno) {
          const rInv = await arm.solicitarDevolucion(
            { tenantId: p.tenantId },
            {
              resourceId: p.resourceId,
              pedidoCodigo: ped.codigo,
              motivo: borrador.motivo ?? "producto no perteneciente al pedido",
              items: [{ productoId: ajeno.id, cantidad: cantDicha ?? 1 }],
            },
          );
          borrador.esperando = "items";
          borradoresDevolucion.set(clave, borrador);
          const detallePed = ped.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(", ");
          return {
            respuesta: `${!rInv.ok ? rInv.mensaje : `Ese producto no figura en el pedido ${ped.codigo}.`} En su pedido ${ped.codigo} tiene: ${detallePed}. ¿Cuál de esos productos y qué cantidad desea devolver?`,
            detalleTraza: "Flujo de devolución: el ARM rechazó producto ajeno al pedido (items_invalidos).",
          };
        }
      } else if (ped.items.length === 1 && ped.items[0].productoId && (codigoEnTexto || borrador.esperando === "items")) {
        // Si el pedido tiene un único producto y el cliente ya indicó ese pedido explícitamente:
        const unico = ped.items[0];
        if (unico.cantidad === 1) {
          borrador.items = [{ productoId: unico.productoId!, nombre: unico.nombre, cantidad: 1 }];
        } else if (cantDicha !== null) {
          borrador.items = [{ productoId: unico.productoId!, nombre: unico.nombre, cantidad: cantDicha }];
        } else {
          borrador.productoPendienteCantidad = { productoId: unico.productoId!, nombre: unico.nombre, maxCantidad: unico.cantidad };
        }
      }
    }
  }

  if (!borrador.items) {
    if (borrador.productoPendienteCantidad) {
      const pend = borrador.productoPendienteCantidad;
      borrador.esperando = "cantidad";
      borradoresDevolucion.set(clave, borrador);
      return {
        respuesta: `En su pedido ${ped.codigo} figuran ${pend.maxCantidad} unidades de ${pend.nombre}. ¿Cuántas unidades desea devolver${borrador.motivo ? "" : " y cuál es el motivo"}?`,
        detalleTraza: "Flujo de devolución: falta indicar la cantidad a devolver.",
      };
    }
    borrador.esperando = "items";
    borradoresDevolucion.set(clave, borrador);
    const detallePed = ped.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(", ");
    return {
      respuesta: `En su pedido ${ped.codigo} figura${ped.items.length > 1 ? "n" : ""}: ${detallePed}. ¿Qué producto y qué cantidad desea devolver${borrador.motivo ? "" : ", y cuál es el motivo"}?`,
      detalleTraza: "Flujo de devolución: falta indicar producto y cantidad a devolver.",
    };
  }

  // Si la cantidad supera lo comprado, dejamos que el ARM valide y devuelva el mensaje exacto antes o al tener motivo.
  const excedido = borrador.items.find((it) => {
    const orig = ped.items.find((x) => x.productoId === it.productoId);
    return orig && it.cantidad > orig.cantidad;
  });
  if (excedido) {
    const rExc = await arm.solicitarDevolucion(
      { tenantId: p.tenantId },
      {
        resourceId: p.resourceId,
        pedidoCodigo: ped.codigo,
        motivo: borrador.motivo ?? "verificación de cantidad",
        items: borrador.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })),
      },
    );
    borrador.items = undefined;
    borrador.productoPendienteCantidad = {
      productoId: excedido.productoId,
      nombre: excedido.nombre,
      maxCantidad: ped.items.find((x) => x.productoId === excedido.productoId)?.cantidad ?? 1,
    };
    borrador.esperando = "cantidad";
    borradoresDevolucion.set(clave, borrador);
    return {
      respuesta: `${!rExc.ok ? rExc.mensaje : "La cantidad supera lo comprado."} ¿Cuántas unidades desea devolver?`,
      detalleTraza: "Flujo de devolución: cantidad excedida rechazada por el ARM.",
    };
  }

  // 3) ¿Falta el motivo?
  if (!borrador.motivo) {
    borrador.esperando = "motivo";
    borradoresDevolucion.set(clave, borrador);
    return {
      respuesta: `Para registrar la solicitud de devolución de ${resumenLineas(borrador.items)} (pedido ${ped.codigo}), ¿me indica por favor el motivo de la devolución?`,
      detalleTraza: "Flujo de devolución: falta indicar el motivo.",
    };
  }

  // 4) Todo completo → registrar solicitud en el ARM.
  const resultado = await arm.solicitarDevolucion(
    { tenantId: p.tenantId },
    {
      resourceId: p.resourceId,
      pedidoCodigo: ped.codigo,
      motivo: borrador.motivo,
      items: borrador.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })),
    },
  );

  if (!resultado.ok) {
    if (resultado.motivo === "items_invalidos" || resultado.motivo === "cantidad_excedida") {
      borrador.items = undefined;
      borrador.productoPendienteCantidad = undefined;
      borrador.esperando = "items";
      borradoresDevolucion.set(clave, borrador);
      return {
        respuesta: `${resultado.mensaje} ¿Qué producto y cantidad válida del pedido ${ped.codigo} desea devolver?`,
        detalleTraza: `Flujo de devolución: el ARM rechazó los ítems (${resultado.motivo}).`,
      };
    }
    borradoresDevolucion.delete(clave);
    return {
      respuesta: resultado.mensaje,
      detalleTraza: `Flujo de devolución: el ARM rechazó la solicitud (${resultado.motivo}).`,
    };
  }

  borradoresDevolucion.delete(clave);
  return {
    respuesta: `Quedó registrada su solicitud de devolución #${resultado.devolucionId} para el pedido ${ped.codigo} (${resumenLineas(borrador.items)}; motivo: «${borrador.motivo}»). Una persona del equipo revisará su solicitud y se comunicará con usted.`,
    detalleTraza: `Solicitud de devolución #${resultado.devolucionId} creada en el ARM para el pedido ${ped.codigo} (queda pendiente de revisión humana).`,
  };
}

// ======================================================================
// PUNTO 2: cancelar un pedido (iniciado por el cliente)
// ======================================================================
// Nova entiende «ya no lo quiero / cancela mi pedido P-0003», CONFIRMA con el cliente antes de cancelar y comunica
// el resultado REAL que devuelve el ARM. Si el pedido ya está pagado o despachado, el ARM NO lo cancela y Nova deriva a una persona.

const RE_CANCELAR_PEDIDO = /\b(cancel\w*|anul\w*|dar de baja)\b[^.?!]{0,30}\b(pedido|compra|orden|p-\d{3,})\b|\b(pedido|compra|orden)\b[^.?!]{0,20}\b(cancel\w*|anul\w*)\b|\b(cancel\w*|anul\w*)\b[^.?!]{0,15}\bp-\d{3,}\b/;
const RE_YA_NO_LO_QUIERO = /\b(ya no (lo|la|los|las) (quiero|necesito)|ya no quiero (el|mi|ese|esa) (pedido|compra)|me arrepenti\w*|no (lo|la) voy a (comprar|llevar))\b/;
const RE_SI = /^(si|sí|ok|dale|claro|confirmo|confirmado|de acuerdo|adelante|si por favor|si,? (cancel\w*|confirmo)|por favor|cancelalo|cancelalo por favor|cancelelo)\W*$/i;
const RE_NO = /^(no|mejor no|no gracias|no cancel\w*|olvidalo|olvide\w*|dejalo|dejalo asi|ya no)\W*$/i;

type BorradorCancelacion = { codigo: string; actualizadoEn: number; resumen: string };
const borradoresCancelacion = new Map<string, BorradorCancelacion>();

function leerBorradorCancelacion(clave: string): BorradorCancelacion | undefined {
  const b = borradoresCancelacion.get(clave);
  if (!b) return undefined;
  if (Date.now() - b.actualizadoEn > TTL_BORRADOR_MS) {
    borradoresCancelacion.delete(clave);
    return undefined;
  }
  return b;
}

export function tieneBorradorCancelacion(tenantId: string, resourceId: string, threadId?: string | null): boolean {
  return !!leerBorradorCancelacion(claveDe(tenantId, resourceId, threadId));
}

const cancelable = (p: EstadoDePedido) => ["pendiente_pago", "por_validar", "rechazado"].includes(p.estado);
const describir = (p: EstadoDePedido) => `${p.codigo} (${p.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(", ")}; total Bs ${p.total_bs})`;

export function pareceIntencionCancelar(texto: string): boolean {
  return RE_CANCELAR_PEDIDO.test(sinTildes(texto));
}

/** Ejecuta la cancelación en el ARM y redacta la respuesta con el resultado real (nunca inventa). */
async function cancelarEnArm(p: { tenantId: string; resourceId: string; threadId?: string | null }, codigo: string): Promise<ResultadoFlujoPostventa> {
  const r = await arm.cancelarPedido({ tenantId: p.tenantId }, { resourceId: p.resourceId, codigo });
  if (r.ok) {
    return {
      respuesta:
        `Su pedido ${r.codigo} quedó cancelado.` +
        (r.stockRestaurado ? " Los productos que teníamos apartados volvieron al inventario." : "") +
        (r.pagoPendienteDeRevision ? " Como había enviado un comprobante, una persona del equipo revisará su caso y se comunicará con usted." : ""),
      detalleTraza: `Pedido ${r.codigo} cancelado por el ARM a pedido del cliente (confirmado antes).`,
    };
  }
  if (r.requierePersona) {
    // Pagado o ya despachado: el ARM NO cancela. Se deriva a una persona con un resumen.
    const negocio = await arm.obtenerNegocio({ tenantId: p.tenantId });
    await arm.crearTareaHumana(
      { tenantId: p.tenantId },
      {
        resourceId: p.resourceId,
        threadId: p.threadId,
        motivo: "otro",
        resumen: `El cliente pidió CANCELAR el pedido ${codigo}, pero el ARM no puede cancelarlo (${r.motivo}). Decidir si corresponde cancelar o reembolsar.`,
      },
    );
    return {
      respuesta: `Su pedido ${codigo} ${r.motivo === "ya_pagado" ? "ya está pagado" : "ya fue despachado"}, por lo que no puedo cancelarlo yo. Pasé su solicitud a una persona del equipo, que le escribirá en horario de atención (${negocio.horario_atencion.texto}).`,
      detalleTraza: `El ARM no cancela ${codigo} (${r.motivo}): se derivó a una persona (tarea humana).`,
    };
  }
  return {
    respuesta: r.motivo === "ya_cancelado" ? `Su pedido ${codigo} ya figuraba como cancelado.` : `No encuentro el pedido ${codigo} registrado a su nombre.`,
    detalleTraza: `El ARM respondió ${r.motivo} al cancelar ${codigo}.`,
  };
}

export async function gestionarCancelacion(p: {
  tenantId: string;
  resourceId: string;
  threadId?: string | null;
  texto: string;
}): Promise<ResultadoFlujoPostventa | null> {
  const texto = p.texto.trim();
  if (!texto) return null;
  const clave = claveDe(p.tenantId, p.resourceId, p.threadId);
  const pendiente = leerBorradorCancelacion(clave);
  const t = sinTildes(texto).replace(/[¡!¿?.,]/g, " ").replace(/\s+/g, " ").trim();

  // Espera la confirmación del cliente.
  if (pendiente) {
    if (RE_NO.test(t)) {
      borradoresCancelacion.delete(clave);
      return { respuesta: `De acuerdo, no cancelé el pedido ${pendiente.codigo}. ¿En qué más le puedo ayudar?`, detalleTraza: "El cliente no confirmó: no se canceló nada." };
    }
    if (RE_SI.test(t)) {
      borradoresCancelacion.delete(clave);
      return cancelarEnArm(p, pendiente.codigo);
    }
    const otroCodigo = texto.match(RE_CODIGO)?.[0]?.toUpperCase();
    if (!otroCodigo || otroCodigo === pendiente.codigo) {
      pendiente.actualizadoEn = Date.now();
      return { respuesta: `¿Confirma que desea cancelar el pedido ${pendiente.resumen}? Responda «sí» para cancelarlo o «no» para dejarlo como está.`, detalleTraza: "Cancelación: se espera un sí o un no explícito." };
    }
    borradoresCancelacion.delete(clave); // cambió de pedido: se reinicia con el nuevo código
  }

  const codigoDicho = texto.match(RE_CODIGO)?.[0]?.toUpperCase() ?? null;
  const quiereCancelar = pareceIntencionCancelar(texto);
  const yaNoLoQuiere = RE_YA_NO_LO_QUIERO.test(t);
  if (!quiereCancelar && !yaNoLoQuiere) return null;

  const pedidos = await arm.estadoPedido({ tenantId: p.tenantId }, { resourceId: p.resourceId });

  let elegido: EstadoDePedido | undefined;
  if (codigoDicho) {
    elegido = pedidos.find((x) => x.codigo === codigoDicho);
    if (!elegido) {
      // El ARM responde sin dar datos: el pedido no es de este cliente o no existe.
      return { respuesta: `No encuentro el pedido ${codigoDicho} registrado a su nombre. Verifique el código; si necesita ayuda, una persona del equipo puede atenderle.`, detalleTraza: `Cancelación: ${codigoDicho} no figura entre los pedidos de este cliente.` };
    }
  } else {
    // «ya no lo quiero» solo cuenta si hay un pedido activo (si no, es otra conversación: p. ej. quitar algo del carrito).
    const candidatos = pedidos.filter(cancelable);
    const activos = pedidos.filter((x) => x.estado !== "cancelado" && x.pedidoEstado !== "cancelado");
    if (candidatos.length === 1) {
      elegido = candidatos[0];
    } else if (candidatos.length > 1) {
      return { respuesta: `¿Cuál de sus pedidos desea cancelar? ${candidatos.map(describir).join(" · ")}. Indíqueme el código.`, detalleTraza: "Cancelación: varios pedidos posibles, se pregunta cuál." };
    } else if (activos.length === 1) {
      elegido = activos[0];
    } else if (activos.length > 1) {
      return { respuesta: `¿Cuál de sus pedidos desea cancelar? ${activos.map(describir).join(" · ")}. Indíqueme el código.`, detalleTraza: "Cancelación: varios pedidos activos, se pregunta cuál." };
    } else {
      if (!quiereCancelar) return null;
      return { respuesta: "No encuentro ningún pedido activo a su nombre para cancelar.", detalleTraza: "Cancelación: el cliente no tiene pedidos activos." };
    }
  }

  // Ya pagado: el ARM lo rechaza y Nova deriva a una persona (no hace falta confirmar algo que no se hará).
  if (!cancelable(elegido)) return cancelarEnArm(p, elegido.codigo);

  borradoresCancelacion.set(clave, { codigo: elegido.codigo, resumen: describir(elegido), actualizadoEn: Date.now() });
  return {
    respuesta: `¿Confirma que desea cancelar el pedido ${describir(elegido)}? Responda «sí» para cancelarlo o «no» para dejarlo como está.`,
    detalleTraza: `Cancelación: se pide confirmar antes de cancelar ${elegido.codigo}.`,
  };
}

/** Punto de entrada único del flujo de postventa del cliente (cancelación y devolución). */
export async function gestionarPostventa(p: { tenantId: string; resourceId: string; threadId?: string | null; texto: string }): Promise<ResultadoFlujoPostventa | null> {
  if (tieneBorradorCancelacion(p.tenantId, p.resourceId, p.threadId)) return gestionarCancelacion(p);
  if (tieneBorradorDevolucion(p.tenantId, p.resourceId, p.threadId)) return gestionarDevolucion(p);
  return (await gestionarCancelacion(p)) ?? gestionarDevolucion(p);
}
