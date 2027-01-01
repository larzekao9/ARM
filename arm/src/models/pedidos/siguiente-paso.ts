/**
 * Función pura que determina el ÚNICO siguiente paso de un pedido (Fase 2 · §6.1).
 * Nunca accede a la base de datos y nunca lanza error ante estados desconocidos.
 */

export type PasoTienda = {
  clave:
    | "validar_pago"
    | "devolver_dinero"
    | "revisar_devolucion"
    | "recibir_devolucion"
    | "cotizar_envio"
    | "pedir_delivery"
    | "preparar"
    | "cancelar_reembolsado"
    | "lista_para_recoger"
    | "marcar_salida"
    | "entregar"
    | "confirmar_envio"
    | "revisar";
  toca: "tienda";
  titulo: string;
};

export type PasoCliente = {
  clave: "espera_pago" | "espera_datos" | "espera_eleccion" | "espera_pago_envio";
  toca: "cliente";
  titulo: string;
  puedePreparar?: boolean;
};

export type PasoNadie = {
  clave: "terminado" | "cancelado";
  toca: "nadie";
  titulo: string;
};

export type Paso = PasoTienda | PasoCliente | PasoNadie;

export type EntradaSiguientePaso = {
  pedidoEstado: string;
  pagoEstado: string;
  entregaEstado: string;
  tipoEntrega: string;
  /** Estado de la cotización más reciente, o null si no tiene. */
  cotizacion: string | null;
  comprobantesPorValidar: number;
  devolucion: "solicitada" | "aprobada" | null;
  enviosAbiertos: number;
};

const REVISAR: PasoTienda = {
  clave: "revisar",
  toca: "tienda",
  titulo: "Revise este pedido",
};

const ENTREGAS_SIN_DESPACHAR = new Set(["por_cotizar", "cotizado", "por_preparar", "preparando"]);

export function siguientePaso(p: EntradaSiguientePaso): Paso {
  // 1. Devolución activa
  if (p.devolucion === "solicitada") {
    return { clave: "revisar_devolucion", toca: "tienda", titulo: "Revisar devolución" };
  }
  if (p.devolucion === "aprobada") {
    return { clave: "recibir_devolucion", toca: "tienda", titulo: "Recibir devolución" };
  }

  // 2. Pedido cancelado
  if (p.pedidoEstado === "cancelado") {
    if (p.pagoEstado === "pagado") {
      return { clave: "devolver_dinero", toca: "tienda", titulo: "Devolver el dinero" };
    }
    return { clave: "cancelado", toca: "nadie", titulo: "Pedido cancelado" };
  }

  // 3. Comprobantes por validar (pedido o envío)
  if (p.comprobantesPorValidar > 0) {
    return { clave: "validar_pago", toca: "tienda", titulo: "Revisar pago" };
  }

  // 4. Estado del pago
  if (p.pagoEstado === "pendiente" || p.pagoEstado === "rechazado") {
    return { clave: "espera_pago", toca: "cliente", titulo: "Esperando pago del cliente" };
  }
  if (p.pagoEstado === "reembolsado") {
    if (ENTREGAS_SIN_DESPACHAR.has(p.entregaEstado)) {
      return {
        clave: "cancelar_reembolsado",
        toca: "tienda",
        titulo: "Cancelar para devolver los productos al stock",
      };
    }
    return { clave: "terminado", toca: "nadie", titulo: "Pedido reembolsado" };
  }
  if (p.pagoEstado !== "pagado") {
    return REVISAR;
  }

  // 5. Ya entregado
  if (p.entregaEstado === "entregado") {
    return { clave: "terminado", toca: "nadie", titulo: "Pedido entregado" };
  }

  // 6. En camino
  if (p.entregaEstado === "en_camino") {
    if (p.enviosAbiertos > 0) {
      return { clave: "confirmar_envio", toca: "tienda", titulo: "Confirmar entrega del envío" };
    }
    return { clave: "entregar", toca: "tienda", titulo: "Marcar como entregado" };
  }

  // 7. Recojo en tienda
  if (p.tipoEntrega === "recojo") {
    if (p.entregaEstado === "por_preparar" || p.entregaEstado === "cotizado") {
      return { clave: "preparar", toca: "tienda", titulo: "Empezar a preparar" };
    }
    if (p.entregaEstado === "preparando") {
      return { clave: "lista_para_recoger", toca: "tienda", titulo: "Marcar listo para recoger" };
    }
    if (p.entregaEstado === "listo_para_recoger") {
      return { clave: "entregar", toca: "tienda", titulo: "Marcar como entregado" };
    }
    return REVISAR;
  }

  // 8. Delivery según cotización
  if (p.tipoEntrega === "delivery") {
    const puedePreparar = p.entregaEstado === "por_preparar";
    switch (p.cotizacion) {
      case "pendiente":
        return { clave: "cotizar_envio", toca: "tienda", titulo: "Cotizar envío" };
      case "aceptada":
        return { clave: "pedir_delivery", toca: "tienda", titulo: "Pedir delivery" };
      case "pedida":
        return { clave: "marcar_salida", toca: "tienda", titulo: "Marcar salida" };
      case "pendiente_datos":
      case null:
        return {
          clave: "espera_datos",
          toca: "cliente",
          titulo: "Esperando ubicación y teléfono del cliente",
          puedePreparar,
        };
      case "cotizada":
        return {
          clave: "espera_eleccion",
          toca: "cliente",
          titulo: "Esperando que el cliente elija cómo pagar el envío",
          puedePreparar,
        };
      case "por_pagar":
        return {
          clave: "espera_pago_envio",
          toca: "cliente",
          titulo: "Esperando comprobante del envío",
          puedePreparar,
        };
      default:
        return REVISAR;
    }
  }

  return REVISAR;
}
