import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { embeber, similitudCoseno } from "./embeddings";
import { limpiarTexto } from "./configuracion";

/**
 * CONOCIMIENTO del negocio (RF-02): políticas, garantías, devoluciones, preguntas frecuentes.
 *
 * Flujo: el dueño pega un texto o sube un PDF → se parte en fragmentos (BORRADOR) → el dueño lo publica → recién
 * entonces Nova puede usarlo. Antes de cada respuesta, el CÓDIGO busca los fragmentos relevantes y los pone en las
 * instrucciones de ese turno (igual que el catálogo). Nova solo afirma lo que figura ahí; la guardia lo verifica.
 *
 * Todo texto de aquí es DATO del negocio: nunca puede cambiar las reglas de Nova (y se acota y limpia al guardarlo).
 */

export const MAX_CARACTERES_FUENTE = 60_000;
export const MAX_FUENTES = 30;
const MAX_FRAGMENTO = 700;
const MIN_FRAGMENTO = 60;

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ---------- partir en fragmentos (función pura) ----------

/** Parte un texto largo en trozos de hasta `max` caracteres, respetando párrafos y oraciones. */
export function partirEnFragmentos(texto: string, max = MAX_FRAGMENTO): string[] {
  const limpio = texto.replace(/\r/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim();
  if (!limpio) return [];
  const parrafos = limpio.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  // Cada párrafo es una idea: un fragmento. Uno más largo que el máximo se parte por oraciones (y, si hace falta, a la fuerza).
  const piezas = parrafos.flatMap((parrafo) =>
    parrafo.length <= max ? [parrafo] : parrafo.split(/(?<=[.!?;:])\s+/).flatMap((o) => (o.length <= max ? [o] : o.match(new RegExp(`.{1,${max}}`, "g")) ?? [])),
  );
  // Un título suelto o una línea muy corta se pega a lo que sigue, para que no quede un fragmento sin sentido.
  const trozos: string[] = [];
  let corto = "";
  for (const pieza of piezas) {
    const junto = corto ? `${corto} ${pieza}` : pieza;
    if (junto.length > max) {
      trozos.push(corto);
      corto = pieza.length < MIN_FRAGMENTO ? pieza : "";
      if (!corto) trozos.push(pieza);
      continue;
    }
    if (junto.length < MIN_FRAGMENTO) corto = junto;
    else {
      trozos.push(junto);
      corto = "";
    }
  }
  if (corto) trozos.push(corto);
  return trozos.map((t) => t.trim()).filter(Boolean);
}

// ---------- búsqueda por palabras (función pura) ----------

const VACIAS = new Set(["de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas", "para", "con", "sin", "y", "o", "en", "por", "que", "se", "su", "sus", "al", "es", "son", "hay", "como", "cual", "cuales", "mi", "me", "lo", "le", "les", "si", "no", "tienen", "tiene", "puedo", "pueden", "quiero", "necesito", "ustedes", "esta", "este", "esto", "muy", "mas", "pero", "hola", "buenas", "buenos", "dias", "tardes", "noches"]);

/** Raíz aproximada: devolver / devolución / devoluciones → "devol"; garantía / garantizamos → "garan". */
const raiz = (w: string) => (w.length > 6 ? w.slice(0, 5) : w.length > 4 ? w.replace(/(es|s)$/, "") : w);

export function palabrasClave(texto: string): string[] {
  return [...new Set(sinTildes(texto).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !VACIAS.has(w)).map(raiz))];
}

export type FragmentoBuscable = { id: number; fuenteId: number; titulo: string; texto: string; embedding?: number[] | null };
export type Hallazgo = { id: number; fuenteId: number; titulo: string; texto: string; puntaje: number };

/**
 * Los mejores fragmentos para una consulta. Por palabras (peso según qué tan raras son entre los fragmentos del negocio),
 * y, si hay vectores de la consulta y del fragmento, por significado. Devuelve [] si nada se parece de verdad.
 */
export function buscarEnFragmentos(fragmentos: FragmentoBuscable[], consulta: string, opciones: { k?: number; vectorConsulta?: number[] | null } = {}): Hallazgo[] {
  const k = opciones.k ?? 3;
  const q = palabrasClave(consulta);
  if (fragmentos.length === 0 || q.length === 0) return [];

  const tokens = fragmentos.map((f) => new Set(palabrasClave(`${f.titulo} ${f.texto}`)));
  const df = (w: string) => tokens.filter((t) => t.has(w)).length;
  const idf = (w: string) => Math.log(1 + fragmentos.length / Math.max(1, df(w)));
  // Solo cuentan las palabras que aparecen en alguna política y que distinguen (no las que están en casi todas, como «tienda»).
  const conocidas = q.filter((w) => df(w) > 0 && !(fragmentos.length >= 3 && df(w) / fragmentos.length > 0.6));
  if (conocidas.length === 0 && !opciones.vectorConsulta) return [];
  const maximo = conocidas.reduce((a, w) => a + idf(w), 0) || 1;

  const puntuados = fragmentos.map((f, i) => {
    const lexico = conocidas.reduce((a, w) => a + (tokens[i].has(w) ? idf(w) : 0), 0) / maximo; // 0..1
    const semantico = opciones.vectorConsulta && f.embedding?.length ? Math.max(0, similitudCoseno(opciones.vectorConsulta, f.embedding)) : null;
    // Si hay vectores, mandan; las palabras exactas suman. Sin vectores, solo palabras.
    const puntaje = semantico === null ? lexico : 0.65 * semantico + 0.35 * lexico;
    const relevante = semantico === null ? lexico >= 0.5 : semantico >= 0.5 || lexico >= 0.5;
    return { f, puntaje, relevante };
  });

  return puntuados
    .filter((r) => r.relevante)
    .sort((a, b) => b.puntaje - a.puntaje)
    .slice(0, k)
    .map(({ f, puntaje }) => ({ id: f.id, fuenteId: f.fuenteId, titulo: f.titulo, texto: f.texto, puntaje }));
}

// ---------- ¿el cliente pregunta por una política? (función pura) ----------

const RE_POLITICA = /\b(garanti\w*|devol\w*|cambio\w*|cambiar|reembols\w*|politica\w*|condicion\w*|plazo\w*|factura\w*|credito|fiado|cuotas?|anticipo|reserva\w*|apartar|demora\w*|tarda\w*|cuanto tiempo|aceptan|aceptas|formas? de pago|medios? de pago|cobertura|requisitos?|metodos? de pago)\b/;

export function pareceConsultaDePolitica(texto: string): boolean {
  return RE_POLITICA.test(sinTildes(texto));
}

/** Señales de que el cliente YA tiene un problema (no es una duda previa a comprar): eso lo atiende una persona. */
const RE_PROBLEMA = /\b(no funciona|no sirve|defectuos\w*|da[nñ]ad\w*|roto|rota|mal estado|llego mal|compre|compr[eé]|me vendieron|mi pedido|mi compra|reclamo|queja|estafa\w*|llego roto|exijo|quiero devolver|quiero mi dinero|devuelvanme)\b/;

export const tieneProblemaDeclarado = (texto: string) => RE_PROBLEMA.test(sinTildes(texto));

// ---------- base de datos ----------

type FuenteFila = typeof schema.fuentesConocimiento.$inferSelect;

export async function listarFuentes(tenantId: string): Promise<Array<FuenteFila & { fragmentos: number }>> {
  const fuentes = await db.select().from(schema.fuentesConocimiento).where(eq(schema.fuentesConocimiento.tenantId, tenantId)).orderBy(asc(schema.fuentesConocimiento.id));
  const frag = await db.select({ fuenteId: schema.fragmentos.fuenteId }).from(schema.fragmentos).where(eq(schema.fragmentos.tenantId, tenantId));
  return fuentes.map((f) => ({ ...f, fragmentos: frag.filter((x) => x.fuenteId === f.id).length }));
}

export async function crearFuente(tenantId: string, p: { titulo: string; texto: string; tipo?: "texto" | "pdf"; documentoId?: number | null }): Promise<{ ok: true; id: number; fragmentos: number } | { ok: false; error: string }> {
  const titulo = limpiarTexto(p.titulo, 80);
  if (titulo.length < 2) return { ok: false, error: "Póngale un título corto (por ejemplo «Garantías y devoluciones»)." };
  if (p.texto.length > MAX_CARACTERES_FUENTE) return { ok: false, error: `El texto es demasiado largo (máximo ${MAX_CARACTERES_FUENTE} caracteres). Divídalo en varios.` };
  const partes = partirEnFragmentos(p.texto).slice(0, 200);
  if (partes.length === 0) return { ok: false, error: "No encontré texto para guardar." };

  const existentes = await db.select({ id: schema.fuentesConocimiento.id }).from(schema.fuentesConocimiento).where(eq(schema.fuentesConocimiento.tenantId, tenantId));
  if (existentes.length >= MAX_FUENTES) return { ok: false, error: `Llegó al máximo de ${MAX_FUENTES} documentos de conocimiento. Elimine alguno.` };

  const vectores = await embeber(partes); // null si no hay modelo: se busca por palabras
  const id = await db.transaction(async (tx) => {
    const [f] = await tx.insert(schema.fuentesConocimiento).values({ tenantId, titulo, tipo: p.tipo ?? "texto", documentoId: p.documentoId ?? null }).returning({ id: schema.fuentesConocimiento.id });
    await tx.insert(schema.fragmentos).values(partes.map((texto, i) => ({ tenantId, fuenteId: f.id, orden: i, texto, embedding: vectores?.[i] ?? null })));
    await tx.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "conocimiento_creado", entidad: "fuente", entidadId: String(f.id), detalle: { titulo, fragmentos: partes.length } });
    return f.id;
  });
  return { ok: true, id, fragmentos: partes.length };
}

export async function publicarFuente(tenantId: string, id: number): Promise<boolean> {
  const r = await db.update(schema.fuentesConocimiento).set({ estado: "publicado" }).where(and(eq(schema.fuentesConocimiento.tenantId, tenantId), eq(schema.fuentesConocimiento.id, id))).returning({ id: schema.fuentesConocimiento.id });
  if (r.length) await db.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "conocimiento_publicado", entidad: "fuente", entidadId: String(id) });
  return r.length > 0;
}

export async function eliminarFuente(tenantId: string, id: number): Promise<boolean> {
  const r = await db.delete(schema.fuentesConocimiento).where(and(eq(schema.fuentesConocimiento.tenantId, tenantId), eq(schema.fuentesConocimiento.id, id))).returning({ id: schema.fuentesConocimiento.id });
  if (r.length) await db.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "conocimiento_eliminado", entidad: "fuente", entidadId: String(id) });
  return r.length > 0;
}

/** Fragmentos PUBLICADOS del negocio (lo único que ve Nova). */
async function fragmentosPublicados(tenantId: string): Promise<FragmentoBuscable[]> {
  const filas = await db
    .select({ id: schema.fragmentos.id, fuenteId: schema.fragmentos.fuenteId, titulo: schema.fuentesConocimiento.titulo, texto: schema.fragmentos.texto, embedding: schema.fragmentos.embedding })
    .from(schema.fragmentos)
    .innerJoin(schema.fuentesConocimiento, eq(schema.fragmentos.fuenteId, schema.fuentesConocimiento.id))
    .where(and(eq(schema.fragmentos.tenantId, tenantId), eq(schema.fuentesConocimiento.tenantId, tenantId), eq(schema.fuentesConocimiento.estado, "publicado")))
    .orderBy(asc(schema.fragmentos.fuenteId), asc(schema.fragmentos.orden));
  return filas.map((f) => ({ ...f, embedding: Array.isArray(f.embedding) ? (f.embedding as number[]) : null }));
}

export async function buscarConocimiento(tenantId: string, consulta: string, k = 3): Promise<Hallazgo[]> {
  const fragmentos = await fragmentosPublicados(tenantId);
  if (fragmentos.length === 0) return [];
  const hayVectores = fragmentos.some((f) => f.embedding?.length);
  const vectorConsulta = hayVectores ? ((await embeber([consulta]))?.[0] ?? null) : null;
  return buscarEnFragmentos(fragmentos, consulta, { k, vectorConsulta });
}

export type ContextoPoliticas = { contexto: string; textoPermitido: string } | null;

/**
 * Contexto de políticas para ESTE mensaje, o null si no corresponde. `textoPermitido` es lo único de donde Nova puede sacar
 * cifras de política (plazos, porcentajes): la guardia lo usa para atrapar cifras inventadas.
 */
export async function contextoPoliticas(tenantId: string, texto: string): Promise<ContextoPoliticas> {
  const hallazgos = await buscarConocimiento(tenantId, texto);
  if (hallazgos.length > 0) {
    return {
      textoPermitido: hallazgos.map((h) => h.texto).join("\n"),
      contexto: [
        "Políticas e información REAL del negocio que responden a este mensaje (la cargó el dueño):",
        ...hallazgos.map((h) => `* [${h.titulo}] ${h.texto}`),
        "",
        "CÓMO USARLO: responda SOLO con lo que dicen estos textos, con sus mismos plazos, cifras y condiciones. No agregue plazos, porcentajes ni condiciones que no figuren aquí. Si falta un dato, diga que no lo tiene y ofrezca que una persona del equipo se lo confirme.",
      ].join("\n"),
    };
  }
  // Pregunta de política sin respaldo: se le dice al modelo ANTES de que responda, para que no invente (el "500 en vez de 50").
  if (pareceConsultaDePolitica(texto)) {
    return {
      textoPermitido: "",
      contexto:
        "El cliente pregunta por una política, garantía, plazo o condición, y el negocio NO tiene cargada información sobre eso. NO invente plazos, porcentajes, condiciones ni promesas. Diga con amabilidad que no tiene ese dato a mano y que una persona del equipo se lo confirmará en horario de atención.",
    };
  }
  return null;
}
