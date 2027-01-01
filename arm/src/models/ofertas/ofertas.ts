import { localDelNegocio } from "../datos";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { OfertaEnProducto, OfertaPublica } from "@nova/contrato";
import { db, schema } from "../db";
import { emitirEvento } from "../eventos-salida";
import {
  ZONA_HORARIA_OFERTAS_DEFECTO,
  aplicarOfertas,
  calcularDescuentoLinea,
  estadoDeOferta,
  estaVigente,
  etiquetaDeOferta,
  precioOfertaUnitario,
  type AlcanceOferta,
  type EstadoOferta,
  type OfertaParaCalculo,
  type TipoOferta,
} from "./aplicar";

/**
 * Escritor único y lecturas del módulo OFERTAS.
 * Solo este archivo escribe `ofertas`, `oferta_productos` y `oferta_categorias`.
 */

const sinTildes = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function zonaValida(z: unknown): string {
  if (typeof z !== "string" || !z.trim() || z.length > 60) return ZONA_HORARIA_OFERTAS_DEFECTO;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: z.trim() });
    return z.trim();
  } catch {
    return ZONA_HORARIA_OFERTAS_DEFECTO;
  }
}

export async function zonaHorariaOfertas(tenantId: string): Promise<string> {
  const [neg] = await db
    .select({ config: schema.negocios.config })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, tenantId));
  const cfg = (neg?.config ?? {}) as Record<string, any>;
  return zonaValida(cfg.negocio?.zona_horaria ?? cfg.agenda?.zona_horaria ?? cfg.zona_horaria);
}

export type OfertaCompleta = OfertaParaCalculo & {
  tenantId: string;
  descripcion: string | null;
  creadoPor: string;
  creado: Date;
  actualizado: Date;
  productoIds: string[];
  categoriaIds: number[];
  etiqueta: string;
  estado: EstadoOferta;
};

export const EntradaOfertaSchema = z
  .object({
    nombre: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres").max(80, "Máximo 80 caracteres"),
    descripcion: z.string().trim().max(300, "Máximo 300 caracteres").nullable().optional(),
    tipo: z.enum(["porcentaje", "monto", "precio_especial", "lleva_paga"]),
    valor: z.number().nullable().optional(),
    lleva: z.number().int().nullable().optional(),
    paga: z.number().int().nullable().optional(),
    alcance: z.enum(["producto", "categoria", "tienda"]),
    productoIds: z.array(z.string().trim().min(1)).max(200).optional(),
    categoriaIds: z.array(z.number().int().positive()).max(100).optional(),
    desdeUnidades: z.number().int().min(1, "Mínimo 1 unidad").max(1000).default(1),
    inicia: z.coerce.date(),
    termina: z.coerce.date().nullable().optional(),
    activa: z.boolean().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.tipo === "porcentaje") {
      if (d.valor == null || d.valor < 1 || d.valor > 90) {
        ctx.addIssue({ code: "custom", path: ["valor"], message: "El porcentaje debe estar entre 1 y 90." });
      }
    } else if (d.tipo === "monto" || d.tipo === "precio_especial") {
      if (d.valor == null || d.valor <= 0) {
        ctx.addIssue({ code: "custom", path: ["valor"], message: "El monto debe ser mayor a 0." });
      }
    } else if (d.tipo === "lleva_paga") {
      if (d.lleva == null || d.paga == null || d.paga < 1 || d.lleva <= d.paga) {
        ctx.addIssue({ code: "custom", path: ["lleva"], message: "En lleva/paga, 'lleva' debe ser mayor que 'paga' y 'paga' al menos 1." });
      }
    }
    if (d.termina && d.termina < d.inicia) {
      ctx.addIssue({ code: "custom", path: ["termina"], message: "La fecha de fin no puede ser anterior al inicio." });
    }
    if (d.alcance === "producto" && (!d.productoIds || d.productoIds.length === 0)) {
      ctx.addIssue({ code: "custom", path: ["productoIds"], message: "Elige al menos un producto." });
    }
    if (d.alcance === "categoria" && (!d.categoriaIds || d.categoriaIds.length === 0)) {
      ctx.addIssue({ code: "custom", path: ["categoriaIds"], message: "Elige al menos una categoría." });
    }
  });

export type EntradaOferta = z.input<typeof EntradaOfertaSchema>;

async function hidratarOfertas(
  tenantId: string,
  filas: Array<typeof schema.ofertas.$inferSelect>,
  ahora: Date,
  zona: string,
): Promise<OfertaCompleta[]> {
  if (filas.length === 0) return [];
  const ids = filas.map((f) => f.id);
  const prods = await db
    .select({ ofertaId: schema.ofertaProductos.ofertaId, productoId: schema.ofertaProductos.productoId })
    .from(schema.ofertaProductos)
    .where(and(eq(schema.ofertaProductos.tenantId, tenantId), inArray(schema.ofertaProductos.ofertaId, ids)));
  const cats = await db
    .select({ ofertaId: schema.ofertaCategorias.ofertaId, categoriaId: schema.ofertaCategorias.categoriaId })
    .from(schema.ofertaCategorias)
    .where(and(eq(schema.ofertaCategorias.tenantId, tenantId), inArray(schema.ofertaCategorias.ofertaId, ids)));

  const prodsPorOferta = new Map<number, string[]>();
  for (const r of prods) {
    const arr = prodsPorOferta.get(r.ofertaId) ?? [];
    arr.push(r.productoId);
    prodsPorOferta.set(r.ofertaId, arr);
  }
  const catsPorOferta = new Map<number, number[]>();
  for (const r of cats) {
    const arr = catsPorOferta.get(r.ofertaId) ?? [];
    arr.push(r.categoriaId);
    catsPorOferta.set(r.ofertaId, arr);
  }

  const { moneda } = await localDelNegocio(tenantId);
  return filas.map((f) => {
    const base: OfertaParaCalculo = {
      moneda,
      id: f.id,
      nombre: f.nombre,
      tipo: f.tipo as TipoOferta,
      valor: f.valor ?? null,
      lleva: f.lleva ?? null,
      paga: f.paga ?? null,
      alcance: f.alcance as AlcanceOferta,
      desdeUnidades: f.desdeUnidades,
      inicia: f.inicia,
      termina: f.termina ?? null,
      activa: f.activa,
      productoIds: prodsPorOferta.get(f.id) ?? [],
      categoriaIds: catsPorOferta.get(f.id) ?? [],
    };
    return {
      ...base,
      tenantId: f.tenantId,
      descripcion: f.descripcion ?? null,
      creadoPor: f.creadoPor,
      creado: f.creado,
      actualizado: f.actualizado,
      productoIds: base.productoIds!,
      categoriaIds: base.categoriaIds!,
      etiqueta: etiquetaDeOferta(base),
      estado: estadoDeOferta(base, ahora, zona),
    };
  });
}

/** Todas las ofertas del negocio (para el panel). */
export async function listarOfertas(tenantId: string, ahora = new Date()): Promise<OfertaCompleta[]> {
  const [zona, filas] = await Promise.all([
    zonaHorariaOfertas(tenantId),
    db
      .select()
      .from(schema.ofertas)
      .where(eq(schema.ofertas.tenantId, tenantId))
      .orderBy(asc(schema.ofertas.id)),
  ]);
  return hidratarOfertas(tenantId, filas, ahora, zona);
}

/** Una oferta por id (o null si no existe en ese negocio). */
export async function obtenerOferta(tenantId: string, id: number, ahora = new Date()): Promise<OfertaCompleta | null> {
  const [zona, filas] = await Promise.all([
    zonaHorariaOfertas(tenantId),
    db
      .select()
      .from(schema.ofertas)
      .where(and(eq(schema.ofertas.tenantId, tenantId), eq(schema.ofertas.id, id))),
  ]);
  if (filas.length === 0) return null;
  const [res] = await hidratarOfertas(tenantId, filas, ahora, zona);
  return res ?? null;
}

/** Carga ofertas por ids sin filtrar por vigencia ni activa (usado en D9 al modificar un pedido). */
export async function ofertasPorIds(tenantId: string, ids: number[]): Promise<Map<number, OfertaParaCalculo>> {
  const unicos = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))];
  if (unicos.length === 0) return new Map();
  const filas = await db
    .select()
    .from(schema.ofertas)
    .where(and(eq(schema.ofertas.tenantId, tenantId), inArray(schema.ofertas.id, unicos)));
  const mapa = new Map<number, OfertaParaCalculo>();
  const { moneda } = await localDelNegocio(tenantId);
  for (const f of filas) {
    mapa.set(f.id, {
      moneda,
      id: f.id,
      nombre: f.nombre,
      tipo: f.tipo as TipoOferta,
      valor: f.valor ?? null,
      lleva: f.lleva ?? null,
      paga: f.paga ?? null,
      alcance: f.alcance as AlcanceOferta,
      desdeUnidades: f.desdeUnidades,
      inicia: f.inicia,
      termina: f.termina ?? null,
      activa: f.activa,
    });
  }
  return mapa;
}

/** Ofertas vigentes hoy en la zona horaria del negocio. */
export async function ofertasVigentes(tenantId: string, ahora = new Date()): Promise<OfertaCompleta[]> {
  const zona = await zonaHorariaOfertas(tenantId);
  const filas = await db
    .select()
    .from(schema.ofertas)
    .where(and(eq(schema.ofertas.tenantId, tenantId), eq(schema.ofertas.activa, true)))
    .orderBy(asc(schema.ofertas.id));
  const todas = await hidratarOfertas(tenantId, filas, ahora, zona);
  return todas.filter((o) => estaVigente(o, ahora, zona));
}

/** Ofertas vigentes aplicables a un conjunto de productos (alcance tienda, producto o categoría). */
export async function ofertasParaProductos(
  tenantId: string,
  productoIds: string[],
  ahora = new Date(),
): Promise<{ zonaHoraria: string; ofertas: OfertaCompleta[]; categoriasPorProducto: Map<string, number> }> {
  const zona = await zonaHorariaOfertas(tenantId);
  const limpios = [...new Set(productoIds.map((p) => p.trim()).filter(Boolean))];
  const categoriasPorProducto = new Map<string, number>();
  if (limpios.length === 0) return { zonaHoraria: zona, ofertas: [], categoriasPorProducto };

  const filasProd = await db
    .select({ id: schema.productos.id, categoriaId: schema.productos.categoriaId })
    .from(schema.productos)
    .where(and(eq(schema.productos.tenantId, tenantId), inArray(schema.productos.id, limpios)));
  const catIds = new Set<number>();
  for (const fp of filasProd) {
    categoriasPorProducto.set(fp.id.toLowerCase(), fp.categoriaId);
    catIds.add(fp.categoriaId);
  }

  const vigentes = await ofertasVigentes(tenantId, ahora);
  const idsLower = new Set(limpios.map((x) => x.toLowerCase()));
  const relevantes = vigentes.filter((o) => {
    if (o.alcance === "tienda") return true;
    if (o.alcance === "producto") return o.productoIds.some((pid) => idsLower.has(pid.toLowerCase()));
    if (o.alcance === "categoria") return o.categoriaIds.some((cid) => catIds.has(cid));
    return false;
  });
  return { zonaHoraria: zona, ofertas: relevantes, categoriasPorProducto };
}

/** Mejor oferta vigente para mostrar en cada producto (catálogo API v1 y tienda web). */
export async function mejorOfertaPorProducto(
  tenantId: string,
  productos: Array<{ id: string; precio_bs: number }>,
  ahora = new Date(),
): Promise<Map<string, OfertaEnProducto>> {
  const res = new Map<string, OfertaEnProducto>();
  if (productos.length === 0) return res;

  const { zonaHoraria, ofertas, categoriasPorProducto } = await ofertasParaProductos(
    tenantId,
    productos.map((p) => p.id),
    ahora,
  );
  if (ofertas.length === 0) return res;

  for (const prod of productos) {
    const catId = categoriasPorProducto.get(prod.id.toLowerCase()) ?? -1;
    // Primero probamos con 1 unidad; si ninguna aplica a 1 unidad (p. ej. lleva_paga o desde_unidades > 1),
    // elegimos la mejor alcanzable para ese producto evaluada en su mínimo de unidades.
    const [aplicada1] = aplicarOfertas(
      [{ productoId: prod.id, categoriaId: catId, precio_bs: prod.precio_bs, cantidad: 1 }],
      ofertas,
      ahora,
      zonaHoraria,
    );
    let elegida: OfertaCompleta | null = aplicada1?.oferta
      ? (ofertas.find((o) => o.id === aplicada1.oferta!.id) ?? null)
      : null;

    if (!elegida) {
      let mejorAhorro = 0;
      for (const o of ofertas) {
        const alcanza =
          o.alcance === "tienda" ||
          (o.alcance === "producto" && o.productoIds.some((x) => x.toLowerCase() === prod.id.toLowerCase())) ||
          (o.alcance === "categoria" && o.categoriaIds.includes(catId));
        if (!alcanza) continue;
        const cantEval = o.tipo === "lleva_paga" ? Math.max(o.lleva ?? 2, o.desdeUnidades) : Math.max(1, o.desdeUnidades);
        const desc = calcularDescuentoLinea(prod.precio_bs, cantEval, o);
        if (desc > mejorAhorro || (desc === mejorAhorro && elegida !== null && o.id < elegida.id)) {
          elegida = o;
          mejorAhorro = desc;
        }
      }
    }

    if (elegida) {
      res.set(prod.id, {
        id: elegida.id,
        nombre: elegida.nombre,
        tipo: elegida.tipo,
        etiqueta: elegida.etiqueta,
        desde_unidades: elegida.desdeUnidades,
        termina: elegida.termina ? elegida.termina.toISOString() : null,
        precio_oferta_bs: precioOfertaUnitario(prod.precio_bs, elegida),
      });
    }
  }
  return res;
}

/** Búsqueda de ofertas vigentes para la operación `consultarOfertas` de la API v1 (máx. 10). */
export async function buscarOfertas(
  tenantId: string,
  filtros: { texto?: string; productoIds?: string[] } = {},
  ahora = new Date(),
): Promise<OfertaPublica[]> {
  const vigentes = await ofertasVigentes(tenantId, ahora);
  if (vigentes.length === 0) return [];

  // Solo productos activos y visibles para clientes (A8 test 13: producto oculto no aparece).
  const prodsVisibles = await db
    .select({
      id: schema.productos.id,
      nombre: schema.productos.nombre,
      precioBs: schema.productos.precioBs,
      categoriaId: schema.productos.categoriaId,
      categoriaNombre: schema.categorias.nombre,
    })
    .from(schema.productos)
    .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
    .where(
      and(
        eq(schema.productos.tenantId, tenantId),
        eq(schema.productos.activo, true),
        eq(schema.productos.visibleClientes, true),
      ),
    )
    .orderBy(asc(schema.productos.id));

  const tokens = filtros.texto
    ? sinTildes(filtros.texto)
        .split(/[^a-z0-9ñ]+/)
        .filter((t) => t.length >= 2)
    : [];
  const idsBuscados = new Set((filtros.productoIds ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean));

  const salida: OfertaPublica[] = [];

  for (const o of vigentes) {
    const idsSet = new Set(o.productoIds.map((x) => x.toLowerCase()));
    const catsSet = new Set(o.categoriaIds);
    const alcanzados = prodsVisibles.filter((p) => {
      if (o.alcance === "tienda") return true;
      if (o.alcance === "producto") return idsSet.has(p.id.toLowerCase());
      return catsSet.has(p.categoriaId);
    });

    // Si es de alcance producto/categoría y no tiene ningún producto visible, no la exponemos al cliente.
    if (o.alcance !== "tienda" && alcanzados.length === 0) continue;

    if (idsBuscados.size > 0) {
      const tocaAlguno = alcanzados.some((p) => idsBuscados.has(p.id.toLowerCase()));
      if (!tocaAlguno) continue;
    }

    if (tokens.length > 0) {
      const textoOferta = sinTildes(
        [
          o.nombre,
          o.descripcion ?? "",
          o.etiqueta,
          ...alcanzados.map((p) => `${p.id} ${p.nombre} ${p.categoriaNombre}`),
        ].join(" "),
      );
      const coincide = tokens.some((t) => textoOferta.includes(t));
      if (!coincide) continue;
    }

    const prodsMuestra =
      idsBuscados.size > 0
        ? alcanzados.filter((p) => idsBuscados.has(p.id.toLowerCase())).slice(0, 10)
        : alcanzados.slice(0, 10);

    salida.push({
      id: o.id,
      nombre: o.nombre,
      descripcion: o.descripcion,
      tipo: o.tipo,
      etiqueta: o.etiqueta,
      alcance: o.alcance,
      desde_unidades: o.desdeUnidades,
      inicia: o.inicia.toISOString(),
      termina: o.termina ? o.termina.toISOString() : null,
      productos: prodsMuestra.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        precio_bs: p.precioBs,
        precio_oferta_bs: precioOfertaUnitario(p.precioBs, o),
      })),
    });

    if (salida.length >= 10) break;
  }

  return salida;
}

// ---------- Escritor único ----------

export type ResultadoEscrituraOferta =
  | { ok: true; id: number }
  | { ok: false; error: string };

async function validarDestinosTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  tenantId: string,
  alcance: AlcanceOferta,
  productoIds: string[],
  categoriaIds: number[],
): Promise<{ ok: true; productoIds: string[]; categoriaIds: number[] } | { ok: false; error: string }> {
  if (alcance === "producto") {
    const unicos = [...new Set(productoIds.map((x) => x.trim()).filter(Boolean))];
    const existentes = await tx
      .select({ id: schema.productos.id })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), inArray(schema.productos.id, unicos)));
    if (existentes.length !== unicos.length) {
      return { ok: false, error: "Alguno de los productos seleccionados no existe en este negocio." };
    }
    return { ok: true, productoIds: existentes.map((e) => e.id), categoriaIds: [] };
  }
  if (alcance === "categoria") {
    const unicos = [...new Set(categoriaIds)];
    const existentes = await tx
      .select({ id: schema.categorias.id })
      .from(schema.categorias)
      .where(and(eq(schema.categorias.tenantId, tenantId), inArray(schema.categorias.id, unicos)));
    if (existentes.length !== unicos.length) {
      return { ok: false, error: "Alguna de las categorías seleccionadas no existe en este negocio." };
    }
    return { ok: true, productoIds: [], categoriaIds: existentes.map((e) => e.id) };
  }
  return { ok: true, productoIds: [], categoriaIds: [] };
}

export async function crearOferta(
  tenantId: string,
  entrada: EntradaOferta,
  usuario: string,
): Promise<ResultadoEscrituraOferta> {
  const parsed = EntradaOfertaSchema.safeParse(entrada);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos de oferta inválidos." };
  }
  const d = parsed.data;
  const quien = usuario.trim() || "sistema";

  return db.transaction(async (tx) => {
    const dest = await validarDestinosTx(tx, tenantId, d.alcance, d.productoIds ?? [], d.categoriaIds ?? []);
    if (!dest.ok) return dest;

    const [creada] = await tx
      .insert(schema.ofertas)
      .values({
        tenantId,
        nombre: d.nombre,
        descripcion: d.descripcion || null,
        tipo: d.tipo,
        valor: d.tipo === "lleva_paga" ? null : (d.valor ?? null),
        lleva: d.tipo === "lleva_paga" ? (d.lleva ?? null) : null,
        paga: d.tipo === "lleva_paga" ? (d.paga ?? null) : null,
        alcance: d.alcance,
        desdeUnidades: d.desdeUnidades,
        inicia: d.inicia,
        termina: d.termina ?? null,
        activa: d.activa ?? true,
        creadoPor: quien,
      })
      .returning({ id: schema.ofertas.id });

    if (dest.productoIds.length > 0) {
      await tx.insert(schema.ofertaProductos).values(
        dest.productoIds.map((productoId) => ({ tenantId, ofertaId: creada.id, productoId })),
      );
    }
    if (dest.categoriaIds.length > 0) {
      await tx.insert(schema.ofertaCategorias).values(
        dest.categoriaIds.map((categoriaId) => ({ tenantId, ofertaId: creada.id, categoriaId })),
      );
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien,
      accion: "oferta_creada",
      entidad: "oferta",
      entidadId: String(creada.id),
      detalle: { nombre: d.nombre, tipo: d.tipo, alcance: d.alcance },
    });
    await emitirEvento(tx, tenantId, {
      tipo: "ofertas_actualizadas",
      datos: { accion: "creada", ofertaId: creada.id },
    });

    return { ok: true, id: creada.id };
  });
}

export async function actualizarOferta(
  tenantId: string,
  id: number,
  entrada: EntradaOferta,
  usuario: string,
): Promise<ResultadoEscrituraOferta> {
  const parsed = EntradaOfertaSchema.safeParse(entrada);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos de oferta inválidos." };
  }
  const d = parsed.data;
  const quien = usuario.trim() || "sistema";

  return db.transaction(async (tx) => {
    const [existe] = await tx
      .select({ id: schema.ofertas.id })
      .from(schema.ofertas)
      .where(and(eq(schema.ofertas.tenantId, tenantId), eq(schema.ofertas.id, id)));
    if (!existe) return { ok: false, error: "La oferta no existe." };

    const dest = await validarDestinosTx(tx, tenantId, d.alcance, d.productoIds ?? [], d.categoriaIds ?? []);
    if (!dest.ok) return dest;

    await tx
      .update(schema.ofertas)
      .set({
        nombre: d.nombre,
        descripcion: d.descripcion || null,
        tipo: d.tipo,
        valor: d.tipo === "lleva_paga" ? null : (d.valor ?? null),
        lleva: d.tipo === "lleva_paga" ? (d.lleva ?? null) : null,
        paga: d.tipo === "lleva_paga" ? (d.paga ?? null) : null,
        alcance: d.alcance,
        desdeUnidades: d.desdeUnidades,
        inicia: d.inicia,
        termina: d.termina ?? null,
        ...(d.activa !== undefined ? { activa: d.activa } : {}),
        actualizado: new Date(),
      })
      .where(and(eq(schema.ofertas.tenantId, tenantId), eq(schema.ofertas.id, id)));

    await tx
      .delete(schema.ofertaProductos)
      .where(and(eq(schema.ofertaProductos.tenantId, tenantId), eq(schema.ofertaProductos.ofertaId, id)));
    await tx
      .delete(schema.ofertaCategorias)
      .where(and(eq(schema.ofertaCategorias.tenantId, tenantId), eq(schema.ofertaCategorias.ofertaId, id)));

    if (dest.productoIds.length > 0) {
      await tx.insert(schema.ofertaProductos).values(
        dest.productoIds.map((productoId) => ({ tenantId, ofertaId: id, productoId })),
      );
    }
    if (dest.categoriaIds.length > 0) {
      await tx.insert(schema.ofertaCategorias).values(
        dest.categoriaIds.map((categoriaId) => ({ tenantId, ofertaId: id, categoriaId })),
      );
    }

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien,
      accion: "oferta_actualizada",
      entidad: "oferta",
      entidadId: String(id),
      detalle: { nombre: d.nombre, tipo: d.tipo, alcance: d.alcance },
    });
    await emitirEvento(tx, tenantId, {
      tipo: "ofertas_actualizadas",
      datos: { accion: "actualizada", ofertaId: id },
    });

    return { ok: true, id };
  });
}

async function cambiarActivaOferta(
  tenantId: string,
  id: number,
  activa: boolean,
  usuario: string,
): Promise<ResultadoEscrituraOferta> {
  const quien = usuario.trim() || "sistema";
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(schema.ofertas)
      .set({ activa, actualizado: new Date() })
      .where(and(eq(schema.ofertas.tenantId, tenantId), eq(schema.ofertas.id, id)))
      .returning({ id: schema.ofertas.id, nombre: schema.ofertas.nombre });
    if (!updated) return { ok: false, error: "La oferta no existe." };

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien,
      accion: activa ? "oferta_activada" : "oferta_pausada",
      entidad: "oferta",
      entidadId: String(id),
      detalle: { nombre: updated.nombre, activa },
    });
    await emitirEvento(tx, tenantId, {
      tipo: "ofertas_actualizadas",
      datos: { accion: activa ? "activada" : "pausada", ofertaId: id },
    });
    return { ok: true, id };
  });
}

export async function pausarOferta(tenantId: string, id: number, usuario: string): Promise<ResultadoEscrituraOferta> {
  return cambiarActivaOferta(tenantId, id, false, usuario);
}

export async function activarOferta(tenantId: string, id: number, usuario: string): Promise<ResultadoEscrituraOferta> {
  return cambiarActivaOferta(tenantId, id, true, usuario);
}

export async function eliminarOferta(tenantId: string, id: number, usuario: string): Promise<ResultadoEscrituraOferta> {
  const quien = usuario.trim() || "sistema";
  return db.transaction(async (tx) => {
    const [borrada] = await tx
      .delete(schema.ofertas)
      .where(and(eq(schema.ofertas.tenantId, tenantId), eq(schema.ofertas.id, id)))
      .returning({ id: schema.ofertas.id, nombre: schema.ofertas.nombre });
    if (!borrada) return { ok: false, error: "La oferta no existe." };

    await tx.insert(schema.auditoria).values({
      tenantId,
      quien,
      accion: "oferta_eliminada",
      entidad: "oferta",
      entidadId: String(id),
      detalle: { nombre: borrada.nombre },
    });
    await emitirEvento(tx, tenantId, {
      tipo: "ofertas_actualizadas",
      datos: { accion: "eliminada", ofertaId: id },
    });
    return { ok: true, id };
  });
}
