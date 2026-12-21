/**
 * PARTE HUMANA DE LA BATERÍA DEL AGENTE: lo que haría una persona en el panel, por línea de comandos.
 * Úsalo SOLO sobre una COPIA de la base (DATABASE_URL apunta a la copia). Cada comando imprime una línea JSON.
 *
 *   DATABASE_URL=postgresql://localhost:5432/bat_arm npx tsx --env-file=.env.local scripts/bateria-humano.ts <comando> ...
 *
 * Comandos (TENANT por defecto: casa-electro-andina-4215; cambiar con BATERIA_TENANT):
 *   preparar <url-eventos-agente>          destino de eventos (secreto en AGENTE_EVENTOS_SECRETO) + ofertas de prueba
 *   estado <resourceId>                    pedidos, envíos, comprobantes y tareas del cliente
 *   aprobar <resourceId>                   aprueba el último comprobante por validar y envía los eventos
 *   rechazar <resourceId> <motivo>         rechaza el último comprobante por validar y envía los eventos
 *   cotizar <resourceId> <costo> <transportista> [tiempo] [nota]   cotiza el envío pendiente y envía los eventos
 *   listo <resourceId>                     avanza la entrega del último pedido hasta «listo para recoger»
 *   tomar | devolver <resourceId>          bandeja: toma o devuelve la conversación del cliente
 *   responder <resourceId> <texto>         bandeja: la persona le escribe al cliente
 *   eventos                                envía los eventos pendientes al agente
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { aprobarComprobante, rechazarComprobante } from "../arm/src/models/pagos";
import { avanzarEntrega, cotizarEnvioDePedido } from "../arm/src/models/pedidos";
import { configurarDestino, enviarPendientes } from "../arm/src/models/eventos-salida";
import { crearOferta } from "../arm/src/models/ofertas";
import {
  devolverConversacionConPermiso,
  responderConversacionConPermiso,
  tomarConversacionConPermiso,
} from "../arm/src/controllers/conversaciones";

const T = process.env.BATERIA_TENANT ?? "casa-electro-andina-4215";
const PERSONA = "dueno@casaelectro.test";
const salir = (dato: unknown, codigo = 0) => {
  console.log(JSON.stringify(dato));
  return codigo;
};

async function eventos() {
  // Varias vueltas: un evento puede generar otro, y el agente responde rápido.
  let total = { entregados: 0, reintentos: 0, fallidos: 0 };
  for (let i = 0; i < 3; i++) {
    const r = await enviarPendientes({ limite: 50 });
    total = { entregados: total.entregados + r.entregados, reintentos: total.reintentos + r.reintentos, fallidos: total.fallidos + r.fallidos };
    if (!r.entregados && !r.reintentos) break;
  }
  return total;
}

async function ultimoPedido(resourceId: string) {
  const [p] = await db
    .select()
    .from(schema.pedidos)
    .where(and(eq(schema.pedidos.tenantId, T), eq(schema.pedidos.resourceId, resourceId)))
    .orderBy(desc(schema.pedidos.creado))
    .limit(1);
  return p ?? null;
}

async function conversacionDe(resourceId: string): Promise<string | null> {
  const [c] = await db
    .select({ id: schema.conversacionesCanal.conversacionId })
    .from(schema.conversacionesCanal)
    .where(and(eq(schema.conversacionesCanal.tenantId, T), eq(schema.conversacionesCanal.resourceId, resourceId)))
    .orderBy(desc(schema.conversacionesCanal.ultimoEn))
    .limit(1);
  return c?.id ?? null;
}

async function main(): Promise<number> {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case "preparar": {
      const url = args[0];
      const secreto = process.env.AGENTE_EVENTOS_SECRETO ?? "";
      if (!url || secreto.length < 16) return salir({ ok: false, error: "falta url o AGENTE_EVENTOS_SECRETO" }, 1);
      await configurarDestino(T, { url, secreto, activo: true });
      const cats = await db.select().from(schema.categorias).where(eq(schema.categorias.tenantId, T));
      const cocina = cats.find((c) => c.nombre === "Cocina");
      const hoy = new Date();
      const dias = (n: number) => new Date(hoy.getTime() + n * 86_400_000);
      const ofertas = [
        { nombre: "Semana de la cocina", descripcion: "15% en toda la línea de cocina", tipo: "porcentaje" as const, valor: 15, alcance: "categoria" as const, categoriaIds: cocina ? [cocina.id] : [], inicia: dias(-2), termina: dias(10) },
        { nombre: "Aspiradora vertical con Bs 100 menos", tipo: "monto" as const, valor: 100, alcance: "producto" as const, productoIds: ["LI-001"], inicia: dias(-1), termina: dias(5) },
        { nombre: "Ventiladores: lleva 2, paga 1", tipo: "lleva_paga" as const, lleva: 2, paga: 1, alcance: "producto" as const, productoIds: ["CL-002"], inicia: dias(-1), termina: dias(7) },
        { nombre: "Liquidación de televisores", descripcion: "20% en televisores (ya terminó)", tipo: "porcentaje" as const, valor: 20, alcance: "producto" as const, productoIds: ["AV-001"], inicia: dias(-20), termina: dias(-3) },
      ];
      const existentes = new Set((await db.select({ n: schema.ofertas.nombre }).from(schema.ofertas).where(eq(schema.ofertas.tenantId, T))).map((o) => o.n));
      const creadas: string[] = [];
      for (const o of ofertas) {
        if (existentes.has(o.nombre)) continue;
        const r = await crearOferta(T, o, PERSONA);
        if (!r.ok) return salir({ ok: false, error: `oferta ${o.nombre}: ${r.error}` }, 1);
        creadas.push(o.nombre);
      }
      return salir({ ok: true, destino: url, ofertasCreadas: creadas, eventos: await eventos() });
    }
    case "estado": {
      const rid = args[0];
      const pedidos = await db.select().from(schema.pedidos).where(and(eq(schema.pedidos.tenantId, T), eq(schema.pedidos.resourceId, rid))).orderBy(schema.pedidos.creado);
      const codigos = pedidos.map((p) => p.codigo);
      const items = codigos.length ? await db.select().from(schema.pedidoItems).where(and(eq(schema.pedidoItems.tenantId, T), inArray(schema.pedidoItems.pedidoCodigo, codigos))) : [];
      const envios = codigos.length ? await db.select().from(schema.cotizacionesEnvio).where(and(eq(schema.cotizacionesEnvio.tenantId, T), inArray(schema.cotizacionesEnvio.pedidoCodigo, codigos))) : [];
      const comprobantes = await db.select().from(schema.comprobantes).where(and(eq(schema.comprobantes.tenantId, T), eq(schema.comprobantes.resourceId, rid)));
      const tareas = await db.select().from(schema.tareasHumanas).where(and(eq(schema.tareasHumanas.tenantId, T), eq(schema.tareasHumanas.resourceId, rid)));
      const [conv] = await db.select().from(schema.conversacionesCanal).where(and(eq(schema.conversacionesCanal.tenantId, T), eq(schema.conversacionesCanal.resourceId, rid)));
      return salir({
        pedidos: pedidos.map((p) => ({
          codigo: p.codigo, total: Number(p.totalBs), descuento: Number(p.descuentoBs ?? 0), tipoEntrega: p.tipoEntrega,
          pedidoEstado: p.pedidoEstado, pagoEstado: p.pagoEstado, entregaEstado: p.entregaEstado,
          items: items.filter((i) => i.pedidoCodigo === p.codigo).map((i) => ({ id: i.productoId, cant: i.cantidad, unit: Number(i.precioUnitarioBs), oferta: i.ofertaNombre ?? null })),
        })),
        envios: envios.map((e) => ({ pedido: e.pedidoCodigo, estado: e.estado, costo: e.costoClienteBs === null ? null : Number(e.costoClienteBs), modalidad: e.modalidadPago, ubicacion: e.ubicacion })),
        comprobantes: comprobantes.map((c) => ({ id: c.id, estado: c.estado, pedido: c.pedidoCodigo })),
        tareas: tareas.map((t) => ({ motivo: t.motivo, estado: t.estado })),
        bandeja: conv ? { estado: conv.estado, pidePersona: conv.pidePersona, tomadaPor: conv.tomadaPor, ultimoAutor: conv.ultimoAutor, vistaPrevia: conv.vistaPrevia } : null,
      });
    }
    case "aprobar":
    case "rechazar": {
      const rid = args[0];
      const [c] = await db
        .select()
        .from(schema.comprobantes)
        .where(and(eq(schema.comprobantes.tenantId, T), eq(schema.comprobantes.resourceId, rid), eq(schema.comprobantes.estado, "por_validar")))
        .orderBy(desc(schema.comprobantes.id))
        .limit(1);
      if (!c) return salir({ ok: false, error: "no hay comprobante por validar" }, 1);
      const r = cmd === "aprobar" ? await aprobarComprobante(T, c.id, PERSONA) : await rechazarComprobante(T, c.id, PERSONA, args[1] ?? "El monto no coincide");
      return salir({ ok: true, comprobante: c.id, validaciones: c.validaciones, resultado: r, eventos: await eventos() });
    }
    case "cotizar": {
      const rid = args[0];
      const p = await ultimoPedido(rid);
      if (!p) return salir({ ok: false, error: "el cliente no tiene pedidos" }, 1);
      const r = await cotizarEnvioDePedido(T, p.codigo, {
        costoClienteBs: Number(args[1]),
        transportista: args[2] ?? "Moto Express",
        tiempoEstimado: args[3] || null,
        notaTienda: args[4] || null,
        usuario: PERSONA,
      });
      return salir({ ok: r.ok, pedido: p.codigo, resultado: r, eventos: await eventos() });
    }
    case "listo": {
      const p = await ultimoPedido(args[0]);
      if (!p) return salir({ ok: false, error: "el cliente no tiene pedidos" }, 1);
      const pasos: string[] = [];
      for (let i = 0; i < 4; i++) {
        const r = await avanzarEntrega(T, p.codigo, PERSONA);
        pasos.push(JSON.stringify(r).slice(0, 120));
        const ahora = await ultimoPedido(args[0]);
        if (!r.ok || ahora?.entregaEstado === "listo_para_recoger") break;
      }
      return salir({ ok: true, pedido: p.codigo, pasos, eventos: await eventos() });
    }
    case "tomar":
    case "devolver":
    case "responder": {
      const rid = args[0];
      const conv = await conversacionDe(rid);
      if (!conv) return salir({ ok: false, error: "la bandeja no tiene esa conversación" }, 1);
      const r =
        cmd === "tomar"
          ? await tomarConversacionConPermiso("dueno", T, conv, PERSONA)
          : cmd === "devolver"
            ? await devolverConversacionConPermiso("dueno", T, conv, PERSONA)
            : await responderConversacionConPermiso("dueno", T, conv, args.slice(1).join(" "), PERSONA);
      return salir({ ok: true, conversacion: conv, resultado: r, eventos: await eventos() });
    }
    case "eventos":
      return salir({ ok: true, eventos: await eventos() });
    default:
      return salir({ ok: false, error: `comando desconocido: ${cmd}` }, 1);
  }
}

main()
  .then(async (codigo) => {
    await pool.end();
    process.exit(codigo);
  })
  .catch(async (e) => {
    console.log(JSON.stringify({ ok: false, error: String(e?.message ?? e).slice(0, 400) }));
    await pool.end();
    process.exit(1);
  });
