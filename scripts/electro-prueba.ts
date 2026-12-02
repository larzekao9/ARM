// Carga el negocio de PRUEBA «ElectroHogar Santa Cruz» (muchos productos, políticas, zonas, agenda y equipo) en la base local.
// Uso: npm run db:electro-prueba   (borra y recarga los datos de ESE negocio; no toca los demás)
import { and, eq } from "drizzle-orm";
import { CUENTAS_PRUEBA, NEGOCIO_PRUEBA } from "../data/electro-prueba/cuenta";
import { FILAS as FILAS_BASE } from "../data/electro-prueba/catalogo";
import { FILAS_AMPLIADAS } from "../data/electro-prueba/catalogo-ampliado";
import { POLITICAS } from "../data/electro-prueba/politicas";
import { db, pool, schema } from "../src/db";
import { asegurarCategoria } from "../src/mastra/categorias";
import { crearFuente, publicarFuente } from "../src/mastra/conocimiento";
import { idDeZona } from "../src/mastra/configuracion";
import { hashClave } from "../src/panel/cuentas";

const FILAS = [...FILAS_BASE, ...FILAS_AMPLIADAS];

async function main() {
  const dueno = CUENTAS_PRUEBA[0];
  const [existente] = await db.select().from(schema.cuentas).where(eq(schema.cuentas.email, dueno.email));
  const tenantId = existente?.tenantId ?? "electrohogar-prueba";

  const semana = (intervalos: Array<[string, string]>) => intervalos.map(([desde, hasta]) => ({ desde, hasta }));
  const horario = {
    lunes: semana([["09:00", "12:30"], ["14:30", "19:00"]]), martes: semana([["09:00", "12:30"], ["14:30", "19:00"]]),
    miercoles: semana([["09:00", "12:30"], ["14:30", "19:00"]]), jueves: semana([["09:00", "12:30"], ["14:30", "19:00"]]),
    viernes: semana([["09:00", "12:30"], ["14:30", "19:00"]]), sabado: semana([["09:00", "13:00"]]), domingo: [],
  };
  const n = NEGOCIO_PRUEBA;
  const config = {
    tenantId,
    negocio: { nombre: n.nombre, rubro: n.rubro, ciudad: n.ciudad, moneda: "Bs" },
    agente: {
      nombre: "Nova",
      tono: "Asesor técnico y confiable en electrodomésticos y tecnología: formal, claro, enfocado en especificaciones técnicas reales (capacidad, potencia, voltaje 220V, garantía) y trato de usted impecable.",
      estilo: {
        preset: "tecnico",
        formalidad: "usted",
        detalle: "detallado",
        emojis: "moderado",
        saludo: "¡Hola! Bienvenido a ElectroHogar Santa Cruz 👋 ¿En qué electrodoméstico o equipo puedo asesorarle hoy?",
        instrucciones_extra: "Mencione siempre que los equipos cuentan con garantía de fábrica y funcionan con 220 voltios.",
      },
    },
    horario_atencion: { texto: n.horarioTexto, fuera_de_horario: "Nova atiende las 24 horas; las personas del equipo responden en horario de atención." },
    metodos_pago: [
      { tipo: "qr", nombre: "Pago con QR", detalle: "QR a nombre de Marta Rojas (datos de ejemplo)" },
      { tipo: "transferencia", nombre: "Transferencia bancaria", detalle: "Banco Ejemplo, cuenta 5551234, titular Marta Rojas (datos de ejemplo)" },
    ],
    destinatarios_validos: ["Marta Rojas", n.nombre],
    politicas: {
      mayoreo_desde_unidades_default: 5,
      mayoreo: "Desde 5 unidades, o ante un pedido grande, lo decide una persona.",
      descuentos: "Nova no ofrece ni negocia descuentos. Los decide una persona.",
      pago: "Nova nunca confirma pagos: una persona valida el comprobante.",
    },
    inventario: { controla_stock: true },
    entrega: { delivery: true },
    plantilla: "electro",
    agenda: { activa: true, duracionMin: 30, capacidad: 2, anticipacionMin: 30 },
  };
  const recojoHorario = "Lunes a Viernes 9:00 a 12:30 y 14:30 a 19:00; Sábado 9:00 a 13:00";

  await db.transaction(async (tx) => {
    const [hay] = await tx.select({ t: schema.negocios.tenantId }).from(schema.negocios).where(eq(schema.negocios.tenantId, tenantId));
    const datos = {
      nombre: n.nombre, config, moneda: "Bs", estado: "publicado", plan: "pro", horario,
      ubicacion: { direccion: n.direccion, link: "", lat: null, lng: null },
      onboarding: { negocio: true, horario: true, ubicacion: true, pagos: true, envios: true },
      recojoDireccion: n.direccion, recojoHorario,
    };
    if (hay) await tx.update(schema.negocios).set(datos).where(eq(schema.negocios.tenantId, tenantId));
    else await tx.insert(schema.negocios).values({ tenantId, ...datos });

    // Hijos primero (claves foráneas). Las cuentas y el negocio se conservan.
    for (const t of [schema.citas, schema.fragmentos, schema.fuentesConocimiento, schema.comprobantes, schema.auditoria, schema.escalamientos, schema.pedidoItems, schema.pedidos, schema.productos, schema.categorias, schema.zonasEnvio, schema.contadoresPedido, schema.usoModelo] as const) {
      await tx.delete(t).where(eq((t as typeof schema.productos).tenantId, tenantId));
    }
    await tx.insert(schema.contadoresPedido).values({ tenantId, ultimo: 0 });
    const categoriaIds = new Map<string, number>();
    for (const c of new Set(FILAS.map((f) => f[1]))) categoriaIds.set(c, await asegurarCategoria(tx, tenantId, c));
    await tx.insert(schema.productos).values(
      FILAS.map(([nombre, categoria, marca, descripcion, precioBs, stock, mayoreo, atributos], i) => ({
        tenantId, id: `EL-${String(i + 1).padStart(3, "0")}`, nombre, categoriaId: categoriaIds.get(categoria)!, marca, descripcion, precioBs, stock, mayoreoDesdeUnidades: mayoreo, atributos,
      })),
    );
    await tx.insert(schema.zonasEnvio).values(n.zonas.map(([nombre, costoBs]) => ({ tenantId, id: idDeZona(nombre), nombre, costoBs, descripcion: "" })));

    for (const c of CUENTAS_PRUEBA) {
      const valores = { tenantId, email: c.email, claveHash: hashClave(c.clave), nombre: c.nombre, rol: c.rol };
      const [fila] = await tx.select({ id: schema.cuentas.id }).from(schema.cuentas).where(eq(schema.cuentas.email, c.email));
      if (fila) await tx.update(schema.cuentas).set(valores).where(and(eq(schema.cuentas.id, fila.id)));
      else await tx.insert(schema.cuentas).values(valores);
    }
  });

  for (const p of POLITICAS) {
    const r = await crearFuente(tenantId, { titulo: p.titulo, texto: p.texto });
    if (!r.ok) throw new Error(`${p.titulo}: ${r.error}`);
    await publicarFuente(tenantId, r.id);
  }

  console.log(`✅ ${n.nombre} (${tenantId}): ${FILAS.length} productos, ${n.zonas.length} zonas, ${POLITICAS.length} políticas publicadas, ${CUENTAS_PRUEBA.length} cuentas.`);
  console.log("   Ingreso: correos y clave en data/electro-prueba/cuenta.ts");
}

main().catch((e) => { console.error("FALLÓ:", e); process.exitCode = 1; }).finally(() => pool.end());
