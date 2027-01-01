"use server";

import { localDelNegocio, montosDe } from "@/models/datos";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { preguntarAlAsistente } from "@/services/ia/consultas";
import {
  ETIQUETA_ENTREGA,
  aprobarDevolucion,
  avanzarEntrega,
  cancelarPedido,
  cerrarTareaDevolucion,
  cotizarEnvioDePedido,
  crearEnvio,
  crearPedidoManual,
  deliveryYaPedido,
  marcarDeliveryPedido,
  marcarEnvioEntregado,
  pasarARecojo,
  rechazarDevolucion,
  recibirDevolucion,
  registrarIncidenciaEnvio,
  registrarReembolso,
  ultimosCostosEnvio,
} from "@/models/pedidos";
import { db, schema } from "@/models/db";
import {
  categoriaParecida,
  deshacerEdicionProducto,
  editarProducto,
  fijarActivo,
  fijarFotoPrincipal,
  fijarVisibleClientes,
  normNombreProducto,
  normalizarCodigoManual,
  quitarFotoProducto,
  subirFotoProducto,
} from "@/models/catalogo";
import { crearProducto } from "@/casos-de-uso/alta-producto";
import { ajustarStock, deshacerMovimientoStock, fijarStockMinimo } from "@/models/inventario";
import { aprobarComprobante, leerComprobanteDe, rechazarComprobante } from "@/models/pagos";
import { anularVenta, deshacerVentaReciente, registrarVentaMostrador, type MetodoPagoVenta } from "@/models/ventas";
import { cambiarClave, verificarCuenta } from "@/models/cuentas";
import { avisaAlCliente, reintentarEvento } from "@/models/eventos-salida";
import { ejecutarIdempotente, hashParametros, marcarAtencionAtendida, marcarAtencionTomada } from "@/models/api-arm";
import { leerCatalogo } from "@/models/datos";
import { esRol, puede, puedeEscribir, type Accion } from "@/controllers/permisos";
import { cerrarAccesoSoporte } from "@/models/plataforma";
import { COOKIE, TENANT_DEL_PANEL, crearToken, credencialesValidas, huellaDeClave, opcionesCookie, sesionActual, type Sesion } from "@/controllers/sesion";
import type { Deshacer, ResultadoPanel } from "@/controllers/resultado";
import { alertaDescuento, alertaEnvio, alertaPrecio, alertaPrecioNuevo, validarMotivo } from "@/controllers/revision-montos";
import { leerNumero, leerPrecioBs, tieneMasDeDosDecimales } from "@nova/comun/numeros";

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function claveIdempotenciaDe(datos: FormData): string | null {
  const raw = String(datos.get("idempotencia") ?? "").trim();
  return RE_UUID.test(raw) ? raw.toLowerCase() : null;
}

function leerMontoPanel(
  crudo: string,
  opciones: { permiteCero?: boolean; mensajeVacio?: string } = {},
): { ok: true; valor: number } | { ok: false; mensaje: string } {
  const limpio = crudo.trim();
  if (!limpio) {
    return { ok: false, mensaje: opciones.mensajeVacio ?? "Escriba un monto válido." };
  }
  const leido = leerNumero(limpio);
  if (!leido) return { ok: false, mensaje: "Escriba un monto válido (ejemplo: 25 o 1.250,50)." };
  if (tieneMasDeDosDecimales(leido.valor)) return { ok: false, mensaje: "El monto admite como máximo 2 decimales." };
  if (!opciones.permiteCero && leido.valor <= 0) return { ok: false, mensaje: "Escriba un monto mayor que 0." };
  return { ok: true, valor: Math.round(leido.valor * 100) / 100 };
}

/**
 * Freno simple a la fuerza bruta: 5 intentos fallidos por minuto y por usuario (en memoria; en producción, además por IP en el borde).
 * Por usuario para que quien falle con una cuenta no deje fuera a los demás.
 */
const fallos = new Map<string, number[]>();
const fallosCambioClave = new Map<string, number[]>();


export async function entrar(_: unknown, datos: FormData) {
  const ahora = Date.now();
  const usuario = String(datos.get("usuario") ?? "").trim();
  const quien = usuario.toLowerCase().slice(0, 100);
  const recientes = (fallos.get(quien) ?? []).filter((t) => ahora - t <= 60_000);
  if (recientes.length >= 5) return { error: "Demasiados intentos. Espere un minuto." };

  const clave = String(datos.get("clave") ?? "");

  let sesion: Sesion | null = null;
  let huella: string | undefined;
  if (credencialesValidas(usuario, clave)) {
    sesion = { usuario, tenantId: TENANT_DEL_PANEL, rol: "admin" };
    huella = huellaDeClave(process.env.PANEL_CLAVE ?? clave);
  } else if (usuario.includes("@")) {
    const c = await verificarCuenta(usuario, clave);
    if (c && esRol(c.rol)) {
      sesion = { usuario: c.email, tenantId: c.tenantId, rol: c.rol };
      huella = huellaDeClave(c.claveHash);
    }
  }
  if (!sesion || !huella) {
    if (fallos.size > 1000) fallos.clear();
    fallos.set(quien, [...recientes, ahora]);
    return { error: "Usuario o clave incorrectos." };
  }
  (await cookies()).set(COOKIE, crearToken(sesion, huella), opcionesCookie);

  redirect("/panel");
}

export async function cambiarClavePanel(_: unknown, datos: FormData): Promise<{ ok?: string; error?: string }> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puedeEscribir(s.rol)) {
    return { error: "Está en modo de solo lectura." };
  }
  if (s.rol === "admin") {
    return { error: "Esta clave se cambia en la configuración del servidor." };
  }

  const ahora = Date.now();
  const quien = s.usuario.toLowerCase();
  const recientes = (fallosCambioClave.get(quien) ?? []).filter((t) => ahora - t <= 60_000);
  if (recientes.length >= 5) return { error: "Demasiados intentos. Espere un minuto." };

  const actual = String(datos.get("actual") ?? "");
  const nueva = String(datos.get("nueva") ?? "");
  const r = await cambiarClave(s.tenantId, s.usuario, actual, nueva);
  if (!r.ok) {
    if (r.motivo === "actual_incorrecta") {
      if (fallosCambioClave.size > 1000) fallosCambioClave.clear();
      fallosCambioClave.set(quien, [...recientes, ahora]);
    }
    return { error: r.error };
  }

  (await cookies()).set(COOKIE, crearToken(s, huellaDeClave(r.claveHash)), opcionesCookie);
  return { ok: "Clave cambiada. Se cerraron las demás sesiones." };
}

export async function salir() {
  const s = await sesionActual();
  if (s?.rol === "soporte" && s.accesoSoporteId) {
    await cerrarAccesoSoporte(s.accesoSoporteId);
  }
  (await cookies()).delete(COOKIE);
  redirect("/panel/login");
}

export async function salirSoporte() {
  const s = await sesionActual();
  const tenant = s?.tenantId;
  if (s?.rol === "soporte" && s.accesoSoporteId) {
    await cerrarAccesoSoporte(s.accesoSoporteId);
  }
  (await cookies()).delete(COOKIE);
  redirect(tenant ? `/admin/negocios/${tenant}` : "/admin");
}

/** Toda acción que mueve dinero, stock o estados exige sesión con permiso de escritura. */
async function personaConSesion(accion: Accion = "ver_panel"): Promise<Sesion> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, accion)) redirect("/panel");
  if (!puedeEscribir(s.rol)) {
    redirect(`/panel?aviso=${encodeURIComponent("Está en modo de solo lectura.")}`);
  }
  return s;
}

function rutaInternaSegura(ruta: string | undefined | null, porDefecto: string): string {
  const r = (ruta ?? "").trim();
  if (!r.startsWith("/panel")) return porDefecto;
  return r.split("#")[0].split("&aviso=")[0].split("?aviso=")[0].split("&ok=")[0].split("?ok=")[0];
}

async function resourceDePedido(tenantId: string, codigo: string): Promise<string | null> {
  const [p] = await db
    .select({ resourceId: schema.pedidos.resourceId })
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, tenantId), eq(schema.pedidos.codigo, codigo)));
  return p?.resourceId ?? null;
}

// ---------- Pagos y casos ----------

export async function aprobar(id: number, datos?: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("pagos");
  const comp = await leerComprobanteDe(s.tenantId, id);
  const r = await aprobarComprobante(s.tenantId, id, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (comp?.pedidoCodigo) revalidatePath(`/panel/pedidos/${comp.pedidoCodigo}`);

  if (!r.ok) {
    if (r.motivo === "ya_revisado") return { ok: false, mensaje: "Otra persona ya revisó este pago." };
    if (r.motivo === "operacion_duplicada") return { ok: false, mensaje: "Ese número de operación ya fue usado en otro pago aprobado." };
    if (r.motivo === "pedido_ya_pagado") {
      return { ok: false, mensaje: "Este pedido ya estaba pagado. Indique si es repetido o un pago duplicado." };
    }
    return { ok: false, mensaje: "No se pudo aprobar el comprobante." };
  }
  const avisa = await avisaAlCliente(s.tenantId, comp?.resourceId);
  return {
    ok: true,
    mensaje: `Pago de ${r.pedidoCodigo} aprobado.${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function rechazar(id: number, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("pagos");
  const v = validarMotivo(String(datos.get("motivo") ?? ""));
  if (!v.ok) return { ok: false, mensaje: v.mensaje, campo: "motivo" };
  const pagoRepetido = String(datos.get("pago_repetido") ?? "") === "si";

  const comp = await leerComprobanteDe(s.tenantId, id);
  const r = await rechazarComprobante(s.tenantId, id, s.usuario, v.valor, { pagoRepetido });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (comp?.pedidoCodigo) revalidatePath(`/panel/pedidos/${comp.pedidoCodigo}`);

  if (!r.ok) {
    if (r.motivo === "ya_revisado") return { ok: false, mensaje: "Otra persona ya revisó este pago." };
    return { ok: false, mensaje: "No se pudo rechazar el comprobante." };
  }
  const avisa = r.avisado && (await avisaAlCliente(s.tenantId, comp?.resourceId));
  return {
    ok: true,
    mensaje: pagoRepetido
      ? `Pago duplicado de ${r.pedidoCodigo} registrado. Quedó pendiente devolver el dinero.`
      : `Pago de ${r.pedidoCodigo} rechazado.${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function cerrarTareaDevolucionPanel(tareaId: number): Promise<ResultadoPanel> {
  const s = await personaConSesion("casos");
  const r = await cerrarTareaDevolucion(s.tenantId, tareaId, s.usuario);
  revalidatePath("/panel");
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  return { ok: true, mensaje: "Tarea marcada como resuelta." };
}

export async function tomarClientePanel(tareaId: number): Promise<ResultadoPanel> {
  const s = await personaConSesion("casos");
  const r = await marcarAtencionTomada(s.tenantId, tareaId, s.usuario);
  revalidatePath("/panel");
  if (!r.ok) return { ok: false, mensaje: "Esta atención ya fue tomada o cerrada." };
  return { ok: true, mensaje: "Atención tomada. El agente pausó sus respuestas." };
}

export async function atenderClientePanel(tareaId: number): Promise<ResultadoPanel> {
  const s = await personaConSesion("casos");
  const r = await marcarAtencionAtendida(s.tenantId, tareaId, s.usuario);
  revalidatePath("/panel");
  if (!r.ok) return { ok: false, mensaje: "Esta atención ya estaba cerrada." };
  return { ok: true, mensaje: "Atención marcada como resuelta." };
}

// ---------- Inventario (solo dueño/admin) ----------

export async function moverStock(productoId: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("inventario");
  const tipo = String(datos.get("tipo") ?? "");
  if (tipo !== "entrada" && tipo !== "salida" && tipo !== "ajuste") {
    return { ok: false, mensaje: "Elija un tipo de movimiento válido." };
  }
  const cantidad = Number(String(datos.get("cantidad") ?? "").trim());
  const r = await ajustarStock(s.tenantId, productoId, tipo, cantidad, s.usuario, String(datos.get("motivo") ?? ""));
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
  if (!r.ok) {
    return {
      ok: false,
      mensaje: r.mensaje,
      campo: r.motivo === "falta_motivo" ? "motivo" : "cantidad",
    };
  }
  return {
    ok: true,
    mensaje: `${r.nombre}: de ${r.stockAntes} a ${r.stockDespues} unidades.`,
    deshacer: { tipo: "stock", auditoriaId: r.auditoriaId },
  };
}

export async function guardarStockMinimoPanel(productoId: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("inventario");
  const min = Number(String(datos.get("stock_minimo") ?? "0").trim());
  if (!Number.isInteger(min) || min < 0) {
    return { ok: false, mensaje: "El stock mínimo debe ser un número entero desde 0.", campo: "stock_minimo" };
  }
  const ok = await fijarStockMinimo(s.tenantId, productoId, min, s.usuario);
  revalidatePath("/panel/inventario");
  if (!ok) return { ok: false, mensaje: "No se pudo actualizar el stock mínimo." };
  return { ok: true, mensaje: min === 0 ? "Aviso de stock bajo vuelto al valor general (3)." : `Se avisará cuando queden ${min} o menos.` };
}

export async function descontinuar(productoId: string): Promise<ResultadoPanel> {
  const s = await personaConSesion("inventario");
  const ok = await fijarActivo(s.tenantId, productoId, false, s.usuario);
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
  if (!ok) return { ok: false, mensaje: "No se encontró ese producto." };
  return {
    ok: true,
    mensaje: "Producto dejado de vender. Los pedidos anteriores se conservan.",
    deshacer: { tipo: "activo", productoId, valor: true },
  };
}

export async function reactivar(productoId: string): Promise<ResultadoPanel> {
  const s = await personaConSesion("inventario");
  const ok = await fijarActivo(s.tenantId, productoId, true, s.usuario);
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
  if (!ok) return { ok: false, mensaje: "No se encontró ese producto." };
  return {
    ok: true,
    mensaje: "Producto reactivado.",
    deshacer: { tipo: "activo", productoId, valor: false },
  };
}

export async function mostrarAClientes(productoId: string, visible: boolean): Promise<ResultadoPanel> {
  const s = await personaConSesion("inventario");
  const ok = await fijarVisibleClientes(s.tenantId, productoId, visible, s.usuario);
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
  if (!ok) return { ok: false, mensaje: "No se encontró ese producto." };
  return {
    ok: true,
    mensaje: visible ? "Producto visible para clientes." : "Producto ocultado a clientes.",
    deshacer: { tipo: "visible", productoId, valor: !visible },
  };
}

// ---------- Entregas, envíos y cotizaciones de delivery ----------

export async function avanzarEntregaPanel(codigo: string, esperado: string, datos?: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("entregas");
  const r = await avanzarEntrega(s.tenantId, codigo, s.usuario, esperado);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", "/panel");
  if (volver !== "/panel") revalidatePath(volver);

  if (!r.ok) return { ok: false, mensaje: `${codigo}: ${r.mensaje}` };
  const avisa =
    (r.estado === "en_camino" || r.estado === "listo_para_recoger" || r.estado === "entregado") &&
    (await avisaAlCliente(s.tenantId, await resourceDePedido(s.tenantId, codigo)));
  return {
    ok: true,
    mensaje: `${codigo}: ${ETIQUETA_ENTREGA[r.estado]}.${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function cotizarDeliveryPanel(codigo: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("entregas");
  const transportista = String(datos.get("transportista") ?? "").trim();
  const costoClienteLeido = leerMontoPanel(String(datos.get("costo_cliente") ?? ""), {
    permiteCero: true,
    mensajeVacio: "Escriba el monto del envío.",
  });
  const costoRealStr = String(datos.get("costo_real") ?? "").trim();
  const costoRealLeido = costoRealStr
    ? leerMontoPanel(costoRealStr, { permiteCero: true })
    : { ok: true as const, valor: null as number | null };
  const tiempoEstimado = String(datos.get("tiempo_estimado") ?? "").trim() || null;
  const notaTienda = String(datos.get("nota_tienda") ?? "").trim() || null;
  const confirmado = String(datos.get("confirmado") ?? "") === "si";

  if (!transportista) return { ok: false, mensaje: "Escriba el nombre de la empresa o repartidor.", campo: "transportista" };
  if (!costoClienteLeido.ok) {
    return { ok: false, mensaje: costoClienteLeido.mensaje, campo: "costo_cliente" };
  }
  if (!costoRealLeido.ok) {
    return { ok: false, mensaje: costoRealLeido.mensaje, campo: "costo_real" };
  }
  const costoClienteBs = costoClienteLeido.valor;
  const costoRealBs = costoRealLeido.valor;

  const [[ped], recientes] = await Promise.all([
    db
      .select({ subtotalBs: schema.pedidos.subtotalBs, resourceId: schema.pedidos.resourceId })
      .from(schema.pedidos)
      .where(and(eq(schema.pedidos.tenantId, s.tenantId), eq(schema.pedidos.codigo, codigo))),
    ultimosCostosEnvio(s.tenantId, 20),
  ]);

  const alerta = alertaEnvio({
    costoBs: costoClienteBs,
    costoRealBs,
    subtotalBs: ped?.subtotalBs ?? 0,
    recientes,
  }, (await localDelNegocio(s.tenantId)).moneda);
  if (alerta && !confirmado) {
    return { ok: false, mensaje: alerta, requiereConfirmacion: true };
  }

  const r = await cotizarEnvioDePedido(s.tenantId, codigo, {
    costoClienteBs,
    transportista,
    costoRealBs,
    tiempoEstimado,
    notaTienda,
    usuario: s.usuario,
  });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (volver !== "/panel") revalidatePath(volver);

  if (!r.ok) return { ok: false, mensaje: `${codigo}: ${r.mensaje}` };
  const avisa = await avisaAlCliente(s.tenantId, ped?.resourceId);
  return {
    ok: true,
    mensaje: `Envío de ${codigo} cotizado en ${(await montosDe(s.tenantId))(costoClienteBs)}.${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function pasarARecojoPanel(codigo: string, datos?: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("entregas");
  const r = await pasarARecojo(s.tenantId, {
    pedidoCodigo: codigo,
    usuario: s.usuario,
    origen: "panel",
  });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", `/panel/pedidos/${codigo}`);
  if (volver !== "/panel") revalidatePath(volver);
  if (!r.ok) return { ok: false, mensaje: `${codigo}: ${r.mensaje}` };
  return { ok: true, mensaje: `Pedido ${codigo} pasado a recojo en tienda.` };
}

/** La persona ya pidió el delivery a la empresa: recién entonces el pedido puede pasar a «en camino». */
export async function pedirDeliveryPanel(codigo: string, datos?: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("entregas");
  const r = await marcarDeliveryPedido(s.tenantId, codigo, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (!r.ok) return { ok: false, mensaje: `${codigo}: ${r.mensaje}` };
  const avisa = await avisaAlCliente(s.tenantId, await resourceDePedido(s.tenantId, codigo));
  return {
    ok: true,
    mensaje: `Delivery de ${codigo} marcado como pedido.${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function despacharEnvioPanel(codigo: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("entregas");
  const transportista = String(datos.get("transportista") ?? "").trim();
  const nroGuia = String(datos.get("nro_guia") ?? "").trim() || null;
  if (!transportista) return { ok: false, mensaje: "Escriba el transportista.", campo: "transportista" };

  // 6.2: En el panel, solo se despacha un delivery que ya fue cotizado y pedido a la empresa.
  const [ped] = await db
    .select({ tipoEntrega: schema.pedidos.tipoEntrega, resourceId: schema.pedidos.resourceId })
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, s.tenantId), eq(schema.pedidos.codigo, codigo)));
  if (!ped) return { ok: false, mensaje: "No existe ese pedido." };
  if (ped.tipoEntrega !== "delivery") {
    return { ok: false, mensaje: "Este pedido es de recojo en tienda, no de envío." };
  }
  if (!(await deliveryYaPedido(s.tenantId, codigo))) {
    return {
      ok: false,
      mensaje: "Antes de marcar salida, cotice el envío, espere la confirmación del cliente y márquelo como pedido.",
    };
  }

  const r = await crearEnvio(s.tenantId, { pedidoCodigo: codigo, transportista, nroGuia, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), `/panel/pedidos/${codigo}`);
  if (volver !== "/panel") revalidatePath(volver);
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  const avisa = await avisaAlCliente(s.tenantId, ped.resourceId);
  return {
    ok: true,
    mensaje: `${codigo}: en camino (envío #${r.envioId}${r.parcial ? ", parcial" : ""}).${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function entregarEnvioPanel(envioId: number, codigo: string): Promise<ResultadoPanel> {
  const s = await personaConSesion("entregas");
  const r = await marcarEnvioEntregado(s.tenantId, envioId, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  return {
    ok: true,
    mensaje: r.pedidoCompletado ? "Envío entregado. Pedido completado." : "Envío entregado.",
  };
}

export async function incidenciaEnvioPanel(envioId: number, codigo: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("entregas");
  const v = validarMotivo(String(datos.get("incidencia") ?? ""));
  if (!v.ok) return { ok: false, mensaje: v.mensaje, campo: "incidencia" };
  const r = await registrarIncidenciaEnvio(s.tenantId, envioId, { incidencia: v.valor, usuario: s.usuario });
  revalidatePath(`/panel/pedidos/${codigo}`);
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  return { ok: true, mensaje: "Incidencia registrada en el envío." };
}

// ---------- Pedidos y Postventa ----------

export async function cancelarPedidoPanel(codigo: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("pedidos");
  const v = validarMotivo(String(datos.get("motivo") ?? ""));
  if (!v.ok) return { ok: false, mensaje: v.mensaje, campo: "motivo" };

  const [antes] = await db
    .select({ pagoEstado: schema.pedidos.pagoEstado, totalBs: schema.pedidos.totalBs, resourceId: schema.pedidos.resourceId })
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, s.tenantId), eq(schema.pedidos.codigo, codigo.trim().toUpperCase())));

  const r = await cancelarPedido(s.tenantId, { codigo, motivo: v.valor, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  if (!r.ok) return { ok: false, mensaje: r.mensaje };

  let extra = "";
  if (antes?.pagoEstado === "pagado") {
    const reems = await db
      .select({ montoBs: schema.reembolsos.montoBs })
      .from(schema.reembolsos)
      .where(
        and(
          eq(schema.reembolsos.tenantId, s.tenantId),
          eq(schema.reembolsos.pedidoCodigo, r.codigo),
          eq(schema.reembolsos.estado, "completado"),
        ),
      );
    const yaReemb = reems.reduce((acc, x) => acc + x.montoBs, 0);
    const pendiente = Math.max(0, Math.round((antes.totalBs - yaReemb) * 100) / 100);
    if (pendiente > 0) extra += ` Debe devolver ${(await montosDe(s.tenantId))(pendiente)} al cliente.`;
  }
  if (r.deliveryYaPedido) {
    extra += " El delivery ya estaba pedido: avise a la empresa.";
  }
  const avisa = await avisaAlCliente(s.tenantId, antes?.resourceId);
  return {
    ok: true,
    mensaje: `Pedido ${r.codigo} cancelado.${extra}${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function aprobarDevolucionPanel(devolucionId: number, datos?: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("casos");
  const [dev] = await db
    .select({ pedidoCodigo: schema.devoluciones.pedidoCodigo, resourceId: schema.devoluciones.resourceId })
    .from(schema.devoluciones)
    .where(and(eq(schema.devoluciones.tenantId, s.tenantId), eq(schema.devoluciones.id, devolucionId)));
  const r = await aprobarDevolucion(s.tenantId, devolucionId, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (dev?.pedidoCodigo) revalidatePath(`/panel/pedidos/${dev.pedidoCodigo}`);
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  const avisa = await avisaAlCliente(s.tenantId, dev?.resourceId);
  return {
    ok: true,
    mensaje: `Devolución #${devolucionId} aprobada.${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function rechazarDevolucionPanel(devolucionId: number, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("casos");
  const v = validarMotivo(String(datos.get("motivo") ?? ""));
  if (!v.ok) return { ok: false, mensaje: v.mensaje, campo: "motivo" };
  const [dev] = await db
    .select({ pedidoCodigo: schema.devoluciones.pedidoCodigo, resourceId: schema.devoluciones.resourceId })
    .from(schema.devoluciones)
    .where(and(eq(schema.devoluciones.tenantId, s.tenantId), eq(schema.devoluciones.id, devolucionId)));
  const r = await rechazarDevolucion(s.tenantId, devolucionId, s.usuario, v.valor);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (dev?.pedidoCodigo) revalidatePath(`/panel/pedidos/${dev.pedidoCodigo}`);
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  const avisa = await avisaAlCliente(s.tenantId, dev?.resourceId);
  return {
    ok: true,
    mensaje: `Devolución #${devolucionId} rechazada.${avisa ? " Avisaremos al cliente." : ""}`,
  };
}

export async function recibirDevolucionPanel(devolucionId: number, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("inventario");
  const reintegrar = datos.get("reintegrar_stock") === "si";
  const [dev] = await db
    .select({ pedidoCodigo: schema.devoluciones.pedidoCodigo })
    .from(schema.devoluciones)
    .where(and(eq(schema.devoluciones.tenantId, s.tenantId), eq(schema.devoluciones.id, devolucionId)));
  const r = await recibirDevolucion(s.tenantId, devolucionId, s.usuario, reintegrar);
  revalidatePath("/panel");
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (dev?.pedidoCodigo) revalidatePath(`/panel/pedidos/${dev.pedidoCodigo}`);
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  return {
    ok: true,
    mensaje: reintegrar
      ? `Devolución #${devolucionId} recibida y stock reintegrado.`
      : `Devolución #${devolucionId} recibida sin reintegrar stock.`,
  };
}

export async function reembolsarPedidoPanel(codigo: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("pagos");
  const montoLeido = leerMontoPanel(String(datos.get("monto") ?? ""), {
    mensajeVacio: "Escriba el monto del reembolso.",
  });
  if (!montoLeido.ok) return { ok: false, mensaje: montoLeido.mensaje, campo: "monto" };
  const montoBs = montoLeido.valor;
  const metodo = String(datos.get("metodo") ?? "transferencia").trim();
  const referencia = String(datos.get("referencia") ?? "").trim() || null;
  const devStr = String(datos.get("devolucion_id") ?? "").trim();
  const devolucionId = devStr ? Number(devStr) : null;
  const clave = claveIdempotenciaDe(datos);

  const ejecutar = () =>
    registrarReembolso(s.tenantId, { pedidoCodigo: codigo, devolucionId, montoBs, metodo, referencia, usuario: s.usuario });

  let r: Awaited<ReturnType<typeof registrarReembolso>>;
  if (clave) {
    const hash = hashParametros({ usuario: s.usuario, codigo, devolucionId, montoBs, metodo, referencia });
    const idem = await ejecutarIdempotente(s.tenantId, clave, "panel:reembolso", hash, async () => {
      const res = await ejecutar();
      return { statusHttp: res.ok ? 200 : 400, respuesta: res };
    });
    if (idem.estado === "conflicto_parametros") {
      return { ok: false, mensaje: "Un intento anterior ya se guardó con otros datos. Revise la lista antes de repetir." };
    }
    if (idem.estado === "en_curso") {
      return { ok: false, mensaje: "Se está guardando. Espere un momento y revise la lista." };
    }
    r = idem.respuesta as Awaited<ReturnType<typeof registrarReembolso>>;
  } else {
    r = await ejecutar();
  }

  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  if (!r.ok) return { ok: false, mensaje: r.mensaje, campo: "monto" };
  return { ok: true, mensaje: `Reembolso de ${(await montosDe(s.tenantId))(r.montoBs)} registrado.` };
}

// ---------- Catálogo (edición y alta suelta) ----------

export async function crearProductoPanel(datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("catalogo");
  const nombre = String(datos.get("nombre") ?? "").trim();
  if (nombre.length < 2) {
    return { ok: false, mensaje: "Escriba el nombre del producto (al menos 2 caracteres).", campo: "nombre" };
  }

  const precioCrudo = String(datos.get("precio") ?? "").trim();
  const precioLeido = leerPrecioBs(precioCrudo);
  if (!precioLeido.ok) return { ok: false, mensaje: precioLeido.error, campo: "precio" };

  const [negocio] = await db
    .select({ config: schema.negocios.config })
    .from(schema.negocios)
    .where(eq(schema.negocios.tenantId, s.tenantId));
  const config = (negocio?.config ?? {}) as { inventario?: { controla_stock?: boolean } };
  const controlaStock = config.inventario?.controla_stock !== false;

  let stock = 0;
  if (controlaStock) {
    const stockCrudo = String(datos.get("stock") ?? "").trim();
    if (stockCrudo === "") {
      return { ok: false, mensaje: "Indique cuántas unidades tiene hoy (puede poner 0).", campo: "stock" };
    }
    const stockLeido = leerNumero(stockCrudo);
    if (!stockLeido || !Number.isInteger(stockLeido.valor) || stockLeido.valor < 0) {
      return { ok: false, mensaje: "La cantidad debe ser un número entero mayor o igual a 0.", campo: "stock" };
    }
    stock = stockLeido.valor;
  }

  const categoria = String(datos.get("categoria") ?? "").trim();
  if (!categoria) {
    return { ok: false, mensaje: "Elija o escriba una categoría.", campo: "categoria" };
  }

  const marca = String(datos.get("marca") ?? "").trim();
  const codigoCrudo = String(datos.get("id") ?? "").trim();
  const codigo = codigoCrudo ? normalizarCodigoManual(codigoCrudo) : undefined;

  const enteroOpcional = (k: string, def: number) => {
    const t = String(datos.get(k) ?? "").trim();
    if (t === "") return def;
    const n = leerNumero(t);
    return n && Number.isInteger(n.valor) ? n.valor : Number.NaN;
  };
  const stockMinimo = controlaStock ? enteroOpcional("stock_minimo", 0) : 0;
  if (!Number.isInteger(stockMinimo) || stockMinimo < 0) {
    return { ok: false, mensaje: "El aviso de stock mínimo debe ser un número entero desde 0.", campo: "stock_minimo" };
  }
  const mayoreo = enteroOpcional("mayoreo", 10);
  if (!Number.isInteger(mayoreo) || mayoreo < 1) {
    return { ok: false, mensaje: "Mayoreo desde debe ser un número entero desde 1.", campo: "mayoreo" };
  }

  const confirmado = String(datos.get("confirmado") ?? "") === "si";
  if (!confirmado) {
    const existentes = await db
      .select({
        id: schema.productos.id,
        nombre: schema.productos.nombre,
        marca: schema.productos.marca,
        precioBs: schema.productos.precioBs,
        categoria: schema.categorias.nombre,
      })
      .from(schema.productos)
      .innerJoin(schema.categorias, eq(schema.categorias.id, schema.productos.categoriaId))
      .where(and(eq(schema.productos.tenantId, s.tenantId), eq(schema.productos.activo, true)));

    const alertas: string[] = [];
    let duplicadoId: string | undefined;
    let categoriaSugerida: string | undefined;

    // 1. Repetido por nombre + marca
    const normNom = normNombreProducto(nombre);
    const normMar = normNombreProducto(marca || "Genérico");
    const duplicado = existentes.find(
      (e) => normNombreProducto(e.nombre) === normNom && normNombreProducto(e.marca || "Genérico") === normMar,
    );
    if (duplicado) {
      duplicadoId = duplicado.id;
      const etiqueta = duplicado.marca && duplicado.marca !== "Genérico" ? `${duplicado.nombre} ${duplicado.marca}` : duplicado.nombre;
      alertas.push(`Ya tiene «${etiqueta}» (${duplicado.id}). ¿Crear otro igual?`);
    }

    // 2. Categoría parecida
    const catsUnicas = [...new Set(existentes.map((e) => e.categoria))];
    const parecida = categoriaParecida(categoria, catsUnicas);
    if (parecida) {
      categoriaSugerida = parecida;
      alertas.push(`¿Quiso decir «${parecida}» en lugar de «${categoria}»?`);
    }

    // 3. Precio nuevo fuera de rango en la categoría
    const normCat = categoria.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const similares = existentes
      .filter((e) => e.categoria.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() === normCat)
      .map((e) => e.precioBs);
    const alertaPrecio = alertaPrecioNuevo({ precioBs: precioLeido.valor, similares }, (await localDelNegocio(s.tenantId)).moneda);
    if (alertaPrecio) alertas.push(alertaPrecio);

    if (alertas.length > 0) {
      return {
        ok: false,
        mensaje: alertas.join(" "),
        alertas,
        duplicadoId,
        categoriaSugerida,
        requiereConfirmacion: true,
      };
    }
  }

  const r = await crearProducto(
    s.tenantId,
    {
      id: codigo,
      nombre,
      categoria,
      marca,
      descripcion: String(datos.get("descripcion") ?? ""),
      precioBs: precioLeido.valor,
      stock,
      stockMinimo,
      mayoreoDesdeUnidades: mayoreo,
      visibleClientes: datos.get("visible") === "on",
    },
    s.usuario,
  );
  revalidatePath("/panel/catalogo");
  revalidatePath("/panel/inventario");
  if (!r.ok) return { ok: false, mensaje: r.error, campo: r.campo };
  return { ok: true, mensaje: `${nombre} creado (${r.id}).`, productoId: r.id };
}

export async function guardarProducto(productoId: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("catalogo");
  const texto = (k: string) => (datos.has(k) ? String(datos.get(k) ?? "") : undefined);
  let precioNuevo: number | undefined;
  if (datos.has("precio")) {
    const crudo = String(datos.get("precio") ?? "").trim();
    if (crudo !== "") {
      const p = leerPrecioBs(crudo);
      if (!p.ok) return { ok: false, mensaje: p.error, campo: "precio" };
      precioNuevo = p.valor;
    }
  }
  const mayoreoCrudo = datos.has("mayoreo") ? String(datos.get("mayoreo") ?? "").trim() : "";
  const mayoreoNuevo = mayoreoCrudo === "" ? undefined : (leerNumero(mayoreoCrudo)?.valor ?? Number.NaN);
  const confirmado = String(datos.get("confirmado") ?? "") === "si";

  // El precio anterior siempre se lee de la base, nunca del formulario.
  if (precioNuevo !== undefined && Number.isFinite(precioNuevo)) {
    const [actual] = await db
      .select({ precioBs: schema.productos.precioBs })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, s.tenantId), eq(schema.productos.id, productoId)));
    if (actual) {
      const alerta = alertaPrecio({ antesBs: actual.precioBs, despuesBs: precioNuevo }, (await localDelNegocio(s.tenantId)).moneda);
      if (alerta && !confirmado) {
        return { ok: false, mensaje: alerta, campo: "precio", requiereConfirmacion: true };
      }
    }
  }

  const r = await editarProducto(
    s.tenantId,
    productoId,
    {
      nombre: texto("nombre"),
      marca: texto("marca"),
      categoria: texto("categoria"),
      descripcion: texto("descripcion"),
      precioBs: precioNuevo,
      mayoreoDesdeUnidades: mayoreoNuevo,
    },
    s.usuario,
  );
  revalidatePath("/panel/catalogo");
  if (!r.ok) return { ok: false, mensaje: r.error };
  if (r.cambios.length === 0) return { ok: true, mensaje: "Sin cambios para guardar." };

  const cambioPrecio = r.cambios.includes("precioBs") && r.precioAntes !== undefined && r.precioDespues !== undefined;
  const mensaje = cambioPrecio
    ? `Precio de ${r.nombre}: de ${(await montosDe(s.tenantId))(r.precioAntes!)} a ${(await montosDe(s.tenantId))(r.precioDespues!)}.`
    : "Producto actualizado.";

  return {
    ok: true,
    mensaje,
    deshacer: r.auditoriaId ? { tipo: "producto", auditoriaId: r.auditoriaId } : undefined,
  };
}

/** Sube una o varias fotos de un producto (campo `foto`, JPG/PNG/WEBP de hasta 5 MB cada una). */
export async function subirFotoProductoPanel(productoId: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("catalogo");
  const archivos = datos.getAll("foto").filter((f): f is File => f instanceof File && f.size > 0);
  if (archivos.length === 0) return { ok: false, mensaje: "Elija una foto para subir." };
  const alt = String(datos.get("alt") ?? "").trim() || null;
  for (const f of archivos) {
    const r = await subirFotoProducto(s.tenantId, { productoId, bytes: Buffer.from(await f.arrayBuffer()), alt, usuario: s.usuario });
    if (!r.ok) {
      revalidatePath("/panel/catalogo");
      return { ok: false, mensaje: r.error };
    }
  }
  revalidatePath("/panel/catalogo");
  return { ok: true, mensaje: archivos.length === 1 ? "Foto subida." : `${archivos.length} fotos subidas.` };
}

export async function quitarFotoProductoPanel(imagenId: number): Promise<ResultadoPanel> {
  const s = await personaConSesion("catalogo");
  const ok = await quitarFotoProducto(s.tenantId, imagenId, s.usuario);
  revalidatePath("/panel/catalogo");
  if (!ok) return { ok: false, mensaje: "No se encontró esa foto." };
  return { ok: true, mensaje: "Foto quitada." };
}

export async function fijarFotoPrincipalPanel(imagenId: number): Promise<ResultadoPanel> {
  const s = await personaConSesion("catalogo");
  const ok = await fijarFotoPrincipal(s.tenantId, imagenId, s.usuario);
  revalidatePath("/panel/catalogo");
  if (!ok) return { ok: false, mensaje: "No se encontró esa foto." };
  return { ok: true, mensaje: "Foto principal actualizada." };
}

/** Crea un pedido manualmente desde el panel (cliente opcional → «mostrador»; montos calculados en servidor). */
export async function crearPedidoManualPanel(datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("pedidos");
  const tipoEntrega = String(datos.get("tipoEntrega") ?? "recojo") === "delivery" ? "delivery" : "recojo";
  const resourceId = String(datos.get("resourceId") ?? "").trim() || null;
  const direccion = String(datos.get("direccion") ?? "").trim() || null;
  const direccionPendiente = datos.get("direccionPendiente") === "si";

  const prodIds = datos.getAll("productoId").map((v) => String(v).trim());
  const cants = datos.getAll("cantidad").map((v) => Math.floor(Number(v)));
  const items: Array<{ productoId: string; cantidad: number }> = [];
  for (let i = 0; i < prodIds.length; i++) {
    if (prodIds[i] && Number.isInteger(cants[i]) && cants[i] > 0) {
      items.push({ productoId: prodIds[i], cantidad: cants[i] });
    }
  }
  if (items.length === 0) {
    return { ok: false, mensaje: "Elija al menos un producto y una cantidad válida.", campo: "productoId" };
  }

  const clave = claveIdempotenciaDe(datos);
  const ejecutar = () =>
    crearPedidoManual(s.tenantId, {
      resourceId,
      items,
      tipoEntrega,
      direccion,
      direccionPendiente,
      usuario: s.usuario,
    });

  let r: Awaited<ReturnType<typeof crearPedidoManual>>;
  if (clave) {
    const hash = hashParametros({ usuario: s.usuario, resourceId, items, tipoEntrega, direccion, direccionPendiente });
    const idem = await ejecutarIdempotente(s.tenantId, clave, "panel:pedido", hash, async () => {
      const res = await ejecutar();
      return { statusHttp: res.ok ? 200 : 400, respuesta: res };
    });
    if (idem.estado === "conflicto_parametros") {
      return { ok: false, mensaje: "Un intento anterior ya se guardó con otros datos. Revise la lista antes de repetir." };
    }
    if (idem.estado === "en_curso") {
      return { ok: false, mensaje: "Se está guardando. Espere un momento y revise la lista." };
    }
    r = idem.respuesta as Awaited<ReturnType<typeof crearPedidoManual>>;
  } else {
    r = await ejecutar();
  }

  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath("/panel/inventario");
  if (!r.ok) {
    return {
      ok: false,
      mensaje: r.mensaje,
      campo: r.mensaje.toLowerCase().includes("dirección") ? "direccion" : undefined,
    };
  }
  redirect(`/panel/pedidos/${encodeURIComponent(r.pedido.codigo)}?ok=${encodeURIComponent(`Pedido ${r.pedido.codigo} creado.`)}`);
}

/** Registra una venta directa de mostrador desde el panel (baja stock, crea venta `V-0001`). */
export async function registrarVentaMostradorPanel(datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("ventas");
  const metodoRaw = String(datos.get("metodoPago") ?? "efectivo");
  const metodoPago: MetodoPagoVenta = metodoRaw === "qr" || metodoRaw === "transferencia" ? metodoRaw : "efectivo";
  const resourceId = String(datos.get("resourceId") ?? "").trim() || null;
  const descuentoRaw = String(datos.get("descuentoBs") ?? "").trim();
  let descuentoBs = 0;
  if (descuentoRaw !== "") {
    const descLeido = leerMontoPanel(descuentoRaw, { permiteCero: true });
    if (!descLeido.ok) return { ok: false, mensaje: descLeido.mensaje, campo: "descuentoBs" };
    descuentoBs = descLeido.valor;
  }
  const motivoDescuento = String(datos.get("motivoDescuento") ?? "").trim() || null;
  const confirmado = String(datos.get("confirmado") ?? "") === "si";
  const clave = claveIdempotenciaDe(datos);

  const prodIds = datos.getAll("productoId").map((v) => String(v).trim());
  const cants = datos.getAll("cantidad").map((v) => Math.floor(Number(v)));
  const items: Array<{ productoId: string; cantidad: number }> = [];
  for (let i = 0; i < prodIds.length; i++) {
    if (prodIds[i] && Number.isInteger(cants[i]) && cants[i] > 0) {
      items.push({ productoId: prodIds[i], cantidad: cants[i] });
    }
  }
  if (items.length === 0) {
    return { ok: false, mensaje: "Elija al menos un producto antes de cobrar.", campo: "productoId" };
  }

  if (Number.isFinite(descuentoBs) && descuentoBs > 0) {
    if (!motivoDescuento) {
      return { ok: false, mensaje: "Escriba el motivo del descuento.", campo: "motivoDescuento" };
    }
    const catalogo = await leerCatalogo(s.tenantId);
    const subtotalCalc = items.reduce((acc, it) => {
      const p = catalogo.find((x) => x.id.toLowerCase() === it.productoId.toLowerCase());
      return acc + (p ? p.precio_bs * it.cantidad : 0);
    }, 0);
    const alerta = alertaDescuento({ subtotalBs: subtotalCalc, descuentoBs }, (await localDelNegocio(s.tenantId)).moneda);
    if (alerta && !confirmado) {
      return { ok: false, mensaje: alerta, requiereConfirmacion: true };
    }
  }

  const ejecutar = () =>
    registrarVentaMostrador(s.tenantId, {
      items,
      metodoPago,
      resourceId,
      descuentoBs,
      motivoDescuento,
      usuario: s.usuario,
      rol: s.rol,
    });

  let r: Awaited<ReturnType<typeof registrarVentaMostrador>>;
  if (clave) {
    const hash = hashParametros({ usuario: s.usuario, metodoPago, resourceId, descuentoBs, motivoDescuento, items });
    const idem = await ejecutarIdempotente(s.tenantId, clave, "panel:venta", hash, async () => {
      const res = await ejecutar();
      return { statusHttp: res.ok ? 200 : 400, respuesta: res };
    });
    if (idem.estado === "conflicto_parametros") {
      return { ok: false, mensaje: "Un intento anterior ya se guardó con otros datos. Revise la lista antes de repetir." };
    }
    if (idem.estado === "en_curso") {
      return { ok: false, mensaje: "Se está guardando. Espere un momento y revise la lista." };
    }
    r = idem.respuesta as Awaited<ReturnType<typeof registrarVentaMostrador>>;
  } else {
    r = await ejecutar();
  }
  revalidatePath("/panel");
  revalidatePath("/panel/ventas");
  revalidatePath("/panel/resumen");
  revalidatePath("/panel/inventario");
  if (!r.ok) {
    return {
      ok: false,
      mensaje: r.mensaje,
      campo: r.motivo === "descuento_invalido" ? "motivoDescuento" : undefined,
    };
  }
  return {
    ok: true,
    mensaje: `Venta ${r.codigo} registrada por ${(await montosDe(s.tenantId))(r.totalBs)}.`,
    deshacer: { tipo: "venta", codigo: r.codigo },
  };
}

/** Anula una venta (restituye stock y la marca anulada, sin borrar). */
export async function anularVentaPanel(codigo: string, datos: FormData): Promise<ResultadoPanel> {
  const s = await personaConSesion("ventas");
  const v = validarMotivo(String(datos.get("motivo") ?? ""));
  if (!v.ok) return { ok: false, mensaje: v.mensaje, campo: "motivo" };
  const r = await anularVenta(s.tenantId, codigo, { motivo: v.valor, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/ventas");
  revalidatePath("/panel/resumen");
  revalidatePath("/panel/inventario");
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  return { ok: true, mensaje: `Venta ${r.codigo} anulada${r.stockRepuesto ? " y stock restituido" : ""}.` };
}

// ---------- Deshacer acciones reversibles ----------

const esquemaDeshacer = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("venta"), codigo: z.string().min(1).max(30) }),
  z.object({ tipo: z.literal("producto"), auditoriaId: z.number().int().positive() }),
  z.object({ tipo: z.literal("stock"), auditoriaId: z.number().int().positive() }),
  z.object({ tipo: z.literal("visible"), productoId: z.string().min(1).max(60), valor: z.boolean() }),
  z.object({ tipo: z.literal("activo"), productoId: z.string().min(1).max(60), valor: z.boolean() }),
]);

export async function deshacerPanel(entrada: Deshacer): Promise<ResultadoPanel> {
  const parsed = esquemaDeshacer.safeParse(entrada);
  if (!parsed.success) return { ok: false, mensaje: "No se pudo deshacer esa acción." };
  const d = parsed.data;

  switch (d.tipo) {
    case "venta": {
      const s = await personaConSesion("ventas");
      const r = await deshacerVentaReciente(s.tenantId, d.codigo, s.usuario);
      revalidatePath("/panel");
      revalidatePath("/panel/ventas");
      revalidatePath("/panel/resumen");
      revalidatePath("/panel/inventario");
      if (!r.ok) return { ok: false, mensaje: r.mensaje };
      return { ok: true, mensaje: `Venta ${r.codigo} deshecha${r.stockRepuesto ? " y stock repuesto" : ""}.` };
    }
    case "producto": {
      const s = await personaConSesion("catalogo");
      const r = await deshacerEdicionProducto(s.tenantId, d.auditoriaId, s.usuario);
      revalidatePath("/panel/catalogo");
      if (!r.ok) return { ok: false, mensaje: r.mensaje };
      return { ok: true, mensaje: `Cambio en ${r.nombre} deshecho.` };
    }
    case "stock": {
      const s = await personaConSesion("inventario");
      const r = await deshacerMovimientoStock(s.tenantId, d.auditoriaId, s.usuario);
      revalidatePath("/panel/inventario");
      revalidatePath("/panel/catalogo");
      if (!r.ok) return { ok: false, mensaje: r.mensaje };
      return { ok: true, mensaje: `Movimiento en ${r.nombre} deshecho (ahora ${r.stockDespues} unidades).` };
    }
    case "visible": {
      const s = await personaConSesion("inventario");
      const ok = await fijarVisibleClientes(s.tenantId, d.productoId, d.valor, s.usuario);
      revalidatePath("/panel/inventario");
      revalidatePath("/panel/catalogo");
      if (!ok) return { ok: false, mensaje: "No se encontró ese producto." };
      return { ok: true, mensaje: d.valor ? "Producto vuelto a mostrar a clientes." : "Producto vuelto a ocultar a clientes." };
    }
    case "activo": {
      const s = await personaConSesion("inventario");
      const ok = await fijarActivo(s.tenantId, d.productoId, d.valor, s.usuario);
      revalidatePath("/panel/inventario");
      revalidatePath("/panel/catalogo");
      if (!ok) return { ok: false, mensaje: "No se encontró ese producto." };
      return { ok: true, mensaje: d.valor ? "Producto reactivado." : "Producto vuelto a dejar de vender." };
    }
  }
}

// ---------- Asistente de consulta (solo lectura) ----------

export async function preguntar(texto: string): Promise<{ texto: string; origen: string }> {
  const s = await personaConSesion("ver_panel");
  return preguntarAlAsistente(s.tenantId, String(texto ?? ""));
}

// ---------- Avisos al agente (cola de eventos) ----------

export async function reintentarEventoPanel(eventoId: string): Promise<ResultadoPanel> {
  const s = await personaConSesion("eventos");
  const ok = await reintentarEvento(s.tenantId, eventoId, s.usuario);
  revalidatePath("/panel/eventos");
  if (!ok) return { ok: false, mensaje: "No se pudo reintentar ese aviso (quizá ya fue entregado)." };
  return { ok: true, mensaje: "Aviso puesto en cola para reintentar." };
}
