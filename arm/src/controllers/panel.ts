"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { preguntarAlAsistente } from "@/services/ia/consultas";
import {
  aprobarDevolucion,
  avanzarEntrega,
  cancelarPedido,
  cotizarEnvioDePedido,
  crearEnvio,
  crearPedidoManual,
  marcarDeliveryPedido,
  marcarEnvioEntregado,
  pasarARecojo,
  rechazarDevolucion,
  recibirDevolucion,
  registrarIncidenciaEnvio,
  registrarReembolso,
} from "@/models/pedidos";
import { db, schema } from "@/models/db";
import { editarProducto, fijarActivo, fijarVisibleClientes, quitarFotoProducto, subirFotoProducto, subirFotosEnLote, type ResultadoFotosLote } from "@/models/catalogo";
import { crearProducto } from "@/casos-de-uso/alta-producto";
import { ajustarStock, fijarStockMinimo } from "@/models/inventario";
import { aprobarComprobante, rechazarComprobante } from "@/models/pagos";
import { anularVenta, registrarVentaMostrador, type MetodoPagoVenta } from "@/models/ventas";
import { verificarCuenta } from "@/models/cuentas";
import { reintentarEvento } from "@/models/eventos-salida";
import { marcarAtencionAtendida, marcarAtencionTomada } from "@/models/api-arm";
import { esRol, puede, type Accion } from "@/controllers/permisos";
import { COOKIE, TENANT_DEL_PANEL, crearToken, credencialesValidas, opcionesCookie, sesionActual, type Sesion } from "@/controllers/sesion";

/**
 * Freno simple a la fuerza bruta: 5 intentos fallidos por minuto y por usuario (en memoria; en producción, además por IP en el borde).
 * Por usuario para que quien falle con una cuenta no deje fuera a los demás.
 */
const fallos = new Map<string, number[]>();

export async function entrar(_: unknown, datos: FormData) {
  const ahora = Date.now();
  const usuario = String(datos.get("usuario") ?? "").trim();
  const quien = usuario.toLowerCase().slice(0, 100);
  const recientes = (fallos.get(quien) ?? []).filter((t) => ahora - t <= 60_000);
  if (recientes.length >= 5) return { error: "Demasiados intentos. Espere un minuto." };

  const clave = String(datos.get("clave") ?? "");

  let sesion: Sesion | null = null;
  if (credencialesValidas(usuario, clave)) {
    sesion = { usuario, tenantId: TENANT_DEL_PANEL, rol: "admin" };
  } else if (usuario.includes("@")) {
    const c = await verificarCuenta(usuario, clave);
    if (c && esRol(c.rol)) sesion = { usuario: c.email, tenantId: c.tenantId, rol: c.rol };
  }
  if (!sesion) {
    if (fallos.size > 1000) fallos.clear(); // tope de memoria ante usuarios inventados
    fallos.set(quien, [...recientes, ahora]);
    return { error: "Usuario o clave incorrectos." };
  }
  (await cookies()).set(COOKIE, crearToken(sesion), opcionesCookie);

  redirect("/panel");
}

export async function salir() {
  (await cookies()).delete(COOKIE);
  redirect("/panel/login");
}

/** Toda acción que mueve dinero, stock o estados exige sesión: sin ella no hace nada. */
async function personaConSesion(accion: Accion = "ver_panel"): Promise<Sesion> {
  const s = await sesionActual();
  if (!s) redirect("/panel/login");
  if (!puede(s.rol, accion)) redirect("/panel");
  return s;
}

function rutaInternaSegura(ruta: string | undefined | null, porDefecto: string): string {
  const r = (ruta ?? "").trim();
  if (!r.startsWith("/panel")) return porDefecto;
  return r.split("#")[0].split("&aviso=")[0].split("?aviso=")[0].split("&ok=")[0].split("?ok=")[0];
}

function redirigirConParam(base: string, clave: "aviso" | "ok" | "error", valor: string): never {
  const sep = base.includes("?") ? "&" : "?";
  redirect(`${base}${sep}${clave}=${encodeURIComponent(valor)}`);
}

// ---------- Pagos y casos ----------

export async function aprobar(id: number, datos?: FormData) {
  const s = await personaConSesion("pagos");
  const r = await aprobarComprobante(s.tenantId, id, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", "/panel");
  if (!r.ok) redirigirConParam(volver, "aviso", r.motivo === "operacion_duplicada" ? "Ese número de operación ya fue usado en otro pago aprobado." : "No se pudo aprobar el comprobante.");
  if (volver !== "/panel") revalidatePath(volver);
}

export async function rechazar(id: number, datos: FormData) {
  const s = await personaConSesion("pagos");
  const motivo = String(datos.get("motivo") ?? "").trim();
  if (!motivo) return;
  await rechazarComprobante(s.tenantId, id, s.usuario, motivo);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (volver !== "/panel") revalidatePath(volver);
}

export async function tomarClientePanel(tareaId: number) {
  const s = await personaConSesion("casos");
  await marcarAtencionTomada(s.tenantId, tareaId, s.usuario);
  revalidatePath("/panel");
}

export async function atenderClientePanel(tareaId: number) {
  const s = await personaConSesion("casos");
  await marcarAtencionAtendida(s.tenantId, tareaId, s.usuario);
  revalidatePath("/panel");
}

// ---------- Inventario (solo dueño/admin) ----------

export async function moverStock(productoId: string, datos: FormData) {
  const s = await personaConSesion("inventario");
  const tipo = String(datos.get("tipo") ?? "");
  if (tipo !== "entrada" && tipo !== "salida" && tipo !== "ajuste") return;
  const cantidad = Number(String(datos.get("cantidad") ?? "").trim());
  const r = await ajustarStock(s.tenantId, productoId, tipo, cantidad, s.usuario, String(datos.get("motivo") ?? ""));
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
  if (!r.ok) redirect(`/panel/inventario?error=${encodeURIComponent(r.mensaje)}`);
}

export async function guardarStockMinimoPanel(productoId: string, datos: FormData) {
  const s = await personaConSesion("inventario");
  const min = Number(String(datos.get("stock_minimo") ?? "0").trim());
  if (!Number.isInteger(min) || min < 0) redirect(`/panel/inventario?error=${encodeURIComponent("El stock mínimo debe ser un número entero desde 0.")}`);
  await fijarStockMinimo(s.tenantId, productoId, min, s.usuario);
  revalidatePath("/panel/inventario");
}

export async function descontinuar(productoId: string) {
  const s = await personaConSesion("inventario");
  await fijarActivo(s.tenantId, productoId, false, s.usuario);
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
}

export async function reactivar(productoId: string) {
  const s = await personaConSesion("inventario");
  await fijarActivo(s.tenantId, productoId, true, s.usuario);
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
}

export async function mostrarAClientes(productoId: string, visible: boolean) {
  const s = await personaConSesion("inventario");
  await fijarVisibleClientes(s.tenantId, productoId, visible, s.usuario);
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/catalogo");
}

// ---------- Entregas, envíos y cotizaciones de delivery ----------

export async function avanzarEntregaPanel(codigo: string, esperado: string, datos?: FormData) {
  const s = await personaConSesion("entregas");
  const r = await avanzarEntrega(s.tenantId, codigo, s.usuario, esperado);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", "/panel");
  if (!r.ok) redirigirConParam(volver, "aviso", `${codigo}: ${r.mensaje}`);
}

export async function cotizarDeliveryPanel(codigo: string, datos: FormData) {
  const s = await personaConSesion("entregas");
  const transportista = String(datos.get("transportista") ?? "").trim();
  const costoClienteBs = Number(String(datos.get("costo_cliente") ?? "").trim().replace(",", "."));
  const costoRealStr = String(datos.get("costo_real") ?? "").trim().replace(",", ".");
  const costoRealBs = costoRealStr === "" ? null : Number(costoRealStr);
  const tiempoEstimado = String(datos.get("tiempo_estimado") ?? "").trim() || null;
  const notaTienda = String(datos.get("nota_tienda") ?? "").trim() || null;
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
  if (!r.ok) redirigirConParam(volver, "aviso", `${codigo}: ${r.mensaje}`);
}

export async function pasarARecojoPanel(codigo: string, datos?: FormData) {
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
  if (!r.ok) redirigirConParam(volver, "aviso", `${codigo}: ${r.mensaje}`);
  redirigirConParam(volver, "ok", `Pedido ${codigo} pasado a recojo en tienda.`);
}

/** La persona ya pidió el delivery a la empresa: recién entonces el pedido puede pasar a «en camino». */
export async function pedirDeliveryPanel(codigo: string, datos: FormData) {
  const s = await personaConSesion("entregas");
  const r = await marcarDeliveryPedido(s.tenantId, codigo, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (!r.ok) redirigirConParam(volver, "aviso", `${codigo}: ${r.mensaje}`);
}

export async function despacharEnvioPanel(codigo: string, datos: FormData) {
  const s = await personaConSesion("entregas");
  const transportista = String(datos.get("transportista") ?? "").trim();
  const nroGuia = String(datos.get("nro_guia") ?? "").trim() || null;
  const r = await crearEnvio(s.tenantId, { pedidoCodigo: codigo, transportista, nroGuia, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), `/panel/pedidos/${codigo}`);
  if (!r.ok) redirigirConParam(volver, "aviso", r.mensaje);
  redirigirConParam(volver, "ok", `Envío #${r.envioId} despachado${r.parcial ? " (parcial)" : ""}.`);
}

export async function entregarEnvioPanel(envioId: number, codigo: string) {
  const s = await personaConSesion("entregas");
  const r = await marcarEnvioEntregado(s.tenantId, envioId, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  if (!r.ok) redirigirConParam(`/panel/pedidos/${codigo}`, "aviso", r.mensaje);
}

export async function incidenciaEnvioPanel(envioId: number, codigo: string, datos: FormData) {
  const s = await personaConSesion("entregas");
  const incidencia = String(datos.get("incidencia") ?? "").trim();
  const r = await registrarIncidenciaEnvio(s.tenantId, envioId, { incidencia, usuario: s.usuario });
  revalidatePath(`/panel/pedidos/${codigo}`);
  if (!r.ok) redirigirConParam(`/panel/pedidos/${codigo}`, "aviso", r.mensaje);
}

// ---------- Pedidos y Postventa (cancelación del dueño, devoluciones y reembolsos) ----------

export async function cancelarPedidoPanel(codigo: string, datos: FormData) {
  const s = await personaConSesion("pedidos");
  const motivo = String(datos.get("motivo") ?? "").trim() || "Cancelado desde el panel";
  const r = await cancelarPedido(s.tenantId, { codigo, motivo, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  if (!r.ok) redirigirConParam(`/panel/pedidos/${codigo}`, "aviso", r.mensaje);
  redirigirConParam(`/panel/pedidos/${codigo}`, "ok", `Pedido ${codigo} cancelado.`);
}

export async function aprobarDevolucionPanel(devolucionId: number, datos?: FormData) {
  const s = await personaConSesion("casos");
  const r = await aprobarDevolucion(s.tenantId, devolucionId, s.usuario);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(datos ? String(datos.get("volver") ?? "") : "", "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (!r.ok) redirigirConParam(volver, "aviso", r.mensaje);
}

export async function rechazarDevolucionPanel(devolucionId: number, datos: FormData) {
  const s = await personaConSesion("casos");
  const motivo = String(datos.get("motivo") ?? "").trim();
  if (!motivo) return;
  const r = await rechazarDevolucion(s.tenantId, devolucionId, s.usuario, motivo);
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (!r.ok) redirigirConParam(volver, "aviso", r.mensaje);
}

export async function recibirDevolucionPanel(devolucionId: number, datos: FormData) {
  const s = await personaConSesion("inventario");
  const reintegrar = datos.get("reintegrar_stock") === "si";
  const r = await recibirDevolucion(s.tenantId, devolucionId, s.usuario, reintegrar);
  revalidatePath("/panel");
  revalidatePath("/panel/inventario");
  revalidatePath("/panel/pedidos");
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel");
  if (volver !== "/panel") revalidatePath(volver);
  if (!r.ok) redirigirConParam(volver, "aviso", r.mensaje);
}

export async function reembolsarPedidoPanel(codigo: string, datos: FormData) {
  const s = await personaConSesion("pagos");
  const montoBs = Number(String(datos.get("monto") ?? "").trim().replace(",", "."));
  const metodo = String(datos.get("metodo") ?? "transferencia").trim();
  const referencia = String(datos.get("referencia") ?? "").trim() || null;
  const devStr = String(datos.get("devolucion_id") ?? "").trim();
  const devolucionId = devStr ? Number(devStr) : null;
  const r = await registrarReembolso(s.tenantId, { pedidoCodigo: codigo, devolucionId, montoBs, metodo, referencia, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath(`/panel/pedidos/${codigo}`);
  const volver = rutaInternaSegura(String(datos.get("volver") ?? ""), `/panel/pedidos/${codigo}`);
  if (!r.ok) redirigirConParam(volver, "aviso", r.mensaje);
  redirigirConParam(volver, "ok", `Reembolso de Bs ${r.montoBs} registrado.`);
}

// ---------- Catálogo (edición y alta suelta) ----------

export async function crearProductoPanel(datos: FormData) {
  const s = await personaConSesion("catalogo");
  const num = (k: string, def = 0) => {
    const t = String(datos.get(k) ?? "").trim().replace(",", ".");
    return t === "" ? def : Number(t);
  };
  const r = await crearProducto(
    s.tenantId,
    {
      id: String(datos.get("id") ?? ""),
      nombre: String(datos.get("nombre") ?? ""),
      categoria: String(datos.get("categoria") ?? ""),
      marca: String(datos.get("marca") ?? ""),
      descripcion: String(datos.get("descripcion") ?? ""),
      precioBs: num("precio", 0),
      stock: Math.floor(num("stock", 0)),
      stockMinimo: Math.floor(num("stock_minimo", 0)),
      mayoreoDesdeUnidades: Math.floor(num("mayoreo", 10)),
      visibleClientes: datos.get("visible") === "on",
    },
    s.usuario,
  );
  revalidatePath("/panel/catalogo");
  revalidatePath("/panel/inventario");
  if (!r.ok) redirect(`/panel/catalogo?error=${encodeURIComponent(r.error)}`);
  redirect(`/panel/catalogo?ok=${encodeURIComponent(r.id)}`);
}

export async function guardarProducto(productoId: string, datos: FormData) {
  const s = await personaConSesion("catalogo");
  const texto = (k: string) => (datos.has(k) ? String(datos.get(k) ?? "") : undefined);
  const num = (k: string) => {
    const t = String(datos.get(k) ?? "").trim().replace(",", ".");
    return t === "" ? undefined : Number(t);
  };
  const r = await editarProducto(
    s.tenantId,
    productoId,
    { nombre: texto("nombre"), marca: texto("marca"), categoria: texto("categoria"), descripcion: texto("descripcion"), precioBs: num("precio"), mayoreoDesdeUnidades: num("mayoreo") },
    s.usuario,
  );
  revalidatePath("/panel/catalogo");
  const vuelta = String(datos.get("volver") ?? "/panel/catalogo");
  const base = vuelta.startsWith("/panel/catalogo") ? vuelta.split("#")[0].split("&aviso=")[0].split("?aviso=")[0] : "/panel/catalogo";
  const sep = base.includes("?") ? "&" : "?";
  redirect(`${base}${sep}${r.ok ? `ok=${encodeURIComponent(productoId)}` : `error=${encodeURIComponent(r.error)}`}`);
}

/** Sube una o varias fotos de un producto (campo `foto`, JPG/PNG/WEBP de hasta 5 MB cada una). */
export async function subirFotoProductoPanel(productoId: string, datos: FormData) {
  const s = await personaConSesion("catalogo");
  const base = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel/catalogo");
  const archivos = datos.getAll("foto").filter((f): f is File => f instanceof File && f.size > 0);
  if (archivos.length === 0) redirigirConParam(base, "error", "Elija una foto para subir.");
  const alt = String(datos.get("alt") ?? "").trim() || null;
  for (const f of archivos) {
    const r = await subirFotoProducto(s.tenantId, { productoId, bytes: Buffer.from(await f.arrayBuffer()), alt, usuario: s.usuario });
    if (!r.ok) {
      revalidatePath("/panel/catalogo");
      redirigirConParam(base, "error", r.error);
    }
  }
  revalidatePath("/panel/catalogo");
  redirigirConParam(base, "ok", productoId);
}

export type ResultadoLoteFotosPanel = ResultadoFotosLote;

/** Sube fotos en lote: el nombre del archivo (sin extensión) debe coincidir con el código del producto. */
export async function subirFotosEnLotePanel(_: unknown, datos: FormData): Promise<ResultadoLoteFotosPanel> {
  const s = await personaConSesion("catalogo");
  const archivos = datos.getAll("fotos").filter((f): f is File => f instanceof File);
  const lista = await Promise.all(archivos.map(async (f) => ({ nombre: f.name, bytes: Buffer.from(await f.arrayBuffer()) })));
  const r = await subirFotosEnLote(s.tenantId, lista, s.usuario);
  revalidatePath("/panel/catalogo");
  return r;
}

export async function quitarFotoProductoPanel(imagenId: number, datos: FormData) {
  const s = await personaConSesion("catalogo");
  const base = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel/catalogo");
  await quitarFotoProducto(s.tenantId, imagenId, s.usuario);
  revalidatePath("/panel/catalogo");
  redirect(base);
}

/** Crea un pedido manualmente desde el panel (cliente opcional → «mostrador»; montos calculados en servidor). */
export async function crearPedidoManualPanel(datos: FormData) {
  const s = await personaConSesion("pedidos");
  const base = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel/pedidos");
  const tipoEntrega = String(datos.get("tipoEntrega") ?? "recojo") === "delivery" ? "delivery" : "recojo";
  const resourceId = String(datos.get("resourceId") ?? "").trim() || null;
  const direccion = String(datos.get("direccion") ?? "").trim() || null;

  const prodIds = datos.getAll("productoId").map((v) => String(v).trim());
  const cants = datos.getAll("cantidad").map((v) => Math.floor(Number(v)));
  const items: Array<{ productoId: string; cantidad: number }> = [];
  for (let i = 0; i < prodIds.length; i++) {
    if (prodIds[i] && Number.isInteger(cants[i]) && cants[i] > 0) {
      items.push({ productoId: prodIds[i], cantidad: cants[i] });
    }
  }
  if (items.length === 0) redirigirConParam(base, "aviso", "Seleccione al menos un producto y cantidad válida.");

  const r = await crearPedidoManual(s.tenantId, { resourceId, items, tipoEntrega, direccion, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/pedidos");
  revalidatePath("/panel/inventario");
  if (!r.ok) redirigirConParam(base, "aviso", r.mensaje);
  redirect(`/panel/pedidos/${encodeURIComponent(r.pedido.codigo)}?ok=${encodeURIComponent(`Pedido ${r.pedido.codigo} creado.`)}`);
}

/** Registra una venta directa de mostrador desde el panel (baja stock, crea venta `V-0001`). */
export async function registrarVentaMostradorPanel(datos: FormData) {
  const s = await personaConSesion("ventas");
  const base = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel/ventas");
  const metodoRaw = String(datos.get("metodoPago") ?? "efectivo");
  const metodoPago: MetodoPagoVenta = metodoRaw === "qr" || metodoRaw === "transferencia" ? metodoRaw : "efectivo";
  const resourceId = String(datos.get("resourceId") ?? "").trim() || null;
  const descuentoRaw = String(datos.get("descuentoBs") ?? "").trim().replace(",", ".");
  const descuentoBs = descuentoRaw ? Number(descuentoRaw) : 0;
  const motivoDescuento = String(datos.get("motivoDescuento") ?? "").trim() || null;

  const prodIds = datos.getAll("productoId").map((v) => String(v).trim());
  const cants = datos.getAll("cantidad").map((v) => Math.floor(Number(v)));
  const items: Array<{ productoId: string; cantidad: number }> = [];
  for (let i = 0; i < prodIds.length; i++) {
    if (prodIds[i] && Number.isInteger(cants[i]) && cants[i] > 0) {
      items.push({ productoId: prodIds[i], cantidad: cants[i] });
    }
  }
  if (items.length === 0) redirigirConParam(base, "aviso", "Seleccione al menos un producto y cantidad válida.");

  const r = await registrarVentaMostrador(s.tenantId, {
    items,
    metodoPago,
    resourceId,
    descuentoBs,
    motivoDescuento,
    usuario: s.usuario,
    rol: s.rol,
  });
  revalidatePath("/panel");
  revalidatePath("/panel/ventas");
  revalidatePath("/panel/resumen");
  revalidatePath("/panel/inventario");
  if (!r.ok) redirigirConParam(base, "aviso", r.mensaje);
  redirigirConParam(base, "ok", `Venta ${r.codigo} registrada por Bs ${r.totalBs.toFixed(2)}.`);
}

/** Anula una venta (restituye stock y la marca anulada, sin borrar). */
export async function anularVentaPanel(codigo: string, datos: FormData) {
  const s = await personaConSesion("ventas");
  const base = rutaInternaSegura(String(datos.get("volver") ?? ""), "/panel/ventas");
  const motivo = String(datos.get("motivo") ?? "").trim();
  const r = await anularVenta(s.tenantId, codigo, { motivo, usuario: s.usuario });
  revalidatePath("/panel");
  revalidatePath("/panel/ventas");
  revalidatePath("/panel/resumen");
  revalidatePath("/panel/inventario");
  if (!r.ok) redirigirConParam(base, "aviso", r.mensaje);
  redirigirConParam(base, "ok", `Venta ${r.codigo} anulada${r.stockRepuesto ? " y stock restituido" : ""}.`);
}

// ---------- Asistente de consulta (solo lectura) ----------

export async function preguntar(texto: string): Promise<{ texto: string; origen: string }> {
  const s = await personaConSesion("ver_panel");
  return preguntarAlAsistente(s.tenantId, String(texto ?? ""));
}

// ---------- Avisos al agente (cola de eventos) ----------

export async function reintentarEventoPanel(eventoId: string) {
  const s = await personaConSesion("eventos");
  await reintentarEvento(s.tenantId, eventoId, s.usuario);
  revalidatePath("/panel/eventos");
}
