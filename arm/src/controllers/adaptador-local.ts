import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../models/db";
import { StockInsuficiente, type ArmClient } from "@nova/contrato";
import { agendarCita, contextoAgenda, disponibilidadDelDia, fechaValida, proximasDisponibilidades } from "../models/agenda";
import { buscarProductos as buscarEnCatalogo } from "@nova/comun/busqueda";
import { registrarDatosDelCliente } from "../models/clientes";
import { procesarImagenDePago } from "../models/comprobantes";
import { buscarConocimiento, contextoPoliticas } from "../models/conocimiento";
import { abrirEscalamiento, escalamientoAbierto, leerCatalogo, leerTarifas, pedidosSinPagarDe } from "../models/datos";
import { contextoEstadoPedido, pedidosDeCliente, responderEstadoPedidoDirecto } from "../models/estado-pedido";
import { horasDeReserva, liberarReservasSiHaceFalta } from "../models/inventario";
import { cargarNegocio } from "../models/negocio";
import { pedidoPorPagarDe } from "../models/pagos";
import { cancelarPedido, cotizarCarritoDe, crearPedidoDe } from "../models/pedidos";
import { solicitarDevolucion } from "../models/postventa";
import { leerQrPago, listarNegociosDisponibles } from "../models/negocio";
import { registrarCliente } from "../models/clientes";
import { elegirPagoEnvio, registrarDatosDelivery } from "../models/cotizaciones";

/**
 * ADAPTADOR LOCAL de ArmClient (F0): implementa el contrato en el mismo proceso, delegando en las funciones actuales
 * del dominio del negocio (datos.ts, negocio.ts, agenda.ts...). NO tiene lógica de dominio propia: solo envuelve.
 * Es el ÚNICO lugar del lado Nova autorizado a tocar `db/`, `drizzle-orm` y `datos.ts` (lo vigila scripts/prueba-frontera.ts).
 * En F1 se reemplaza por un cliente HTTP que habla con la API del ARM.
 */
export function crearArmClienteLocal(): ArmClient {
  return {
    // ---------- Contrato (sección 7) ----------
    obtenerNegocio: (ctx) => cargarNegocio(ctx.tenantId),
    obtenerQrPago: (ctx) => leerQrPago(ctx.tenantId),

    async buscarProductos(ctx, entrada) {
      const catalogo = await leerCatalogo(ctx.tenantId);
      const texto = entrada?.texto?.trim();
      if (!texto) return catalogo;
      const negocio = await cargarNegocio(ctx.tenantId);
      // La búsqueda devuelve una vista resumida: se devuelven los productos completos, en el mismo orden de relevancia.
      const porId = new Map(catalogo.map((p) => [p.id, p]));
      return buscarEnCatalogo(catalogo, texto, negocio.sinonimos ?? {}).flatMap((e) => porId.get(e.id) ?? []);
    },

    cotizarCarrito: (ctx, entrada) => cotizarCarritoDe(ctx.tenantId, entrada),

    crearPedido: (ctx, entrada) => crearPedidoDe(ctx.tenantId, entrada),

    estadoPedido: (ctx, entrada) => pedidosDeCliente(ctx.tenantId, entrada.resourceId, entrada.codigo ?? null),

    registrarComprobante: (ctx, entrada) =>
      procesarImagenDePago({ tenantId: ctx.tenantId, resourceId: entrada.resourceId, bytes: entrada.bytes, datosLeidos: entrada.datosLeidos }),

    consultarPoliticas: (ctx, entrada) => buscarConocimiento(ctx.tenantId, entrada.texto, entrada.k),

    async agendaDisponible(ctx, entrada) {
      if (entrada?.fecha) {
        return { tipo: "dia", fecha: entrada.fecha, horas: fechaValida(entrada.fecha) ? await disponibilidadDelDia(ctx.tenantId, entrada.fecha) : [] };
      }
      return { tipo: "proximas", proximas: await proximasDisponibilidades(ctx.tenantId, entrada?.max ?? 3) };
    },

    reservarCita: (ctx, entrada) => agendarCita(ctx.tenantId, entrada),

    guardarDatoCliente: (ctx, entrada) => registrarDatosDelCliente(ctx.tenantId, entrada.resourceId, entrada.texto),

    async crearTareaHumana(ctx, entrada) {
      const { escalamiento, yaAbierto } = await abrirEscalamiento(ctx.tenantId, entrada);
      return { tarea: escalamiento, yaAbierta: yaAbierto };
    },

    solicitarDevolucion: (ctx, entrada) =>
      solicitarDevolucion(ctx.tenantId, {
        pedidoCodigo: entrada.pedidoCodigo,
        resourceId: entrada.resourceId,
        motivo: entrada.motivo,
        items: entrada.items,
      }),

    registrarCliente: (ctx, entrada) => registrarCliente(ctx.tenantId, entrada),
    listarNegociosDisponibles: () => listarNegociosDisponibles(),
    registrarDatosDelivery: (ctx, entrada) => registrarDatosDelivery(ctx.tenantId, { resourceId: entrada.resourceId, texto: entrada.texto, pedidoCodigo: entrada.pedidoCodigo }),
    elegirPagoEnvio: (ctx, entrada) => elegirPagoEnvio(ctx.tenantId, { resourceId: entrada.resourceId, modalidad: entrada.modalidad, pedidoCodigo: entrada.pedidoCodigo }),

    // El cliente (resourceId lo fija el servidor) solo SOLICITA: el ARM aplica las reglas y nunca cancela un pedido pagado.
    cancelarPedido: (ctx, entrada) =>
      cancelarPedido(ctx.tenantId, { codigo: entrada.codigo, resourceId: entrada.resourceId, motivo: "Cancelado por el cliente", usuario: "cliente" }),

    // ---------- Apoyos de F0 (lecturas y mantenimiento que Nova ya hacía) ----------
    obtenerTarifas: async (ctx) => ({ ...(await leerTarifas(ctx.tenantId)), reservaHoras: horasDeReserva() }),
    pedidosSinPagar: (ctx, entrada) => pedidosSinPagarDe(ctx.tenantId, entrada.resourceId),
    hayPedidoPorPagar: async (ctx, entrada) => !!(await pedidoPorPagarDe(ctx.tenantId, entrada.resourceId)),

    async ultimoPedidoEnRevision(ctx, entrada) {
      const [fila] = await db
        .select({ creado: schema.pedidos.creado })
        .from(schema.pedidos)
        .where(and(eq(schema.pedidos.tenantId, ctx.tenantId), eq(schema.pedidos.resourceId, entrada.resourceId), inArray(schema.pedidos.estado, ["por_validar", "pagado"])))
        .orderBy(desc(schema.pedidos.numero))
        .limit(1);
      return fila ? { creado: fila.creado.toISOString() } : null;
    },

    tareaHumanaAbierta: (ctx, entrada) => escalamientoAbierto(ctx.tenantId, entrada.resourceId),
    contextoPoliticas: (ctx, entrada) => contextoPoliticas(ctx.tenantId, entrada.texto),
    contextoEstadoPedido: (ctx, entrada) => contextoEstadoPedido(ctx.tenantId, entrada.resourceId, entrada.texto),
    respuestaEstadoPedido: (ctx, entrada) => responderEstadoPedidoDirecto(ctx.tenantId, entrada.resourceId, entrada.texto),
    contextoAgenda: (ctx, entrada) => contextoAgenda(ctx.tenantId, entrada.resourceId, entrada.texto),
    liberarReservasVencidas: (ctx) => liberarReservasSiHaceFalta(ctx.tenantId),

    async registrarIntentoInyeccion(ctx, entrada) {
      try {
        await db.insert(schema.auditoria).values({ tenantId: ctx.tenantId, quien: "sistema", accion: "intento_inyeccion", entidad: "cliente", entidadId: entrada.resourceId.slice(0, 80) });
      } catch {
        /* la marca nunca bloquea la conversación */
      }
    },
  };
}

export { StockInsuficiente };
