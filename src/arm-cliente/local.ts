import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db";
import { StockInsuficiente, hayControlDeStock, redondear, type ArmClient, type Cotizacion } from "../contrato";
import { agendarCita, contextoAgenda, disponibilidadDelDia, fechaValida, proximasDisponibilidades } from "../mastra/agenda";
import { buscarProductos as buscarEnCatalogo } from "../mastra/busqueda";
import { registrarDatosDelCliente } from "../mastra/clientes";
import { procesarImagenDePago } from "../mastra/comprobantes";
import { buscarConocimiento, contextoPoliticas } from "../mastra/conocimiento";
import { abrirEscalamiento, escalamientoAbierto, guardarPedido, leerCatalogo, leerTarifas, pedidosSinPagarDe } from "../mastra/datos";
import { contextoEstadoPedido, pedidosDeCliente, responderEstadoPedidoDirecto } from "../mastra/estado-pedido";
import { liberarReservasSiHaceFalta } from "../mastra/inventario";
import { cargarNegocio } from "../mastra/negocio";
import { pedidoPorPagarDe } from "../mastra/pagos";
import { buscarZona } from "../mastra/zonas";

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

    async buscarProductos(ctx, entrada) {
      const catalogo = await leerCatalogo(ctx.tenantId);
      const texto = entrada?.texto?.trim();
      if (!texto) return catalogo;
      const negocio = await cargarNegocio(ctx.tenantId);
      // La búsqueda devuelve una vista resumida: se devuelven los productos completos, en el mismo orden de relevancia.
      const porId = new Map(catalogo.map((p) => [p.id, p]));
      return buscarEnCatalogo(catalogo, texto, negocio.sinonimos ?? {}).flatMap((e) => porId.get(e.id) ?? []);
    },

    async cotizarCarrito(ctx, entrada): Promise<Cotizacion> {
      const [catalogo, tarifas] = await Promise.all([leerCatalogo(ctx.tenantId), leerTarifas(ctx.tenantId)]);
      const errores: string[] = [];
      let subtotal = 0;
      for (const it of entrada.items) {
        const p = catalogo.find((x) => x.id.toLowerCase() === it.productoId.trim().toLowerCase());
        if (!p) {
          errores.push(`El id "${it.productoId}" no existe en el catálogo.`);
          continue;
        }
        if (p.stock <= 0) {
          errores.push(`"${p.nombre}" no tiene stock.`);
          continue;
        }
        if (it.cantidad > p.stock && hayControlDeStock(p.stock)) {
          errores.push(`De "${p.nombre}" solo hay ${p.stock} unidades y se pidieron ${it.cantidad}.`);
          continue;
        }
        subtotal += redondear(p.precio_bs * it.cantidad);
      }
      let envio = 0;
      let zona: string | null = null;
      if (entrada.entrega === "delivery") {
        const z = entrada.zona ? buscarZona(tarifas.zonas, entrada.zona) : undefined;
        if (!z) errores.push(`Para delivery se necesita una zona válida. Zonas: ${tarifas.zonas.map((x) => x.nombre).join(", ")}.`);
        else {
          envio = z.costo_bs;
          zona = z.nombre;
        }
      }
      if (errores.length) return { ok: false, errores };
      const sub = redondear(subtotal);
      return { ok: true, subtotal_bs: sub, envio_bs: envio, total_bs: redondear(sub + envio), zona, moneda: tarifas.moneda, envioPorCotizar: false };
    },

    crearPedido: (ctx, entrada) => guardarPedido(ctx.tenantId, entrada),

    estadoPedido: (ctx, entrada) => pedidosDeCliente(ctx.tenantId, entrada.resourceId, entrada.codigo ?? null),

    registrarComprobante: (ctx, entrada) =>
      procesarImagenDePago({ tenantId: ctx.tenantId, resourceId: entrada.resourceId, bytes: entrada.bytes, extraer: entrada.extraer }),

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

    // ---------- Apoyos de F0 (lecturas y mantenimiento que Nova ya hacía) ----------
    obtenerTarifas: (ctx) => leerTarifas(ctx.tenantId),
    pedidosSinPagar: (ctx, entrada) => pedidosSinPagarDe(ctx.tenantId, entrada.resourceId),
    hayPedidoPorPagar: async (ctx, entrada) => !!(await pedidoPorPagarDe(ctx.tenantId, entrada.resourceId)),

    async ultimoPedidoEnRevision(ctx, entrada) {
      const [fila] = await db
        .select({ creado: schema.pedidos.creado })
        .from(schema.pedidos)
        .where(and(eq(schema.pedidos.tenantId, ctx.tenantId), eq(schema.pedidos.resourceId, entrada.resourceId), inArray(schema.pedidos.estado, ["por_validar", "pagado"])))
        .orderBy(desc(schema.pedidos.numero))
        .limit(1);
      return fila ?? null;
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
