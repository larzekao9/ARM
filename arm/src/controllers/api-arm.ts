import {
  OPERACIONES_API_V1,
  PedidoInvalido,
  StockInsuficiente,
  TenantIdSchema,
  type CodigoErrorApiArm,
  type NombreOperacionApiV1,
  type Producto,
} from "@nova/contrato";
import { ImagenInvalida, validarImagenPrivada } from "@/models/almacen";
import {
  autenticarCredencialApi,
  consumirLimiteTasa,
  type CredencialActiva,
  crearTareaAtencionCliente,
  hashParametros,
  ejecutarIdempotente,
  registrarAuditoriaApi,
} from "@/models/api-arm";
import { transaccionApi } from "@/models/db";
import { avisarConversacion, type EntradaAvisoConversacion } from "@/models/atencion";
import { guardarNombreCliente } from "@/models/clientes";
import { enlacesPublicosDeProductos } from "@/models/catalogo";
import { buscarConocimiento } from "@/models/conocimiento";
import { leerCatalogo } from "@/models/datos";
import { cargarInformacionNegocio, leerSlugTiendaActiva } from "@/models/negocio";
import { buscarOfertas, mejorOfertaPorProducto } from "@/models/ofertas";
import { registrarComprobante } from "@/models/pagos";
import {
  cancelarPedido,
  confirmarCotizacion,
  CotizacionRechazada,
  cotizarCarritoDe,
  crearPedidoDe,
  emitirCotizacion,
  elegirPagoEnvio,
  estadoDePedidosCliente,
  modificarPedido,
  pasarARecojo,
  registrarDatosDelivery,
  solicitarDevolucion,
} from "@/models/pedidos";

/**
 * Controlador de la API HTTP v1 del ARM (`/api/arm/v1/<operacion>`).
 * - Autenticación por credencial revocable ligada a un negocio (`Authorization: Bearer <clave>` + `X-Tenant-Id`).
 * - Idempotencia obligatoria en escrituras (`Idempotency-Key`, resultado durable).
 * - Límite de tasa por credencial y auditoría sin PII.
 * - Operaciones prohibidas (`confirmarPago`, `editarPrecio`, `ajustarStock`, `aplicarDescuento`, reembolsos) → 404.
 */

class ErrorApiNegocio extends Error {
  constructor(
    public status: number,
    public codigo: CodigoErrorApiArm,
    mensaje: string,
    public detalles?: Record<string, unknown>,
  ) {
    super(mensaje);
  }
}

const sinTildes = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function filtrarProductos(catalogo: Producto[], texto?: string): Producto[] {
  const limpio = texto ? sinTildes(texto).trim() : "";
  if (!limpio) return catalogo;
  const tokens = limpio.split(/[^a-z0-9ñ]+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return catalogo;
  return catalogo
    .map((p) => {
      const textoProd = sinTildes(`${p.id} ${p.nombre} ${p.categoria} ${p.marca} ${p.descripcion}`);
      const aciertos = tokens.filter((t) => textoProd.includes(t)).length;
      return { p, aciertos };
    })
    .filter((x) => x.aciertos > 0)
    .sort((a, b) => b.aciertos - a.aciertos)
    .map((x) => x.p);
}

function respuestaError(status: number, codigo: CodigoErrorApiArm, error: string, detalles?: Record<string, unknown>, headers?: Record<string, string>) {
  return Response.json(
    detalles ? { codigo, error, detalles } : { codigo, error },
    { status, headers: { "cache-control": "no-store", ...headers } },
  );
}

function extraerBearer(req: Request): string {
  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return m ? m[1].trim() : "";
}

const ERRORES_COTIZACION = {
  invalida: [404, "cotizacion_invalida", "La cotización no existe para este cliente"],
  vencida: [409, "cotizacion_vencida", "La cotización venció: hay que cotizar de nuevo"],
  no_vigente: [409, "cotizacion_no_vigente", "La cotización ya fue usada o reemplazada"],
  cambiada: [409, "cotizacion_cambiada", "Cambiaron precio, stock o condiciones: hay que cotizar de nuevo y aceptar otra vez"],
} as const satisfies Record<string, readonly [number, CodigoErrorApiArm, string]>;

/** Traduce los rechazos de dominio comunes a errores de la API (se persisten como resultado idempotente). */
function errorDeDominio(e: unknown): never {
  if (e instanceof CotizacionRechazada) {
    const [status, codigo, mensaje] = ERRORES_COTIZACION[e.motivo];
    throw new ErrorApiNegocio(status, codigo, mensaje, e.detalles);
  }
  if (e instanceof StockInsuficiente) {
    throw new ErrorApiNegocio(409, "stock_insuficiente", "Sin stock suficiente para el producto solicitado", {
      productoId: e.productoId,
    });
  }
  if (e instanceof PedidoInvalido) {
    throw new ErrorApiNegocio(422, "pedido_invalido", e.errores.join(" "), { errores: e.errores });
  }
  throw e;
}

async function ejecutarOperacion(
  operacion: NombreOperacionApiV1,
  tenantId: string,
  datos: unknown,
  credencial: CredencialActiva,
): Promise<unknown> {
  switch (operacion) {
    case "buscarProductos": {
      const d = datos as { texto?: string };
      const [catalogo, slugTienda] = await Promise.all([
        leerCatalogo(tenantId, { soloVisibles: true }),
        leerSlugTiendaActiva(tenantId),
      ]);
      const filtrados = filtrarProductos(catalogo, d.texto);
      const enlaces = await enlacesPublicosDeProductos(tenantId, slugTienda, filtrados);
      const ofertasPorProd = await mejorOfertaPorProducto(tenantId, filtrados);
      return {
        productos: filtrados.map((p) => ({
          ...p,
          ...(enlaces.get(p.id) ?? { enlace: null, enlaceCategoria: null, foto: null }),
          oferta: ofertasPorProd.get(p.id) ?? null,
        })),
      };
    }

    case "cotizarCarrito": {
      const d = datos as Parameters<typeof cotizarCarritoDe>[1];
      const r = await cotizarCarritoDe(tenantId, d);
      if (!r.ok) {
        throw new ErrorApiNegocio(422, "pedido_invalido", r.errores.join(" "), { errores: r.errores });
      }
      return r;
    }

    case "crearPedido": {
      // ARM #5: con la credencial en modo estricto, solo se compra aceptando una cotización persistida.
      if (credencial.exigirCotizacion) {
        throw new ErrorApiNegocio(422, "cotizacion_requerida", "Para crear el pedido hay que confirmar una cotización vigente");
      }
      const d = datos as Parameters<typeof crearPedidoDe>[1] & { nombreCliente?: string | null };
      try {
        const pedido = await crearPedidoDe(tenantId, d);
        // El nombre que dio el cliente queda en su ficha: así el pedido ya no sale «sin nombre».
        if (d.nombreCliente && d.resourceId) await guardarNombreCliente(tenantId, d.resourceId, d.nombreCliente);
        return pedido;
      } catch (e) {
        errorDeDominio(e);
      }
    }

    case "emitirCotizacion": {
      const d = datos as Parameters<typeof emitirCotizacion>[1];
      try {
        return await emitirCotizacion(tenantId, d);
      } catch (e) {
        errorDeDominio(e);
      }
    }

    case "confirmarCotizacion": {
      const d = datos as Parameters<typeof confirmarCotizacion>[1];
      try {
        return await confirmarCotizacion(tenantId, d);
      } catch (e) {
        errorDeDominio(e);
      }
    }

    case "estadoDePedido": {
      const d = datos as { resourceId: string; codigo?: string | null };
      const pedidos = await estadoDePedidosCliente(tenantId, d.resourceId, d.codigo ?? null);
      if (d.codigo && pedidos.length === 0) {
        throw new ErrorApiNegocio(404, "pedido_no_existe", "No se encontró el pedido para este cliente");
      }
      return { pedidos };
    }

    case "registrarComprobante": {
      const d = datos as {
        resourceId: string;
        imagenBase64: string;
        pedidoCodigo?: string | null;
        concepto?: "pedido" | "envio" | null;
        datosLeidos?: {
          montoBs?: number | null;
          fechaOperacion?: string | null;
          nroOperacion?: string | null;
          destinatario?: string | null;
        } | null;
      };
      let mime: string;
      const bytes = Buffer.from(d.imagenBase64, "base64");
      try {
        mime = validarImagenPrivada(tenantId, bytes);
      } catch (e) {
        if (e instanceof ImagenInvalida) {
          throw new ErrorApiNegocio(400, "imagen_invalida", e.message);
        }
        throw e;
      }
      const r = await registrarComprobante(tenantId, {
        resourceId: d.resourceId,
        imagenRef: "db:comprobante",
        imagenMime: mime,
        imagenBytes: bytes,
        extraido: d.datosLeidos ?? null,
        pedidoCodigo: d.pedidoCodigo ?? null,
        concepto: d.concepto ?? null,
      });
      if (!r.ok) {
        if (r.motivo === "ambiguo") {
          throw new ErrorApiNegocio(
            409,
            "comprobante_ambiguo",
            "Hay más de un pago pendiente para este cliente; indica el código de pedido y el concepto",
            { candidatos: r.candidatos },
          );
        }
        if (r.motivo === "sin_pedido") {
          throw new ErrorApiNegocio(404, "sin_pedido_por_pagar", "El cliente no tiene un pedido pendiente de pago");
        }
        throw new ErrorApiNegocio(429, "demasiados_comprobantes", "Se alcanzó el máximo de comprobantes para este pedido");
      }
      return { ...r, estado: "por_validar" as const };
    }

    case "cancelarPedido": {
      const d = datos as { resourceId: string; codigo: string };
      const r = await cancelarPedido(tenantId, {
        codigo: d.codigo,
        resourceId: d.resourceId,
        motivo: "Solicitado por el cliente",
        usuario: `cliente:${d.resourceId}`,
      });
      if (!r.ok) {
        const mapa: Record<string, { status: number; codigo: CodigoErrorApiArm }> = {
          no_existe: { status: 404, codigo: "pedido_no_existe" },
          ya_pagado: { status: 409, codigo: "ya_pagado" },
          ya_despachado: { status: 409, codigo: "ya_despachado" },
          ya_cancelado: { status: 409, codigo: "ya_cancelado" },
        };
        const err = mapa[r.motivo] ?? { status: 422, codigo: "pedido_no_elegible" as const };
        throw new ErrorApiNegocio(err.status, err.codigo, r.mensaje, { requierePersona: r.requierePersona });
      }
      return r;
    }

    case "modificarPedido": {
      const d = datos as Parameters<typeof modificarPedido>[1];
      const r = await modificarPedido(tenantId, d);
      if (!r.ok) {
        const mapa: Record<typeof r.motivo, { status: number; codigo: CodigoErrorApiArm }> = {
          no_existe: { status: 404, codigo: "pedido_no_existe" },
          ya_cancelado: { status: 409, codigo: "ya_cancelado" },
          ya_pagado: { status: 409, codigo: "ya_pagado" },
          pago_en_revision: { status: 409, codigo: "pago_en_revision" },
          ya_despachado: { status: 409, codigo: "ya_despachado" },
          stock_insuficiente: { status: 409, codigo: "stock_insuficiente" },
          pedido_invalido: { status: 422, codigo: "pedido_invalido" },
        };
        const err = mapa[r.motivo];
        throw new ErrorApiNegocio(err.status, err.codigo, r.mensaje, {
          requierePersona: r.requierePersona,
          ...(r.productoId ? { productoId: r.productoId } : {}),
          ...(r.disponibles !== undefined ? { disponibles: r.disponibles } : {}),
          ...(r.errores ? { errores: r.errores } : {}),
        });
      }
      return r;
    }

    case "solicitarDevolucion": {
      const d = datos as Parameters<typeof solicitarDevolucion>[1];
      const r = await solicitarDevolucion(tenantId, d);
      if (!r.ok) {
        const mapa: Record<string, { status: number; codigo: CodigoErrorApiArm }> = {
          pedido_no_existe: { status: 404, codigo: "pedido_no_existe" },
          pedido_no_elegible: { status: 422, codigo: "pedido_no_elegible" },
          items_invalidos: { status: 422, codigo: "items_invalidos" },
          cantidad_excedida: { status: 422, codigo: "cantidad_excedida" },
        };
        const err = mapa[r.motivo] ?? { status: 422, codigo: "pedido_no_elegible" as const };
        throw new ErrorApiNegocio(err.status, err.codigo, r.mensaje);
      }
      return r;
    }

    case "registrarDatosDelivery": {
      const d = datos as { resourceId: string; texto: string; pedidoCodigo?: string | null };
      const r = await registrarDatosDelivery(tenantId, {
        resourceId: d.resourceId,
        texto: d.texto,
        pedidoCodigo: d.pedidoCodigo ?? null,
      });
      if (!r.ok) {
        const mapa: Record<string, { status: number; codigo: CodigoErrorApiArm; mensaje: string }> = {
          sin_pedido_pagado: { status: 404, codigo: "sin_pedido_pagado", mensaje: "No hay un pedido de delivery pagado pendiente de datos" },
          ya_cotizado: { status: 409, codigo: "ya_cotizado", mensaje: "El envío de este pedido ya fue cotizado" },
          sin_datos: { status: 422, codigo: "sin_datos", mensaje: "No se encontraron datos de dirección, ubicación o teléfono" },
        };
        const err = mapa[r.motivo];
        throw new ErrorApiNegocio(err.status, err.codigo, err.mensaje);
      }
      return r;
    }

    case "elegirPagoEnvio": {
      const d = datos as { resourceId: string; modalidad: "directo" | "tienda"; pedidoCodigo?: string | null };
      const r = await elegirPagoEnvio(tenantId, {
        resourceId: d.resourceId,
        modalidad: d.modalidad,
        pedidoCodigo: d.pedidoCodigo ?? null,
      });
      if (!r.ok) {
        const mapa: Record<string, { status: number; codigo: CodigoErrorApiArm; mensaje: string }> = {
          sin_cotizacion: { status: 404, codigo: "sin_cotizacion", mensaje: "No hay una cotización de envío para este pedido" },
          no_cotizada: { status: 409, codigo: "no_cotizada", mensaje: "El envío todavía no tiene una cotización vigente para elegir pago" },
        };
        const err = mapa[r.motivo];
        throw new ErrorApiNegocio(err.status, err.codigo, err.mensaje);
      }
      return r;
    }

    case "pasarARecojo": {
      const d = datos as { resourceId: string; pedidoCodigo?: string | null };
      const r = await pasarARecojo(tenantId, {
        resourceId: d.resourceId,
        pedidoCodigo: d.pedidoCodigo ?? null,
        usuario: `cliente:${d.resourceId}`,
        origen: "cliente",
      });
      if (!r.ok) {
        const mapa: Record<typeof r.motivo, { status: number; codigo: CodigoErrorApiArm }> = {
          no_existe: { status: 404, codigo: "pedido_no_existe" },
          no_es_delivery: { status: 409, codigo: "no_es_delivery" },
          ya_pedido: { status: 409, codigo: "ya_pedido" },
          requiere_persona: { status: 409, codigo: "requiere_persona" },
        };
        const err = mapa[r.motivo];
        throw new ErrorApiNegocio(err.status, err.codigo, r.mensaje, {
          ...(r.motivo === "requiere_persona" ? { requierePersona: true, tareaId: r.tareaId } : {}),
        });
      }
      return r;
    }

    case "consultarPoliticas": {
      const d = datos as { texto: string; k?: number };
      const hallazgos = await buscarConocimiento(tenantId, d.texto, d.k ?? 3);
      return { hallazgos };
    }

    case "consultarOfertas": {
      const d = datos as { texto?: string; productoIds?: string[] };
      const ofertas = await buscarOfertas(tenantId, d);
      return { ofertas };
    }

    case "informacionNegocio": {
      return cargarInformacionNegocio(tenantId);
    }

    case "pedirPersona": {
      const d = datos as { resourceId: string; resumen: string; detalle?: string | null; pedidoCodigo?: string | null };
      return crearTareaAtencionCliente(tenantId, d);
    }

    case "avisarConversacion": {
      const d = datos as EntradaAvisoConversacion;
      return avisarConversacion(tenantId, d);
    }
  }
}

export async function manejarOperacionApiV1(req: Request, operacion: string): Promise<Response> {
  const inicioMs = Date.now();

  // 1. Tenant obligatorio en X-Tenant-Id (nunca del cuerpo)
  const tenantRaw = req.headers.get("x-tenant-id")?.trim() ?? "";
  const tenantParsed = TenantIdSchema.safeParse(tenantRaw);
  if (!tenantParsed.success) {
    return respuestaError(400, "tenant_invalido", "Encabezado X-Tenant-Id faltante o inválido");
  }
  const tenantId = tenantParsed.data;

  // 2. Autenticación por credencial ligada al negocio
  const token = extraerBearer(req);
  const auth = await autenticarCredencialApi(token, tenantId);
  if (!auth.ok) {
    return auth.motivo === "credencial_no_corresponde"
      ? respuestaError(403, "credencial_no_corresponde", "La credencial no pertenece al negocio indicado en X-Tenant-Id")
      : respuestaError(401, "no_autorizado", "Credencial de servicio inválida o revocada");
  }
  const { credencial } = auth;

  const auditar = async (statusHttp: number, codigoError?: string | null, idempotenteRepetido = false) => {
    await registrarAuditoriaApi(tenantId, {
      credencialId: credencial.id,
      prefijo: credencial.prefijo,
      operacion,
      statusHttp,
      codigoError: codigoError ?? null,
      idempotenteRepetido,
      duracionMs: Date.now() - inicioMs,
    });
  };

  // 3. Límite de tasa por credencial
  const tasa = consumirLimiteTasa(credencial.id, credencial.limitePorMinuto);
  if (!tasa.permitido) {
    await auditar(429, "limite_tasa_excedido");
    return respuestaError(
      429,
      "limite_tasa_excedido",
      "Se excedió el límite de llamadas por minuto para esta credencial",
      { reintentarEnSeg: tasa.reintentarEnSeg },
      { "retry-after": String(tasa.reintentarEnSeg) },
    );
  }

  // 4. Operación permitida (cualquier operación prohibida o desconocida → 404)
  if (!Object.hasOwn(OPERACIONES_API_V1, operacion)) {
    await auditar(404, "operacion_no_encontrada");
    return respuestaError(404, "operacion_no_encontrada", "Operación no disponible en la API v1");
  }
  const opNombre = operacion as NombreOperacionApiV1;
  const def = OPERACIONES_API_V1[opNombre];

  // 5. Parseo y validación de cuerpo JSON (cualquier `tenantId` en el cuerpo es descartado por Zod)
  let cuerpo: unknown = {};
  const texto = await req.text();
  if (texto.trim().length > 0) {
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      await auditar(400, "json_invalido");
      return respuestaError(400, "json_invalido", "Cuerpo JSON inválido");
    }
    if (cuerpo === null || typeof cuerpo !== "object" || Array.isArray(cuerpo)) {
      await auditar(400, "entrada_invalida");
      return respuestaError(400, "entrada_invalida", "El cuerpo debe ser un objeto JSON");
    }
  }

  const validado = def.entrada.safeParse(cuerpo);
  if (!validado.success) {
    await auditar(400, "entrada_invalida");
    return respuestaError(400, "entrada_invalida", "Datos de entrada inválidos");
  }

  // 6. Idempotencia obligatoria en escrituras.
  const clave = req.headers.get("idempotency-key")?.trim() ?? "";
  if (def.escritura && (!clave || clave.length > 128)) {
    await auditar(400, "idempotency_key_requerida");
    return respuestaError(400, "idempotency_key_requerida", "Las operaciones de escritura requieren el encabezado Idempotency-Key");
  }

  // Los errores de dominio se persisten como resultado terminal, pero los
  // efectos parciales del negocio se revierten en el savepoint. Un error
  // inesperado propaga y revierte también la reserva y el resultado.
  const ejecutar = async (): Promise<{ statusHttp: number; respuesta: unknown }> => {
    try {
      const resultado = def.escritura
        ? await transaccionApi(() => ejecutarOperacion(opNombre, tenantId, validado.data, credencial))
        : await ejecutarOperacion(opNombre, tenantId, validado.data, credencial);
      return { statusHttp: 200, respuesta: resultado ?? null };
    } catch (e) {
      if (!(e instanceof ErrorApiNegocio)) throw e;
      const respuesta = e.detalles
        ? { codigo: e.codigo, error: e.message, detalles: e.detalles }
        : { codigo: e.codigo, error: e.message };
      return { statusHttp: e.status, respuesta };
    }
  };

  try {
    let resultado: { statusHttp: number; respuesta: unknown };
    let replay = false;
    if (def.escritura) {
      const idem = await ejecutarIdempotente(tenantId, clave, opNombre, hashParametros(validado.data), ejecutar);
      if (idem.estado === "conflicto_parametros") {
        await auditar(422, "idempotency_conflicto_parametros");
        return respuestaError(422, "idempotency_conflicto_parametros", "La clave de idempotencia ya fue usada con parámetros distintos");
      }
      if (idem.estado === "en_curso") {
        await auditar(409, "idempotency_en_curso");
        return respuestaError(409, "idempotency_en_curso", idem.requiereReconciliacion
          ? "Resultado histórico incierto: requiere conciliación autorizada; no reejecutar con otra clave"
          : "Ya existe una operación en curso con esta Idempotency-Key",
          { requiereReconciliacion: idem.requiereReconciliacion },
          idem.requiereReconciliacion ? undefined : { "retry-after": "1" });
      }
      resultado = idem;
      replay = idem.estado === "repetido";
    } else {
      resultado = await ejecutar();
    }

    // Auditoría HTTP después de commit. Si falla, el cliente puede repetir
    // con la misma clave; jamás borrar el resultado comercial confirmado.
    const codigoError = resultado.statusHttp >= 400 && resultado.respuesta &&
      typeof resultado.respuesta === "object" && "codigo" in resultado.respuesta
      ? String(resultado.respuesta.codigo) : null;
    await auditar(resultado.statusHttp, codigoError, replay);
    return Response.json(resultado.respuesta, {
      status: resultado.statusHttp,
      headers: { "cache-control": "no-store", ...(replay ? { "x-idempotency-replay": "true" } : {}) },
    });
  } catch {
    // El commit puede haber ocurrido aun si se perdió la conexión. No se
    // intenta borrar ni recalificar la clave en ningún caso.
    try { await auditar(500, "error_interno"); } catch { /* no ocultar el 500 ni reejecutar */ }
    return respuestaError(500, "error_interno", "Error interno del servidor");
  }
}
