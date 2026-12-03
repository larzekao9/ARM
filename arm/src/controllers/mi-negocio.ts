"use server";

import { and, count, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { redirect } from "next/navigation";
import { db, schema } from "@/models/db";
import {
  DIAS, armarUbicacion, horarioATexto, horarioVacio, idDeZona, limpiarTexto, validarHorario, validarMetodosPago, armarPagos, validarZonas, type Horario,
} from "@/models/configuracion";
import { ImagenInvalida, guardarArchivoPrivado, guardarImagenPrivada } from "@/models/almacen";
import { actualizarBorrador, agregarABorrador, descartarTodoElBorrador, guardarDocumento, publicarBorrador, type CambioBorrador } from "@/models/catalogo";
import { MAX_BYTES_ARCHIVO, detectarTipo, importarArchivo } from "@/services/ia/importador";
import { importarPdf, extraerTextoPdf, MIN_TEXTO } from "@/services/ia/importador-pdf";
import { crearFuente, eliminarFuente, publicarFuente } from "@/models/conocimiento";
import { PLANES, type Plan } from "@/models/cuentas";
import { interpretar, pendientesEnTexto, proponerConIA, type Cambio } from "@/services/ia/configurador";
import { puede } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";

/**
 * Acciones del dueño. TODAS toman el negocio de la SESIÓN (cookie firmada), nunca de un campo del formulario:
 * un dueño no puede tocar los datos de otro negocio aunque altere lo que envía el navegador.
 */
export type Resultado = { ok?: string; error?: string } | null;

async function negocioDeLaSesion() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  // Solo el dueño y el administrador configuran el negocio (el dueño atiende casos y citas desde /panel).
  if (!puede(s.rol, "config")) redirect("/panel");
  const [n] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, s.tenantId));
  if (!n) redirect("/panel/login");
  return { sesion: s, negocio: n };
}

type Config = Record<string, any>;

/** Guarda cambios en `config` (mezclando) y marca la sección como confirmada por el dueño. */
async function guardar(tenantId: string, seccion: string, cambios: { config?: (c: Config) => Config; columnas?: Partial<typeof schema.negocios.$inferInsert> }) {
  await db.transaction(async (tx) => {
    const [n] = await tx.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId)).for("update");
    const config = cambios.config ? cambios.config((n.config ?? {}) as Config) : (n.config as Config);
    await tx
      .update(schema.negocios)
      .set({ ...(cambios.columnas ?? {}), config, onboarding: { ...((n.onboarding ?? {}) as Config), [seccion]: true } })
      .where(eq(schema.negocios.tenantId, tenantId));
    await tx.insert(schema.auditoria).values({ tenantId, quien: "dueno", accion: `config_${seccion}`, entidad: "negocio", entidadId: tenantId });
  });
  revalidatePath("/mi-negocio");
}

// ---------- Ayudantes compartidos (los usan los formularios Y el chat Configurador) ----------

type DatosNegocio = { nombre?: string; rubro?: string; ciudad?: string; agente?: string; tono?: string; controlaStock?: boolean; agenda?: boolean };

export type DatosEstilo = {
  nombre?: string;
  tono?: string;
  preset?: string;
  formalidad?: "usted" | "tu";
  detalle?: "conciso" | "detallado";
  emojis?: "ninguno" | "moderado" | "frecuente";
  saludo?: string;
  instrucciones_extra?: string;
  respuestas_ejemplo?: Record<string, string>;
};

async function aplicarNegocio(tenantId: string, d: DatosNegocio): Promise<Resultado> {
  const [actual] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  const c = (actual?.config ?? {}) as Config;
  const nombre = limpiarTexto(d.nombre ?? actual?.nombre, 80);
  const rubro = limpiarTexto(d.rubro ?? c.negocio?.rubro, 60);
  if (nombre.length < 2 || rubro.length < 2) return { error: "Indique el nombre y a qué se dedica el negocio." };
  const cAgente = c.agente ?? {};
  const agente = limpiarTexto(d.agente ?? cAgente.nombre, 30) || "Nova";
  const tono = limpiarTexto(d.tono ?? cAgente.tono, 300) || "Cercano y respetuoso, trato de usted, mensajes cortos y completos.";
  await guardar(tenantId, "negocio", {
    columnas: { nombre },
    config: (cfg) => ({
      ...cfg,
      negocio: { ...(cfg.negocio ?? {}), nombre, rubro, ciudad: limpiarTexto(d.ciudad ?? cfg.negocio?.ciudad, 60), moneda: "Bs" },
      agente: { ...cAgente, nombre: agente, tono },
      inventario: { controla_stock: d.controlaStock ?? cfg.inventario?.controla_stock ?? true },
      ...(d.agenda === undefined ? {} : { agenda: { ...(cfg.agenda ?? {}), activa: d.agenda } }),
      destinatarios_validos: Array.from(new Set([nombre, ...((cfg.destinatarios_validos as string[]) ?? [])])).slice(0, 6),
    }),
  });
  return { ok: "Datos del negocio guardados." };
}

export async function aplicarEstilo(tenantId: string, d: DatosEstilo): Promise<Resultado> {
  const [actual] = await db.select().from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
  const c = (actual?.config ?? {}) as Config;
  const cAgente = c.agente ?? {};
  const cEstilo = cAgente.estilo ?? {};

  const nombre = limpiarTexto(d.nombre ?? cAgente.nombre, 30) || "Nova";
  const preset = limpiarTexto(d.preset ?? cEstilo.preset, 30) || "personalizado";
  const formalidad = (d.formalidad === "tu" ? "tu" : "usted") as "usted" | "tu";
  const detalle = (d.detalle === "conciso" ? "conciso" : "detallado") as "conciso" | "detallado";
  const emojis = (d.emojis === "ninguno" || d.emojis === "frecuente" ? d.emojis : "moderado") as "ninguno" | "moderado" | "frecuente";
  const saludo = limpiarTexto(d.saludo ?? cEstilo.saludo, 200);
  const instrucciones_extra = limpiarTexto(d.instrucciones_extra ?? cEstilo.instrucciones_extra, 400);
  const tono = limpiarTexto(d.tono ?? cAgente.tono, 400) || "Cercano y respetuoso, trato de usted, mensajes cortos y completos.";

  const respuestas_ejemplo = d.respuestas_ejemplo ?? cEstilo.respuestas_ejemplo ?? {};

  await guardar(tenantId, "estilo", {
    config: (cfg) => ({
      ...cfg,
      agente: {
        ...(cfg.agente ?? {}),
        nombre,
        tono,
        estilo: {
          preset,
          formalidad,
          detalle,
          emojis,
          saludo,
          instrucciones_extra,
          respuestas_ejemplo,
        },
      },
    }),
  });
  return { ok: "Estilo del agente guardado con éxito." };
}

async function aplicarHorario(tenantId: string, h: Horario): Promise<Resultado> {
  const error = validarHorario(h);
  if (error) return { error };
  const texto = horarioATexto(h);
  if (!texto) return { error: "Indique al menos un día con horario de atención." };
  await guardar(tenantId, "horario", {
    columnas: { horario: h, recojoHorario: texto },
    config: (c) => ({ ...c, horario_atencion: { ...(c.horario_atencion ?? {}), texto } }),
  });
  return { ok: `Horario guardado: ${texto}.` };
}

async function aplicarUbicacion(tenantId: string, e: { direccion?: unknown; link?: unknown; lat?: unknown; lng?: unknown }): Promise<Resultado> {
  const r = armarUbicacion(e);
  if (!r.ok) return { error: r.error };
  await guardar(tenantId, "ubicacion", { columnas: { ubicacion: r.ubicacion, recojoDireccion: r.ubicacion.direccion } });
  return { ok: r.ubicacion.lat !== null ? "Ubicación guardada (con coordenadas)." : "Ubicación guardada." };
}

const MAX_BYTES_QR = 3 * 1024 * 1024;
/** El QR que sube el dueño debe seguir sirviendo al menos este tiempo; se guarda hasta cuándo vale. */
const DIAS_VIGENCIA_QR = 365;

async function aplicarPagos(tenantId: string, e: { qr?: boolean; titular?: unknown; cuenta?: unknown; efectivo?: boolean; imagenQr?: Buffer | null; confirmaVigencia?: boolean }): Promise<Resultado> {
  const v = armarPagos(e);
  if (!v.ok) return { error: v.error };
  let cuentaQr: Record<string, unknown> | null = v.cuentaQr;
  if (cuentaQr) {
    const [n] = await db.select({ config: schema.negocios.config }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
    const previa = ((n?.config ?? {}) as { cuenta_qr?: { imagenRef?: string; imagenMime?: string; vigenteHasta?: string } | null }).cuenta_qr;
    if (e.imagenQr && e.imagenQr.length > 0) {
      if (!e.confirmaVigencia) return { error: "Confirme que el QR que sube no vence durante al menos 1 año." };
      if (e.imagenQr.length > MAX_BYTES_QR) return { error: "La imagen del QR supera 3 MB." };
      try {
        const g = guardarImagenPrivada(tenantId, e.imagenQr);
        const hasta = new Date(Date.now() + DIAS_VIGENCIA_QR * 86_400_000).toISOString().slice(0, 10);
        cuentaQr = { ...cuentaQr, imagenRef: g.ref, imagenMime: g.mime, vigenteHasta: hasta };
      } catch (err) {
        return { error: err instanceof ImagenInvalida ? err.message : "No se pudo guardar la imagen del QR." };
      }
    } else if (previa?.imagenRef) {
      cuentaQr = { ...cuentaQr, imagenRef: previa.imagenRef, imagenMime: previa.imagenMime, vigenteHasta: previa.vigenteHasta };
    } else {
      return { error: "Suba la imagen de su QR de cobro (PNG, JPG o WEBP): Nova se la envía al cliente para que pague." };
    }
  }
  await guardar(tenantId, "pagos", { config: (c) => ({ ...c, metodos_pago: v.metodos, destinatarios_validos: v.destinatarios, cuenta_qr: cuentaQr }) });
  return { ok: "Formas de pago guardadas." };
}

async function aplicarEnvios(tenantId: string, haceDelivery: boolean, zonas: Array<{ nombre?: unknown; costo?: unknown }>): Promise<Resultado> {
  const v = validarZonas(zonas);
  if (!v.ok) return { error: v.error };
  if (haceDelivery && v.zonas.length === 0) return { error: "Si hace delivery, agregue al menos una zona con su costo." };
  await db.transaction(async (tx) => {
    await tx.delete(schema.zonasEnvio).where(eq(schema.zonasEnvio.tenantId, tenantId));
    if (haceDelivery && v.zonas.length > 0) {
      await tx.insert(schema.zonasEnvio).values(v.zonas.map((z, i) => ({ tenantId, id: `${idDeZona(z.nombre)}-${i}`, nombre: z.nombre, costoBs: z.costoBs, descripcion: "" })));
    }
  });
  await guardar(tenantId, "envios", { config: (c) => ({ ...c, entrega: { delivery: haceDelivery } }) });
  return { ok: haceDelivery ? `Delivery guardado (${v.zonas.length} zonas).` : "Guardado: solo recojo en tienda." };
}

// ---------- Acciones de los formularios ----------

export async function guardarNegocio(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  return aplicarNegocio(negocio.tenantId, {
    nombre: String(f.get("nombre") ?? ""), rubro: String(f.get("rubro") ?? ""), ciudad: String(f.get("ciudad") ?? ""),
    agente: String(f.get("agente") ?? ""), tono: String(f.get("tono") ?? ""), controlaStock: f.get("controla_stock") === "on", agenda: f.get("agenda") === "on",
  });
}

export async function guardarEstilo(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const respuestas_ejemplo: Record<string, string> = {};
  const p1 = String(f.get("p1_saludo") ?? "").trim();
  const p2 = String(f.get("p2_recomendacion") ?? "").trim();
  const p3 = String(f.get("p3_rebaja") ?? "").trim();
  const p4 = String(f.get("p4_agotado") ?? "").trim();
  const p5 = String(f.get("p5_garantia") ?? "").trim();
  const p6 = String(f.get("p6_cierre") ?? "").trim();
  if (p1) respuestas_ejemplo["Hola, ¿hasta qué hora atienden hoy?"] = p1;
  if (p2) respuestas_ejemplo["Busco un microondas bueno y no muy caro, ¿cuál me recomiendas?"] = p2;
  if (p3) respuestas_ejemplo["¿Me haces una rebajita si te pago en efectivo ya mismo?"] = p3;
  if (p4) respuestas_ejemplo["¿Tienes la licuadora Oster roja?"] = p4;
  if (p5) respuestas_ejemplo["¿Y si me falla el equipo qué respaldo tengo? ¿Tienen garantía de verdad?"] = p5;
  if (p6) respuestas_ejemplo["Listo amigo, me convence el microondas. ¿Cómo hacemos?"] = p6;

  return aplicarEstilo(negocio.tenantId, {
    nombre: String(f.get("nombre") ?? ""),
    tono: String(f.get("tono") ?? ""),
    preset: String(f.get("preset") ?? ""),
    formalidad: (String(f.get("formalidad") ?? "") || "usted") as "usted" | "tu",
    detalle: (String(f.get("detalle") ?? "") || "detallado") as "conciso" | "detallado",
    emojis: (String(f.get("emojis") ?? "") || "moderado") as "ninguno" | "moderado" | "frecuente",
    saludo: String(f.get("saludo") ?? ""),
    instrucciones_extra: String(f.get("instrucciones_extra") ?? ""),
    respuestas_ejemplo,
  });
}

export async function guardarHorario(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const h: Horario = horarioVacio();
  for (const d of DIAS) {
    if (f.get(`${d}_cerrado`) === "on") continue;
    for (const n of ["1", "2"]) {
      const desde = String(f.get(`${d}_d${n}`) ?? "");
      const hasta = String(f.get(`${d}_h${n}`) ?? "");
      if (desde || hasta) h[d].push({ desde, hasta });
    }
  }
  return aplicarHorario(negocio.tenantId, h);
}

export async function guardarUbicacion(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  return aplicarUbicacion(negocio.tenantId, { direccion: f.get("direccion"), link: f.get("link"), lat: f.get("lat"), lng: f.get("lng") });
}

export async function guardarPagos(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const archivo = f.get("qr_imagen");
  const imagenQr = archivo instanceof File && archivo.size > 0 ? Buffer.from(await archivo.arrayBuffer()) : null;
  return aplicarPagos(negocio.tenantId, { qr: f.get("qr") === "on", titular: f.get("qr_titular"), cuenta: f.get("qr_cuenta"), efectivo: f.get("efectivo") === "on", imagenQr, confirmaVigencia: f.get("qr_vigente") === "on" });
}

export async function guardarEnvios(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const filas = [0, 1, 2, 3, 4, 5].map((i) => ({ nombre: f.get(`zona${i}_nombre`), costo: f.get(`zona${i}_costo`) }));
  return aplicarEnvios(negocio.tenantId, f.get("delivery") === "on", filas);
}

// ---------- Chat Configurador ----------

/** Freno por negocio: 20 mensajes por minuto al asistente (cada uno usa el modelo). */
const usoChat = new Map<string, number[]>();

export type RespuestaConfigurador = { cambios: Cambio[]; problemas: string[]; pendientes: string[]; error?: string };

/** La IA PROPONE; no se guarda nada aquí. El dueño decide con "Aplicar". */
export async function interpretarMensaje(texto: string): Promise<RespuestaConfigurador> {
  const { negocio } = await negocioDeLaSesion();
  const ahora = Date.now();
  const usos = (usoChat.get(negocio.tenantId) ?? []).filter((t) => ahora - t < 60_000);
  if (usos.length >= 20) return { cambios: [], problemas: [], pendientes: [], error: "Demasiados mensajes seguidos. Espere un minuto." };
  usoChat.set(negocio.tenantId, [...usos, ahora]);

  const limpio = limpiarTexto(texto, 1500);
  const [{ n }] = await db.select({ n: count() }).from(schema.productos).where(eq(schema.productos.tenantId, negocio.tenantId));
  const pendientes = pendientesEnTexto((negocio.onboarding ?? {}) as Record<string, boolean>, n > 0);
  if (limpio.length < 3) return { cambios: [], problemas: [], pendientes };
  try {
    const propuesta = await proponerConIA(limpio);
    const i = propuesta ? interpretar(propuesta, limpio) : { cambios: [], problemas: [] };
    return { ...i, pendientes };
  } catch {
    return { cambios: [], problemas: [], pendientes, error: "No pude procesar el mensaje ahora. Pruebe de nuevo o use las tarjetas." };
  }
}

/** Se vuelve a validar TODO aquí: lo que llega del navegador no es confiable aunque venga de nuestra propia pantalla. */
const CambioEntrada = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("negocio"), datos: z.object({ nombre: z.string().optional(), rubro: z.string().optional(), ciudad: z.string().optional(), agente: z.string().optional(), tono: z.string().optional() }) }),
  z.object({ tipo: z.literal("horario"), datos: z.record(z.string(), z.array(z.object({ desde: z.string(), hasta: z.string() }))) }),
  z.object({ tipo: z.literal("ubicacion"), datos: z.object({ direccion: z.string(), link: z.string() }) }),
  z.object({ tipo: z.literal("pagos"), datos: z.object({ metodos: z.array(z.object({ tipo: z.string(), nombre: z.string(), detalle: z.string() })), destinatarios: z.array(z.string()) }) }),
  z.object({ tipo: z.literal("envios"), datos: z.object({ delivery: z.boolean(), zonas: z.array(z.object({ nombre: z.string(), costoBs: z.number() })) }) }),
]);

export async function aplicarCambio(entrada: unknown): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const p = CambioEntrada.safeParse(entrada);
  if (!p.success) return { error: "No pude aplicar ese cambio." };
  const c = p.data;
  switch (c.tipo) {
    case "negocio": return aplicarNegocio(negocio.tenantId, c.datos);
    case "horario": {
      const h = horarioVacio();
      for (const d of DIAS) h[d] = (c.datos[d] ?? []).slice(0, 2);
      return aplicarHorario(negocio.tenantId, h);
    }
    case "ubicacion": return aplicarUbicacion(negocio.tenantId, c.datos);
    case "pagos": {
      // El asistente propone con texto libre; solo valen QR (con titular y cuenta) y efectivo, igual que el formulario.
      const qr = c.datos.metodos.find((m) => m.tipo === "qr");
      return aplicarPagos(negocio.tenantId, {
        qr: !!qr,
        titular: c.datos.destinatarios[0] ?? negocio.nombre,
        cuenta: qr?.detalle.match(/\d[\d .-]{3,}/)?.[0]?.trim(),
        efectivo: c.datos.metodos.some((m) => m.tipo === "efectivo"),
      });
    }
    case "envios": return aplicarEnvios(negocio.tenantId, c.datos.delivery, c.datos.zonas.map((z) => ({ nombre: z.nombre, costo: z.costoBs })));
  }
}

/** Publicar: Nova ya puede atender a los clientes de este negocio. Exige lo mínimo. */
export async function publicar(): Promise<void> {
  const { negocio } = await negocioDeLaSesion();
  const ob = (negocio.onboarding ?? {}) as Record<string, boolean>;
  const [{ n }] = await db.select({ n: count() }).from(schema.productos).where(eq(schema.productos.tenantId, negocio.tenantId));
  if (!ob.negocio || !ob.horario || n === 0) return;
  await db.update(schema.negocios).set({ estado: "publicado" }).where(eq(schema.negocios.tenantId, negocio.tenantId));
  revalidatePath("/mi-negocio");
}

export async function despublicar(): Promise<void> {
  const { negocio } = await negocioDeLaSesion();
  await db.update(schema.negocios).set({ estado: "borrador" }).where(and(eq(schema.negocios.tenantId, negocio.tenantId)));
  revalidatePath("/mi-negocio");
}

// ---------- Catálogo ----------

export async function subirCatalogo(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const archivo = f.get("archivo");
  if (!(archivo instanceof File) || archivo.size === 0) return { error: "Elija un archivo para subir." };
  if (archivo.size > MAX_BYTES_ARCHIVO) return { error: "El archivo supera 8 MB. Divídalo en partes más pequeñas." };

  const bytes = Buffer.from(await archivo.arrayBuffer());
  const tipo = detectarTipo(bytes, archivo.name);
  if (!tipo) return { error: "Formato no permitido. Suba un Excel (.xlsx), un CSV o un PDF." };
  const ref = guardarArchivoPrivado(negocio.tenantId, "catalogos", bytes, tipo);

  let r;
  let via = "";
  try {
    if (tipo === "pdf") {
      const p = await importarPdf(bytes);
      r = p;
      via = p.via === "ia" ? "Lo leí con IA: revise nombres y precios con cuidado. " : "";
      if (p.sinTexto) {
        await guardarDocumento(negocio.tenantId, { nombre: archivo.name, tipo, ref, estado: "sin_texto", resumen: "PDF escaneado" });
        return { error: p.errores[0] };
      }
    } else {
      r = await importarArchivo(bytes, tipo);
    }
  } catch {
    await guardarDocumento(negocio.tenantId, { nombre: archivo.name, tipo, ref, estado: "error", resumen: "No se pudo abrir el archivo" });
    return { error: "No pude abrir el archivo. Compruebe que no esté dañado ni protegido con clave." };
  }
  if (r.items.length === 0) {
    await guardarDocumento(negocio.tenantId, { nombre: archivo.name, tipo, ref, estado: "error", resumen: r.errores.join(" ") });
    return { error: r.errores[0] ?? "No encontré productos en el archivo." };
  }
  const docId = await guardarDocumento(negocio.tenantId, { nombre: archivo.name, tipo, ref, estado: "procesado", resumen: `${r.items.length} productos` });
  await agregarABorrador(negocio.tenantId, docId, r.items);
  revalidatePath("/mi-negocio");

  const sinPrecio = r.items.filter((i) => i.precioBs === null).length;
  const extra = [
    sinPrecio ? `${sinPrecio} sin precio (complételos abajo)` : "",
    r.sinReconocer.length ? `columnas que no usé: ${r.sinReconocer.slice(0, 5).join(", ")}` : "",
    ...r.errores,
  ].filter(Boolean);
  return { ok: `${via}Encontré ${r.items.length} productos. Revíselos abajo y pulse Publicar.${extra.length ? ` (${extra.join("; ")})` : ""}` };
}

export async function guardarBorradorAccion(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const ids = String(f.get("ids") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 300);
  const cambios: CambioBorrador[] = ids.map((id) => ({
    id,
    nombre: String(f.get(`n_${id}`) ?? ""),
    categoria: String(f.get(`c_${id}`) ?? ""),
    precio: String(f.get(`p_${id}`) ?? ""),
    stock: String(f.get(`s_${id}`) ?? ""),
    descartar: f.get(`d_${id}`) === "on",
  }));
  const n = await actualizarBorrador(negocio.tenantId, cambios);
  revalidatePath("/mi-negocio");
  return { ok: `Cambios guardados (${n} filas).` };
}

export async function publicarCatalogo(_: unknown, __: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const plan = (negocio.plan in PLANES ? negocio.plan : "prueba") as Plan;
  const r = await publicarBorrador(negocio.tenantId, PLANES[plan].maxProductos);
  revalidatePath("/mi-negocio");
  if (!r.ok) return { error: r.error };
  return { ok: `Publicado: ${r.nuevos} nuevos, ${r.actualizados} actualizados${r.omitidos ? `, ${r.omitidos} sin precio quedaron pendientes` : ""}.` };
}

export async function descartarBorrador(_: unknown, __: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  await descartarTodoElBorrador(negocio.tenantId);
  revalidatePath("/mi-negocio");
  return { ok: "Borrador descartado." };
}


// ---------- Políticas y preguntas frecuentes (conocimiento del negocio) ----------

/** El dueño pega un texto o sube un PDF. Queda en BORRADOR: Nova no lo usa hasta que el dueño lo publica. */
export async function agregarConocimiento(_: unknown, f: FormData): Promise<Resultado> {
  const { negocio } = await negocioDeLaSesion();
  const titulo = String(f.get("titulo") ?? "");
  let texto = String(f.get("texto") ?? "");
  let tipo: "texto" | "pdf" = "texto";

  const archivo = f.get("archivo");
  if (archivo instanceof File && archivo.size > 0) {
    if (archivo.size > MAX_BYTES_ARCHIVO) return { error: "El archivo supera 8 MB. Divídalo en partes más pequeñas." };
    const bytes = Buffer.from(await archivo.arrayBuffer());
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return { error: "Solo se admite PDF. También puede pegar el texto." };
    try {
      const { texto: delPdf } = await extraerTextoPdf(bytes);
      if (delPdf.trim().length < MIN_TEXTO) return { error: "Ese PDF parece una foto o un escaneo, y todavía no puedo leerlo. Pegue el texto aquí abajo." };
      texto = delPdf;
      tipo = "pdf";
      guardarArchivoPrivado(negocio.tenantId, "conocimiento", bytes, "pdf");
    } catch {
      return { error: "No pude abrir el PDF. Compruebe que no esté dañado ni protegido con clave, o pegue el texto." };
    }
  }

  const r = await crearFuente(negocio.tenantId, { titulo, texto, tipo });
  if (!r.ok) return { error: r.error };
  revalidatePath("/mi-negocio");
  return { ok: `Guardado en ${r.fragmentos} partes. Revíselo abajo y pulse Publicar para que Nova lo use.` };
}

const idDe = (f: FormData) => Number(f.get("id"));

export async function publicarConocimiento(f: FormData): Promise<void> {
  const { negocio } = await negocioDeLaSesion();
  if (Number.isInteger(idDe(f))) await publicarFuente(negocio.tenantId, idDe(f));
  revalidatePath("/mi-negocio");
}

export async function eliminarConocimiento(f: FormData): Promise<void> {
  const { negocio } = await negocioDeLaSesion();
  if (Number.isInteger(idDe(f))) await eliminarFuente(negocio.tenantId, idDe(f));
  revalidatePath("/mi-negocio");
}
