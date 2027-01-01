"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { leerNumero, tieneMasDeDosDecimales } from "@nova/comun/numeros";
import { listarCategorias } from "@/models/catalogo";
import { leerCatalogo } from "@/models/datos";
import {
  activarOferta,
  actualizarOferta,
  crearOferta,
  eliminarOferta,
  listarOfertas,
  pausarOferta,
  type EntradaOferta,
  type ResultadoEscrituraOferta,
} from "@/models/ofertas";
import { puede, puedeEscribir } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";
import { exigirServicioActivo } from "@/models/plataforma";

/**
 * Acciones y lecturas del panel de «Ofertas».
 * Todo usa el negocio de la sesión (cookie firmada) y exige permiso `ofertas`.
 */

export type ResultadoAccionOferta = { ok?: string; error?: string } | null;

async function sesionOfertas() {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, "ofertas")) redirect("/panel");
  if (!puedeEscribir(s.rol)) {
    redirect(`/panel/ofertas?aviso=${encodeURIComponent("Está en modo de solo lectura.")}`);
  }
  return s;
}

export async function crearOfertaConPermiso(
  rol: unknown,
  tenantId: string,
  entrada: EntradaOferta,
  usuario: string,
): Promise<ResultadoEscrituraOferta> {
  if (!puede(rol, "ofertas")) {
    return { ok: false, error: "No tiene permiso para gestionar ofertas." };
  }
  if (!puedeEscribir(rol)) {
    return { ok: false, error: "Está en modo de solo lectura." };
  }
  const act = await exigirServicioActivo(tenantId);
  if (!act.ok) return { ok: false, error: act.error };
  return crearOferta(tenantId, entrada, usuario);
}

export async function cargarPanelOfertas(tenantId: string) {
  const [ofertas, productos, categorias] = await Promise.all([
    listarOfertas(tenantId),
    leerCatalogo(tenantId),
    listarCategorias(tenantId),
  ]);
  return {
    ofertas: ofertas.map((o) => ({
      id: o.id,
      nombre: o.nombre,
      descripcion: o.descripcion,
      tipo: o.tipo,
      valor: o.valor,
      lleva: o.lleva,
      paga: o.paga,
      alcance: o.alcance,
      desdeUnidades: o.desdeUnidades,
      inicia: o.inicia.toISOString(),
      termina: o.termina ? o.termina.toISOString() : null,
      activa: o.activa,
      productoIds: o.productoIds,
      categoriaIds: o.categoriaIds,
      etiqueta: o.etiqueta,
      estado: o.estado,
    })),
    productos: productos.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria,
      precio_bs: p.precio_bs,
    })),
    categorias: categorias.map((c) => ({ id: c.id, nombre: c.nombre })),
  };
}

function parsearFormularioOferta(f: FormData): { ok: true; entrada: EntradaOferta } | { ok: false; error: string } {
  const tipo = String(f.get("tipo") ?? "porcentaje") as EntradaOferta["tipo"];
  const alcance = String(f.get("alcance") ?? "producto") as EntradaOferta["alcance"];
  const valorRaw = String(f.get("valor") ?? "").trim();
  const llevaRaw = String(f.get("lleva") ?? "").trim();
  const pagaRaw = String(f.get("paga") ?? "").trim();
  const desdeRaw = String(f.get("desde_unidades") ?? "1").trim();
  const iniciaRaw = String(f.get("inicia") ?? "").trim();
  const terminaRaw = String(f.get("termina") ?? "").trim();

  const productoIds = f
    .getAll("producto_ids")
    .map((v) => String(v).trim())
    .filter(Boolean);
  const categoriaIds = f
    .getAll("categoria_ids")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);

  let valor: number | null = null;
  if (tipo !== "lleva_paga") {
    if (!valorRaw) {
      return { ok: false, error: tipo === "porcentaje" ? "Escriba el porcentaje." : "Escriba el monto en bolivianos." };
    }
    if (tipo === "monto" || tipo === "precio_especial") {
      const leido = leerNumero(valorRaw);
      if (!leido) return { ok: false, error: "Escriba un monto válido (ejemplo: 25 o 1.250,50)." };
      if (tieneMasDeDosDecimales(leido.valor)) return { ok: false, error: "El monto admite como máximo 2 decimales." };
      if (leido.valor <= 0) return { ok: false, error: "Escriba un monto mayor que 0." };
      valor = Math.round(leido.valor * 100) / 100;
    } else {
      valor = Number(valorRaw);
    }
  }

  return {
    ok: true,
    entrada: {
      nombre: String(f.get("nombre") ?? ""),
      descripcion: String(f.get("descripcion") ?? "").trim() || null,
      tipo,
      valor,
      lleva: tipo === "lleva_paga" && llevaRaw ? Number(llevaRaw) : null,
      paga: tipo === "lleva_paga" && pagaRaw ? Number(pagaRaw) : null,
      alcance,
      productoIds,
      categoriaIds,
      desdeUnidades: desdeRaw ? Number(desdeRaw) : 1,
      inicia: iniciaRaw ? new Date(`${iniciaRaw}T00:00:00-04:00`) : new Date(),
      termina: terminaRaw ? new Date(`${terminaRaw}T23:59:59-04:00`) : null,
    },
  };
}

export async function guardarOfertaPanel(_: unknown, f: FormData): Promise<ResultadoAccionOferta> {
  const s = await sesionOfertas();
  const idRaw = String(f.get("id") ?? "").trim();
  const parsed = parsearFormularioOferta(f);
  if (!parsed.ok) return { error: parsed.error };
  const res = idRaw
    ? await actualizarOferta(s.tenantId, Number(idRaw), parsed.entrada, s.usuario)
    : await crearOferta(s.tenantId, parsed.entrada, s.usuario);
  if (!res.ok) return { error: res.error };
  revalidatePath("/panel/ofertas");
  return { ok: idRaw ? "Oferta actualizada." : "Oferta creada." };
}

export async function cambiarEstadoOfertaPanel(id: number, activar: boolean): Promise<ResultadoAccionOferta> {
  const s = await sesionOfertas();
  const res = activar
    ? await activarOferta(s.tenantId, id, s.usuario)
    : await pausarOferta(s.tenantId, id, s.usuario);
  if (!res.ok) return { error: res.error };
  revalidatePath("/panel/ofertas");
  return { ok: activar ? "Oferta activada." : "Oferta pausada." };
}

export async function eliminarOfertaPanel(id: number): Promise<ResultadoAccionOferta> {
  const s = await sesionOfertas();
  const res = await eliminarOferta(s.tenantId, id, s.usuario);
  if (!res.ok) return { error: res.error };
  revalidatePath("/panel/ofertas");
  return { ok: "Oferta eliminada." };
}
