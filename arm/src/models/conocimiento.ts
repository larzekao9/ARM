import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { limpiarTexto } from "./configuracion";


/**
 * CONOCIMIENTO del negocio (RF-02): políticas, garantías, devoluciones, preguntas frecuentes.
 *
 * Flujo: el dueño pega un texto o sube un PDF → se parte en fragmentos (BORRADOR) → el dueño lo publica → recién
 * entonces queda como política vigente del negocio.
 *
 * Todo texto de aquí es DATO del negocio (se acota y limpia al guardarlo).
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

export type FragmentoBuscable = { id: number; fuenteId: number; titulo: string; texto: string };
export type Hallazgo = { id: number; fuenteId: number; titulo: string; texto: string; puntaje: number };

/** «¿Qué políticas tienen?»: palabras que piden todas, no un tema. */
const PIDE_TODAS = new Set(["politicas", "condiciones"].map(raiz));

/**
 * Los mejores fragmentos para una consulta, por palabras (peso según qué tan raras son entre los fragmentos del negocio).
 * Devuelve [] si nada se parece de verdad.
 */
export function buscarEnFragmentos(fragmentos: FragmentoBuscable[], consulta: string, opciones: { k?: number } = {}): Hallazgo[] {
  const k = opciones.k ?? 3;
  const q = palabrasClave(consulta);
  if (fragmentos.length === 0 || q.length === 0) return [];
  if (q.every((w) => PIDE_TODAS.has(w))) {
    const primeros = new Map<number, FragmentoBuscable>();
    for (const f of fragmentos) if (!primeros.has(f.fuenteId)) primeros.set(f.fuenteId, f);
    return [...primeros.values()].slice(0, k).map((f) => ({ ...f, puntaje: 1 }));
  }

  const tokens = fragmentos.map((f) => new Set(palabrasClave(`${f.titulo} ${f.texto}`)));
  const df = (w: string) => tokens.filter((t) => t.has(w)).length;
  const idf = (w: string) => Math.log(1 + fragmentos.length / Math.max(1, df(w)));
  // Solo cuentan las palabras que aparecen en alguna política y que distinguen (no las que están en casi todas, como «tienda»).
  const conocidas = q.filter((w) => df(w) > 0 && !(fragmentos.length >= 3 && df(w) / fragmentos.length > 0.6));
  if (conocidas.length === 0) return [];
  const maximo = conocidas.reduce((a, w) => a + idf(w), 0) || 1;

  const puntuados = fragmentos.map((f, i) => {
    const lexico = conocidas.reduce((a, w) => a + (tokens[i].has(w) ? idf(w) : 0), 0) / maximo; // 0..1
    const puntaje = lexico;
    const relevante = lexico >= 0.5;
    return { f, puntaje, relevante };
  });

  return puntuados
    .filter((r) => r.relevante)
    .sort((a, b) => b.puntaje - a.puntaje)
    .slice(0, k)
    .map(({ f, puntaje }) => ({ id: f.id, fuenteId: f.fuenteId, titulo: f.titulo, texto: f.texto, puntaje }));
}

// ---------- ¿el cliente pregunta por una política? (función pura) ----------



/** Señales de que el cliente YA tiene un problema (no es una duda previa a comprar): eso lo atiende una persona. */


// ---------- base de datos ----------

type FuenteFila = typeof schema.fuentesConocimiento.$inferSelect;

export async function crearFuente(tenantId: string, p: { titulo: string; texto: string; tipo?: "texto" | "pdf"; documentoId?: number | null }): Promise<{ ok: true; id: number; fragmentos: number } | { ok: false; error: string }> {
  const titulo = limpiarTexto(p.titulo, 80);
  if (titulo.length < 2) return { ok: false, error: "Póngale un título corto (por ejemplo «Garantías y devoluciones»)." };
  if (p.texto.length > MAX_CARACTERES_FUENTE) return { ok: false, error: `El texto es demasiado largo (máximo ${MAX_CARACTERES_FUENTE} caracteres). Divídalo en varios.` };
  const partes = partirEnFragmentos(p.texto).slice(0, 200);
  if (partes.length === 0) return { ok: false, error: "No encontré texto para guardar." };

  const existentes = await db.select({ id: schema.fuentesConocimiento.id }).from(schema.fuentesConocimiento).where(eq(schema.fuentesConocimiento.tenantId, tenantId));
  if (existentes.length >= MAX_FUENTES) return { ok: false, error: `Llegó al máximo de ${MAX_FUENTES} documentos de conocimiento. Elimine alguno.` };

  const id = await db.transaction(async (tx) => {
    const [f] = await tx.insert(schema.fuentesConocimiento).values({ tenantId, titulo, tipo: p.tipo ?? "texto", documentoId: p.documentoId ?? null }).returning({ id: schema.fuentesConocimiento.id });
    await tx.insert(schema.fragmentos).values(partes.map((texto, i) => ({ tenantId, fuenteId: f.id, orden: i, texto})));
    await tx.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "conocimiento_creado", entidad: "fuente", entidadId: String(f.id), detalle: { titulo, fragmentos: partes.length } });
    return f.id;
  });
  return { ok: true, id, fragmentos: partes.length };
}

/** Cambia título y texto. Conserva el estado: si estaba publicada, el agente usa el texto nuevo desde ya. */
export async function actualizarFuente(tenantId: string, id: number, p: { titulo: string; texto: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const titulo = limpiarTexto(p.titulo, 80);
  if (titulo.length < 2) return { ok: false, error: "Póngale un título corto (por ejemplo «Garantías y devoluciones»)." };
  if (p.texto.length > MAX_CARACTERES_FUENTE) return { ok: false, error: `El texto es demasiado largo (máximo ${MAX_CARACTERES_FUENTE} caracteres). Divídalo en varios.` };
  const partes = partirEnFragmentos(p.texto).slice(0, 200);
  if (partes.length === 0) return { ok: false, error: "No encontré texto para guardar." };

  const existe = await db.transaction(async (tx) => {
    const r = await tx
      .update(schema.fuentesConocimiento)
      .set({ titulo })
      .where(and(eq(schema.fuentesConocimiento.tenantId, tenantId), eq(schema.fuentesConocimiento.id, id)))
      .returning({ id: schema.fuentesConocimiento.id });
    if (r.length === 0) return false;
    await tx.delete(schema.fragmentos).where(and(eq(schema.fragmentos.tenantId, tenantId), eq(schema.fragmentos.fuenteId, id)));
    await tx.insert(schema.fragmentos).values(partes.map((texto, i) => ({ tenantId, fuenteId: id, orden: i, texto })));
    await tx.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "conocimiento_editado", entidad: "fuente", entidadId: String(id), detalle: { titulo, fragmentos: partes.length } });
    return true;
  });
  return existe ? { ok: true } : { ok: false, error: "Esa política ya no existe." };
}

export async function listarFuentes(tenantId: string): Promise<Array<FuenteFila & { fragmentos: number; texto: string }>> {
  const fuentes = await db.select().from(schema.fuentesConocimiento).where(eq(schema.fuentesConocimiento.tenantId, tenantId)).orderBy(asc(schema.fuentesConocimiento.id));
  const frag = await db
    .select({ fuenteId: schema.fragmentos.fuenteId, texto: schema.fragmentos.texto })
    .from(schema.fragmentos)
    .where(eq(schema.fragmentos.tenantId, tenantId))
    .orderBy(asc(schema.fragmentos.orden));
  return fuentes.map((f) => {
    const propios = frag.filter((x) => x.fuenteId === f.id);
    return { ...f, fragmentos: propios.length, texto: propios.map((x) => x.texto).join("\n\n") };
  });
}

export async function publicarFuente(tenantId: string, id: number): Promise<boolean> {
  const r = await db.update(schema.fuentesConocimiento).set({ estado: "publicado" }).where(and(eq(schema.fuentesConocimiento.tenantId, tenantId), eq(schema.fuentesConocimiento.id, id))).returning({ id: schema.fuentesConocimiento.id });
  if (r.length) await db.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "conocimiento_publicado", entidad: "fuente", entidadId: String(id) });
  return r.length > 0;
}

/** Fragmentos PUBLICADOS del negocio (las vigentes del negocio). */
async function fragmentosPublicados(tenantId: string): Promise<FragmentoBuscable[]> {
  const filas = await db
    .select({ id: schema.fragmentos.id, fuenteId: schema.fragmentos.fuenteId, titulo: schema.fuentesConocimiento.titulo, texto: schema.fragmentos.texto })
    .from(schema.fragmentos)
    .innerJoin(schema.fuentesConocimiento, eq(schema.fragmentos.fuenteId, schema.fuentesConocimiento.id))
    .where(and(eq(schema.fragmentos.tenantId, tenantId), eq(schema.fuentesConocimiento.tenantId, tenantId), eq(schema.fuentesConocimiento.estado, "publicado")))
    .orderBy(asc(schema.fragmentos.fuenteId), asc(schema.fragmentos.orden));
  return filas;
}

export async function eliminarFuente(tenantId: string, id: number): Promise<boolean> {
  const r = await db.delete(schema.fuentesConocimiento).where(and(eq(schema.fuentesConocimiento.tenantId, tenantId), eq(schema.fuentesConocimiento.id, id))).returning({ id: schema.fuentesConocimiento.id });
  if (r.length) await db.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: "conocimiento_eliminado", entidad: "fuente", entidadId: String(id) });
  return r.length > 0;
}

export async function buscarConocimiento(tenantId: string, consulta: string, k = 3): Promise<Hallazgo[]> {
  const fragmentos = await fragmentosPublicados(tenantId);
  if (fragmentos.length === 0) return [];
  return buscarEnFragmentos(fragmentos, consulta, { k });
}
