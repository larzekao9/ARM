import {
  OPERACIONES_API_V1,
  PedidoInvalido,
  StockInsuficiente,
  TenantIdSchema,
  type CodigoErrorApiArm,
  type NombreOperacionApiV1,
  type Producto,
} from "@nova/contrato";
import { ImagenInvalida, guardarImagenPrivada } from "@/models/almacen";
import {
  abortarIdempotencia,
  autenticarCredencialApi,
  completarIdempotencia,
  consumirLimiteTasa,
  crearTareaAtencionCliente,
  hashParametros,
  iniciarIdempotencia,
  registrarAuditoriaApi,
} from "@/models/api-arm";
import { buscarConocimiento } from "@/models/conocimiento";
import { leerCatalogo } from "@/models/datos";
import { cargarInformacionNegocio } from "@/models/negocio";
import { registrarComprobante } from "@/models/pagos";
import {
  cancelarPedido,
  cotizarCarritoDe,
  crearPedidoDe,
  elegirPagoEnvio,
  estadoDePedidosCliente,
  registrarDatosDelivery,
  solicitarDevolucion,
} from "@/models/pedidos";

/**
 * Controlador de la API HTTP v1 del ARM (`/api/arm/v1/<operacion>`).
 * - Autenticación por credencial revocable ligada a un negocio (`Authorization: Bearer <clave>` + `X-Tenant-Id`).
 * - Idempotencia obligatoria en escrituras (`Idempotency-Key`, retención 24 h).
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

async function ejecutarOperacion(
  operacion: NombreOperacionApiV1,
  tenantId: string,
  datos: unknown,
): Promise<unknown> {
  switch (operacion) {
    case "buscarProductos": {
      const d = datos as { texto?: string };
      const catalogo = await leerCatalogo(tenantId, { soloVisibles: true });
      return { productos: filtrarProductos(catalogo, d.texto) };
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
      const d = datos as Parameters<typeof crearPedidoDe>[1];
      try {
        return await crearPedidoDe(tenantId, d);
      } catch (e) {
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
        datosLeidos?: {
          montoBs?: number | null;
          fechaOperacion?: string | null;
          nroOperacion?: string | null;
          destinatario?: string | null;
        } | null;
      };
      let img: { ref: string; mime: string };
      try {
        const bytes = Buffer.from(d.imagenBase64, "base64");
        img = guardarImagenPrivada(tenantId, bytes);
      } catch (e) {
        if (e instanceof ImagenInvalida) {
          throw new ErrorApiNegocio(400, "imagen_invalida", e.message);
        }
        throw e;
      }
      const r = await registrarComprobante(tenantId, {
        resourceId: d.resourceId,
        imagenRef: img.ref,
        imagenMime: img.mime,
        extraido: d.datosLeidos ?? null,
      });
      if (!r.ok) {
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

    case "consultarPoliticas": {
      const d = datos as { texto: string; k?: number };
      const hallazgos = await buscarConocimiento(tenantId, d.texto, d.k ?? 3);
      return { hallazgos };
    }

    case "informacionNegocio": {
      return cargarInformacionNegocio(tenantId);
    }

    case "pedirPersona": {
      const d = datos as { resourceId: string; resumen: string; detalle?: string | null; pedidoCodigo?: string | null };
      return crearTareaAtencionCliente(tenantId, d);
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

  // 6. Idempotencia obligatoria en escrituras (`Idempotency-Key`)
  let claveIdem: string | null = null;
  if (def.escritura) {
    const rawKey = req.headers.get("idempotency-key")?.trim() ?? "";
    if (!rawKey || rawKey.length > 128) {
      await auditar(400, "idempotency_key_requerida");
      return respuestaError(400, "idempotency_key_requerida", "Las operaciones de escritura requieren el encabezado Idempotency-Key");
    }
    claveIdem = rawKey;
    const hash = hashParametros(validado.data);
    const inicio = await iniciarIdempotencia(tenantId, claveIdem, opNombre, hash);
    if (inicio.estado === "conflicto_parametros") {
      await auditar(422, "idempotency_conflicto_parametros");
      return respuestaError(
        422,
        "idempotency_conflicto_parametros",
        "La clave de idempotencia ya fue usada con parámetros distintos",
      );
    }
    if (inicio.estado === "en_curso") {
      await auditar(409, "idempotency_en_curso");
      return respuestaError(409, "idempotency_en_curso", "Ya existe una operación en curso con esta Idempotency-Key");
    }
    if (inicio.estado === "repetido") {
      const codigoGuardado =
        inicio.respuesta && typeof inicio.respuesta === "object" && "codigo" in inicio.respuesta
          ? String((inicio.respuesta as { codigo: unknown }).codigo)
          : null;
      await auditar(inicio.statusHttp, codigoGuardado, true);
      return Response.json(inicio.respuesta, {
        status: inicio.statusHttp,
        headers: { "cache-control": "no-store", "x-idempotency-replay": "true" },
      });
    }
  }

  // 7. Ejecución
  try {
    const resultado = await ejecutarOperacion(opNombre, tenantId, validado.data);
    const cuerpoRespuesta = resultado === undefined ? null : resultado;
    if (claveIdem) {
      await completarIdempotencia(tenantId, claveIdem, opNombre, 200, cuerpoRespuesta);
    }
    await auditar(200, null);
    return Response.json(cuerpoRespuesta, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (e) {
    if (e instanceof ErrorApiNegocio) {
      const cuerpoError = e.detalles
        ? { codigo: e.codigo, error: e.message, detalles: e.detalles }
        : { codigo: e.codigo, error: e.message };
      if (claveIdem) {
        await completarIdempotencia(tenantId, claveIdem, opNombre, e.status, cuerpoError);
      }
      await auditar(e.status, e.codigo);
      return Response.json(cuerpoError, {
        status: e.status,
        headers: { "cache-control": "no-store" },
      });
    }
    if (claveIdem) {
      await abortarIdempotencia(tenantId, claveIdem, opNombre);
    }
    await auditar(500, "error_interno");
    return respuestaError(500, "error_interno", "Error interno del servidor");
  }
}
