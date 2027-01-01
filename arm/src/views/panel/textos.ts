/**
 * Etiquetas en español claro para todo el panel del ARM (sin términos de sistema ni guiones bajos).
 * Solo presentación: enlaces, filtros y formularios siguen usando los identificadores originales.
 */

export const ETIQUETA_PEDIDO: Record<string, string> = {
  creado: "Creado",
  confirmado: "Confirmado",
  en_preparacion: "En preparación",
  listo: "Listo",
  completado: "Completado",
  cancelado: "Cancelado",
};

export const ETIQUETA_PAGO: Record<string, string> = {
  pendiente: "Por pagar",
  por_validar: "Por revisar",
  pagado: "Pagado",
  rechazado: "Pago rechazado",
  reembolsado: "Reembolsado",
  cancelado: "Cancelado",
};

export const ETIQUETA_ENTREGA_PANEL: Record<string, string> = {
  por_cotizar: "Por cotizar",
  cotizado: "Envío cotizado",
  por_preparar: "Por preparar",
  preparando: "Preparando",
  listo_para_recoger: "Listo para recoger",
  en_camino: "En camino",
  entregado: "Entregado",
};

export const ETIQUETA_COTIZACION: Record<string, string> = {
  pendiente_datos: "Esperando dirección",
  pendiente: "Por cotizar",
  cotizada: "Esperando elección del cliente",
  por_pagar: "Esperando pago del envío",
  por_validar: "Pago de envío por revisar",
  aceptada: "Listo para pedir delivery",
  pedida: "Delivery pedido",
  cancelada: "Cancelada",
};

export const ETIQUETA_ENVIO: Record<string, string> = {
  en_camino: "En camino",
  entregado: "Entregado",
  incidencia: "Con incidencia",
};

export const ETIQUETA_DEVOLUCION: Record<string, string> = {
  solicitada: "Solicitada",
  aprobada: "Aprobada",
  rechazada: "Rechazada",
  recibida: "Recibida",
};

export const ETIQUETA_VENTA_ESTADO: Record<string, string> = {
  completada: "Completada",
  anulada: "Anulada",
};

export const ETIQUETA_METODO_PAGO: Record<string, string> = {
  efectivo: "Efectivo",
  qr: "QR",
  transferencia: "Transferencia",
};

export const ETIQUETA_ORIGEN_VENTA: Record<string, string> = {
  mostrador: "Mostrador",
  pedido: "Pedido",
};

export const ETIQUETA_MOVIMIENTO: Record<string, string> = {
  entrada: "Llegó",
  salida: "Salió",
  ajuste: "Conteo",
  reserva: "Apartado en pedido",
  liberacion: "Liberado",
  carga: "Carga inicial",
};

export const ETIQUETA_OFERTA_ESTADO: Record<string, string> = {
  vigente: "Vigente",
  programada: "Programada",
  vencida: "Vencida",
  pausada: "Pausada",
};

export const ETIQUETA_OFERTA_ALCANCE: Record<string, string> = {
  producto: "Productos elegidos",
  categoria: "Categorías",
  tienda: "Toda la tienda",
};

export const ETIQUETA_MOTIVO_TAREA: Record<string, string> = {
  atencion_cliente: "Pide hablar con una persona",
  validar_pago: "Revisar pago",
  cotizar_delivery: "Cotizar envío",
  pedir_delivery: "Pedir delivery",
  devolucion: "Devolución",
};

export const ETIQUETA_EVENTO_TIPO: Record<string, string> = {
  pago_aprobado: "Pago aprobado",
  pago_rechazado: "Pago rechazado",
  envio_cotizado: "Envío cotizado",
  envio_rechazado: "Envío rechazado",
  delivery_pedido: "Delivery pedido",
  pedido_en_camino: "Pedido en camino",
  pedido_listo_para_recoger: "Listo para recoger",
  pedido_entregado: "Pedido entregado",
  devolucion_aprobada: "Devolución aprobada",
  devolucion_rechazada: "Devolución rechazada",
  pago_envio_aprobado: "Pago de envío aprobado",
  pago_envio_rechazado: "Pago de envío rechazado",
  pedido_cancelado: "Pedido cancelado",
  atencion_tomada: "Atención tomada",
  atencion_finalizada: "Atención finalizada",
  tienda_actualizada: "Tienda actualizada",
  ofertas_actualizadas: "Ofertas actualizadas",
};

export const ETIQUETA_EVENTO_ESTADO: Record<string, string> = {
  pendiente: "Pendiente",
  entregado: "Enviado",
  fallido: "No se pudo enviar",
};

export function etiqueta(mapa: Record<string, string>, valor: string | null | undefined, defecto = "—"): string {
  if (!valor) return defecto;
  return mapa[valor] ?? valor.replace(/_/g, " ");
}

export function etiquetaHistorial(carril: string, estadoNuevo: string): string {
  if (carril === "pago") {
    if (estadoNuevo === "pagado") return "Pago aprobado";
    if (estadoNuevo === "rechazado") return "Pago rechazado";
    if (estadoNuevo === "por_validar") return "Comprobante recibido";
    if (estadoNuevo === "pendiente") return "Pago pendiente";
    if (estadoNuevo === "reembolsado") return "Pago reembolsado";
  }
  if (carril === "envio" || carril === "entrega") {
    return `Entrega: ${etiqueta(ETIQUETA_ENTREGA_PANEL, estadoNuevo)}`;
  }
  if (carril === "pedido") {
    return `Pedido: ${etiqueta(ETIQUETA_PEDIDO, estadoNuevo)}`;
  }
  return etiqueta(ETIQUETA_PEDIDO, estadoNuevo);
}

/** Formatea `resourceId` para lectura humana (solo presentación). */
export function contacto(resourceId: string | null | undefined): string {
  const r = (resourceId ?? "").trim();
  if (!r) return "Cliente sin teléfono";
  if (r === "mostrador") return "Mostrador";
  if (r.startsWith("wa:")) {
    const crudo = r.slice(3).trim();
    const m = /^(\+?\d{1,3})(\d{6,10})$/.exec(crudo.replace(/\s+/g, ""));
    if (m) {
      const prefijo = m[1].startsWith("+") ? m[1] : `+${m[1]}`;
      return `WhatsApp ${prefijo} ${m[2]}`;
    }
    return crudo ? `WhatsApp ${crudo}` : "WhatsApp";
  }
  return "Cliente sin teléfono";
}

/** Formatea el campo `usuario` de auditoría/movimientos/historial para lectura humana. */
export function quien(usuario: string | null | undefined): string {
  const u = (usuario ?? "").trim();
  if (!u) return "";
  if (u === "sistema") return "Automático";
  if (u.startsWith("cliente:wa:")) return `Cliente · ${contacto(u.slice("cliente:".length))}`;
  if (u.startsWith("wa:")) return `Cliente · ${contacto(u)}`;
  return u;
}

/** Convierte una fecha (Date o ISO) a YYYY-MM-DD en la hora del negocio. */
export function fechaEnZona(valor: Date | string | null | undefined, zona: string): string {
  if (!valor) return "";
  const d = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: zona });
}

export const fechaEnLaPaz = (valor: Date | string | null | undefined): string => fechaEnZona(valor, "America/La_Paz");
