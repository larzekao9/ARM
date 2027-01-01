import { localEnPantalla } from "@/controllers/local";
import { cache } from "react";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import { db, schema } from "@/models/db";
import { fotosDeProductos } from "@/models/catalogo";
import { saludAvisos } from "@/models/eventos-salida";
import { siguientePaso, ultimosCostosEnvio, type Paso } from "@/models/pedidos";
import { resumenValidacionComprobante } from "@/controllers/validacion-comprobante";

export type ItemHoy = {
  productoId: string;
  nombre: string;
  cantidad: number;
  fotoUrl: string | null;
};

export type ComprobanteHoy = {
  id: number;
  concepto: string;
  montoBs: number | null;
  esperadoBs: number;
  fechaOperacion: string | null;
  nroOperacion: string | null;
  destinatario: string | null;
  alerta?: string;
  operacionRepetida: boolean;
};

export type CotizacionHoy = {
  estado: string;
  direccion: string | null;
  ubicacion: string | null;
  telefono: string | null;
  nota: string | null;
  transportista: string | null;
  costoClienteBs: number | null;
  modalidadPago: string | null;
};

export type DevolucionHoy = {
  id: number;
  estado: "solicitada" | "aprobada";
  motivo: string;
  montoBs: number;
  items: string[];
};

export type EnvioAbiertoHoy = {
  id: number;
  transportista: string;
  nroGuia: string | null;
};

export type PedidoHoyCrudo = {
  codigo: string;
  numero: number;
  creado: Date;
  cliente: string;
  resourceId: string | null;
  pedidoEstado: string;
  pagoEstado: string;
  entregaEstado: string;
  tipoEntrega: string;
  direccion: string | null;
  subtotalBs: number;
  totalBs: number;
  items: ItemHoy[];
  comprobante: ComprobanteHoy | null;
  comprobantesPorValidar: number;
  cotizacion: CotizacionHoy | null;
  devolucion: DevolucionHoy | null;
  envioAbierto: EnvioAbiertoHoy | null;
  enviosAbiertos: number;
  pendienteDevolverBs?: number;
};

export type TarjetaHoy = PedidoHoyCrudo & { paso: Paso };

export type AtencionHoy = {
  id: number;
  resumen: string;
  detalle: string | null;
  resourceId: string;
  pedidoCodigo: string | null;
  creado: Date;
  atendidoPor: string | null;
};

export type TareaDevolucionHoy = {
  id: number;
  resumen: string;
  detalle: string | null;
  resourceId: string;
  pedidoCodigo: string | null;
  creado: Date;
};

const PRIORIDAD_PASO: Record<string, number> = {
  validar_pago: 1,
  devolver_dinero: 2,
  revisar_devolucion: 3,
  recibir_devolucion: 3,
  cotizar_envio: 4,
  pedir_delivery: 5,
  preparar: 6,
  cancelar_reembolsado: 6,
  lista_para_recoger: 6,
  marcar_salida: 6,
  entregar: 6,
  confirmar_envio: 6,
  revisar: 7,
};

/**
 * Función pura: garantiza una sola tarjeta por pedido, calcula su siguiente paso
 * y separa «Le toca a usted» (ordenado por prioridad y antigüedad) de «Esperando al cliente».
 */
export function agruparHoy(pedidos: PedidoHoyCrudo[]): {
  leToca: TarjetaHoy[];
  esperaCliente: TarjetaHoy[];
} {
  const vistos = new Set<string>();
  const leToca: TarjetaHoy[] = [];
  const esperaCliente: TarjetaHoy[] = [];

  for (const p of pedidos) {
    if (vistos.has(p.codigo)) continue;
    vistos.add(p.codigo);

    const paso = siguientePaso({
      pedidoEstado: p.pedidoEstado,
      pagoEstado: p.pagoEstado,
      entregaEstado: p.entregaEstado,
      tipoEntrega: p.tipoEntrega,
      cotizacion: p.cotizacion?.estado ?? null,
      comprobantesPorValidar: p.comprobantesPorValidar,
      devolucion: p.devolucion?.estado ?? null,
      enviosAbiertos: p.enviosAbiertos,
    });

    if (paso.toca === "tienda") {
      leToca.push({ ...p, paso });
    } else if (paso.toca === "cliente") {
      esperaCliente.push({ ...p, paso });
    }
  }

  leToca.sort((a, b) => {
    const pa = PRIORIDAD_PASO[a.paso.clave] ?? 99;
    const pb = PRIORIDAD_PASO[b.paso.clave] ?? 99;
    if (pa !== pb) return pa - pb;
    return a.creado.getTime() - b.creado.getTime();
  });

  esperaCliente.sort((a, b) => a.creado.getTime() - b.creado.getTime());

  return { leToca, esperaCliente };
}

export type DatosHoy = {
  atenciones: AtencionHoy[];
  tareasDevolucion: TareaDevolucionHoy[];
  leToca: TarjetaHoy[];
  esperaCliente: TarjetaHoy[];
  totalLeToca: number;
  costosRecientes: number[];
  avisosFallidos: number;
};

export const cargarHoy = cache(async (tenantId: string): Promise<DatosHoy> => {
  const [atenciones, tareasDevCrudas, compsPend, devsAbiertas, pedidosActivos, costosRecientes, salud] = await Promise.all([
    db
      .select()
      .from(schema.tareasHumanas)
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.motivo, "atencion_cliente"),
          eq(schema.tareasHumanas.estado, "abierto"),
        ),
      )
      .orderBy(asc(schema.tareasHumanas.id)),
    db
      .select()
      .from(schema.tareasHumanas)
      .where(
        and(
          eq(schema.tareasHumanas.tenantId, tenantId),
          eq(schema.tareasHumanas.motivo, "devolucion"),
          eq(schema.tareasHumanas.estado, "abierto"),
        ),
      )
      .orderBy(asc(schema.tareasHumanas.id)),
    db
      .select()
      .from(schema.comprobantes)
      .where(and(eq(schema.comprobantes.tenantId, tenantId), eq(schema.comprobantes.estado, "por_validar")))
      .orderBy(asc(schema.comprobantes.id)),
    db
      .select()
      .from(schema.devoluciones)
      .where(and(eq(schema.devoluciones.tenantId, tenantId), inArray(schema.devoluciones.estado, ["solicitada", "aprobada"])))
      .orderBy(asc(schema.devoluciones.id)),
    db
      .select({
        codigo: schema.pedidos.codigo,
        numero: schema.pedidos.numero,
        creado: schema.pedidos.creado,
        resourceId: schema.pedidos.resourceId,
        pedidoEstado: schema.pedidos.pedidoEstado,
        pagoEstado: schema.pedidos.pagoEstado,
        entregaEstado: schema.pedidos.entregaEstado,
        tipoEntrega: schema.pedidos.tipoEntrega,
        direccion: schema.pedidos.direccion,
        subtotalBs: schema.pedidos.subtotalBs,
        totalBs: schema.pedidos.totalBs,
        clienteNombre: schema.clientes.nombre,
      })
      .from(schema.pedidos)
      .leftJoin(
        schema.clientes,
        and(eq(schema.clientes.tenantId, schema.pedidos.tenantId), eq(schema.clientes.resourceId, schema.pedidos.resourceId)),
      )
      .where(
        and(
          eq(schema.pedidos.tenantId, tenantId),
          or(
            and(
              ne(schema.pedidos.pedidoEstado, "cancelado"),
              or(
                ne(schema.pedidos.entregaEstado, "entregado"),
                eq(schema.pedidos.pagoEstado, "por_validar"),
                eq(schema.pedidos.pagoEstado, "pendiente"),
              ),
            ),
            and(eq(schema.pedidos.pedidoEstado, "cancelado"), eq(schema.pedidos.pagoEstado, "pagado")),
          ),
        ),
      )
      .orderBy(asc(schema.pedidos.numero)),
    ultimosCostosEnvio(tenantId, 20),
    saludAvisos(tenantId),
  ]);

  const pedidosConDevSolicitada = new Set(
    devsAbiertas.filter((d) => d.estado === "solicitada").map((d) => d.pedidoCodigo),
  );
  const tareasDevolucion: TareaDevolucionHoy[] = tareasDevCrudas
    .filter((t) => !t.pedidoCodigo || !pedidosConDevSolicitada.has(t.pedidoCodigo))
    .map((t) => ({
      id: t.id,
      resumen: t.resumen,
      detalle: t.detalle,
      resourceId: t.resourceId,
      pedidoCodigo: t.pedidoCodigo,
      creado: t.creado,
    }));

  // También incluir pedidos que tengan devolución abierta aunque ya figuren entregados
  const codigosSet = new Set(pedidosActivos.map((p) => p.codigo));
  const extraCodigos = [...new Set([...devsAbiertas.map((d) => d.pedidoCodigo), ...compsPend.map((c) => c.pedidoCodigo)])].filter(
    (c) => !codigosSet.has(c),
  );

  const pedidosExtra =
    extraCodigos.length > 0
      ? await db
          .select({
            codigo: schema.pedidos.codigo,
            numero: schema.pedidos.numero,
            creado: schema.pedidos.creado,
            resourceId: schema.pedidos.resourceId,
            pedidoEstado: schema.pedidos.pedidoEstado,
            pagoEstado: schema.pedidos.pagoEstado,
            entregaEstado: schema.pedidos.entregaEstado,
            tipoEntrega: schema.pedidos.tipoEntrega,
            direccion: schema.pedidos.direccion,
            subtotalBs: schema.pedidos.subtotalBs,
            totalBs: schema.pedidos.totalBs,
            clienteNombre: schema.clientes.nombre,
          })
          .from(schema.pedidos)
          .leftJoin(
            schema.clientes,
            and(eq(schema.clientes.tenantId, schema.pedidos.tenantId), eq(schema.clientes.resourceId, schema.pedidos.resourceId)),
          )
          .where(and(eq(schema.pedidos.tenantId, tenantId), inArray(schema.pedidos.codigo, extraCodigos)))
      : [];

  const todosPedidos = [...pedidosActivos, ...pedidosExtra];
  const codigos = todosPedidos.map((p) => p.codigo);

  if (codigos.length === 0) {
    return {
      atenciones: atenciones.map((a) => ({
        id: a.id,
        resumen: a.resumen,
        detalle: a.detalle,
        resourceId: a.resourceId,
        pedidoCodigo: a.pedidoCodigo,
        creado: a.creado,
        atendidoPor: a.atendidoPor,
      })),
      tareasDevolucion,
      leToca: [],
      esperaCliente: [],
      totalLeToca: atenciones.length + tareasDevolucion.length,
      costosRecientes,
      avisosFallidos: salud.total,
    };
  }

  const [items, cots, envios, devLineas, reembolsos] = await Promise.all([
    db
      .select()
      .from(schema.pedidoItems)
      .where(and(eq(schema.pedidoItems.tenantId, tenantId), inArray(schema.pedidoItems.pedidoCodigo, codigos))),
    db
      .select()
      .from(schema.cotizacionesEnvio)
      .where(
        and(
          eq(schema.cotizacionesEnvio.tenantId, tenantId),
          inArray(schema.cotizacionesEnvio.pedidoCodigo, codigos),
          ne(schema.cotizacionesEnvio.estado, "cancelada"),
        ),
      )
      .orderBy(desc(schema.cotizacionesEnvio.id)),
    db
      .select()
      .from(schema.envios)
      .where(
        and(
          eq(schema.envios.tenantId, tenantId),
          inArray(schema.envios.pedidoCodigo, codigos),
          ne(schema.envios.estado, "entregado"),
        ),
      )
      .orderBy(asc(schema.envios.id)),
    devsAbiertas.length > 0
      ? db
          .select()
          .from(schema.devolucionLineas)
          .where(inArray(schema.devolucionLineas.devolucionId, devsAbiertas.map((d) => d.id)))
      : Promise.resolve([]),
    db
      .select({ pedidoCodigo: schema.reembolsos.pedidoCodigo, montoBs: schema.reembolsos.montoBs })
      .from(schema.reembolsos)
      .where(
        and(
          eq(schema.reembolsos.tenantId, tenantId),
          inArray(schema.reembolsos.pedidoCodigo, codigos),
          eq(schema.reembolsos.estado, "completado"),
        ),
      ),
  ]);

  const reembolsadoPorPedido = new Map<string, number>();
  for (const r of reembolsos) {
    reembolsadoPorPedido.set(r.pedidoCodigo, (reembolsadoPorPedido.get(r.pedidoCodigo) ?? 0) + r.montoBs);
  }

  const prodIds = [...new Set(items.map((i) => i.productoId))];
  const fotos = await fotosDeProductos(tenantId, prodIds);
  const urlFoto = (ref: string) => `/api/publico/fotos/${tenantId}/${ref.split("/").pop()}`;

  const cotPorPedido = new Map<string, (typeof cots)[number]>();
  for (const c of cots) {
    if (!cotPorPedido.has(c.pedidoCodigo)) cotPorPedido.set(c.pedidoCodigo, c);
  }

  const compsPorPedido = new Map<string, typeof compsPend>();
  for (const c of compsPend) {
    compsPorPedido.set(c.pedidoCodigo, [...(compsPorPedido.get(c.pedidoCodigo) ?? []), c]);
  }

  const devPorPedido = new Map<string, (typeof devsAbiertas)[number]>();
  for (const d of devsAbiertas) {
    if (!devPorPedido.has(d.pedidoCodigo)) devPorPedido.set(d.pedidoCodigo, d);
  }

  const enviosPorPedido = new Map<string, typeof envios>();
  for (const e of envios) {
    enviosPorPedido.set(e.pedidoCodigo, [...(enviosPorPedido.get(e.pedidoCodigo) ?? []), e]);
  }

  const nombreProd = new Map(items.map((i) => [`${i.pedidoCodigo}:${i.productoId}`, i.nombre]));

  const crudos: PedidoHoyCrudo[] = todosPedidos.map((p) => {
    const cot = cotPorPedido.get(p.codigo) ?? null;
    const comps = compsPorPedido.get(p.codigo) ?? [];
    const comp = comps[0] ?? null;
    const dev = devPorPedido.get(p.codigo) ?? null;
    const envs = enviosPorPedido.get(p.codigo) ?? [];
    const env0 = envs[0] ?? null;

    let compHoy: ComprobanteHoy | null = null;
    if (comp) {
      const rev = resumenValidacionComprobante(comp, localEnPantalla().moneda);
      const v = (comp.validaciones ?? {}) as { operacion_nueva?: boolean };
      compHoy = {
        id: comp.id,
        concepto: comp.concepto,
        montoBs: comp.montoBs,
        esperadoBs: comp.concepto === "envio" ? (cot?.costoClienteBs ?? p.totalBs) : p.totalBs,
        fechaOperacion: comp.fechaOperacion,
        nroOperacion: comp.nroOperacion,
        destinatario: comp.destinatario,
        alerta: rev.confirmarAprobacion,
        operacionRepetida: v.operacion_nueva === false,
      };
    }

    let devHoy: DevolucionHoy | null = null;
    if (dev && (dev.estado === "solicitada" || dev.estado === "aprobada")) {
      const ls = devLineas.filter((l) => l.devolucionId === dev.id);
      devHoy = {
        id: dev.id,
        estado: dev.estado,
        motivo: dev.motivo,
        montoBs: ls.reduce((s, l) => s + l.montoBs, 0),
        items: ls.map((l) => `${l.cantidad} × ${nombreProd.get(`${p.codigo}:${l.productoId}`) ?? l.productoId}`),
      };
    }

    return {
      codigo: p.codigo,
      numero: p.numero,
      creado: p.creado,
      cliente: p.clienteNombre ?? (p.resourceId === "mostrador" ? "Mostrador" : "Cliente sin nombre"),
      resourceId: p.resourceId,
      pedidoEstado: p.pedidoEstado,
      pagoEstado: p.pagoEstado,
      entregaEstado: p.entregaEstado,
      tipoEntrega: p.tipoEntrega,
      direccion: p.direccion,
      subtotalBs: p.subtotalBs,
      totalBs: p.totalBs,
      items: items
        .filter((i) => i.pedidoCodigo === p.codigo)
        .map((i) => {
          const primera = fotos.get(i.productoId)?.[0];
          return {
            productoId: i.productoId,
            nombre: i.nombre,
            cantidad: i.cantidad,
            fotoUrl: primera ? urlFoto(primera.imagenRef) : null,
          };
        }),
      comprobante: compHoy,
      comprobantesPorValidar: comps.length,
      cotizacion: cot
        ? {
            estado: cot.estado,
            direccion: cot.direccion,
            ubicacion: cot.ubicacion,
            telefono: cot.telefono,
            nota: cot.nota,
            transportista: cot.transportista,
            costoClienteBs: cot.costoClienteBs,
            modalidadPago: cot.modalidadPago,
          }
        : null,
      devolucion: devHoy,
      envioAbierto: env0 ? { id: env0.id, transportista: env0.transportista, nroGuia: env0.nroGuia } : null,
      enviosAbiertos: envs.length,
      pendienteDevolverBs: Math.max(0, Math.round((p.totalBs - (reembolsadoPorPedido.get(p.codigo) ?? 0)) * 100) / 100),
    };
  });

  const { leToca, esperaCliente } = agruparHoy(crudos);
  const atencionesLimpias: AtencionHoy[] = atenciones.map((a) => ({
    id: a.id,
    resumen: a.resumen,
    detalle: a.detalle,
    resourceId: a.resourceId,
    pedidoCodigo: a.pedidoCodigo,
    creado: a.creado,
    atendidoPor: a.atendidoPor,
  }));

  return {
    atenciones: atencionesLimpias,
    tareasDevolucion,
    leToca,
    esperaCliente,
    totalLeToca: atencionesLimpias.length + tareasDevolucion.length + leToca.length,
    costosRecientes,
    avisosFallidos: salud.total,
  };
});
