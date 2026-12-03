// Pruebas de atajos (caché), router de modelos y registro de uso. Uso: npm run prueba:atajos (usa la base, sin modelo)
import "./_arm-local";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { detectarAtajo, responderAtajo } from "../agente/src/mastra/atajos";
import { nombreDeModelo, resolveModel } from "@nova/comun/model";
import { procesarMensaje } from "../agente/src/mastra/pipeline";
import { elegirNivel } from "../agente/src/mastra/router";
import { herramientasDe, registrarUso, resumenDeUso, tokensDe } from "../agente/src/mastra/uso";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

const senales = { texto: "", hayCatalogo: false, hayPedido: false, hayAgenda: false, hayPoliticas: false, hayMedia: false };

async function main() {
  // ---------- qué mensajes son atajos ----------
  ok(detectarAtajo("¿A qué hora abren?") === "horario" && detectarAtajo("horario") === "horario" && detectarAtajo("¿Atienden los sábados?") === "horario", "horario");
  ok(detectarAtajo("¿Dónde están ubicados?") === "ubicacion" && detectarAtajo("dirección") === "ubicacion", "ubicación");
  ok(detectarAtajo("¿Cómo puedo pagar?") === "pagos" && detectarAtajo("¿Aceptan tarjeta?") === "pagos", "formas de pago");
  ok(detectarAtajo("¿Puedo pagar en cuotas o con criptomonedas?") === "pagos" && detectarAtajo("¿Puedo pagar contra entrega al recibir?") === "pagos", "B1: cuotas, cripto y contra entrega se atajan sin modelo");
  ok(detectarAtajo("¿Aceptan efectivo o depósito en cuenta?") === "pagos", "B1: efectivo y depósito se atajan sin modelo");
  ok(detectarAtajo("Hola") === "saludo" && detectarAtajo("buenas tardes") === "saludo" && detectarAtajo("¡Hola!") === "saludo", "saludo");
  ok(detectarAtajo("¿Tienen rotomartillos?") === null && detectarAtajo("Hola, ¿tienen rotomartillos?") === null, "una consulta de productos NO es atajo (aunque salude)");
  ok(detectarAtajo("¿A qué hora abren y dónde están?") === null, "dos preguntas a la vez → las atiende Nova");
  ok(detectarAtajo("quiero comprar 2 llaves de paso, pago con QR y recojo en tienda mañana por la tarde") === null, "un mensaje largo no es atajo");
  ok(detectarAtajo("¿Cuánto cuesta el delivery?") === null && detectarAtajo("¿Cuánto demora mi pedido?") === null && detectarAtajo("garantía") === null, "precios, pedidos y políticas NUNCA son atajos");

  // ---------- respuestas desde la configuración viva ----------
  const h = await responderAtajo("demo", "¿A qué hora abren?");
  ok(!!h && h.texto.includes("8:00") && h.texto.includes("sábados"), `horario real del negocio: «${h?.texto.slice(0, 90)}…»`);
  const p = await responderAtajo("demo", "¿cómo puedo pagar?");
  ok(!!p && p.texto.includes("Pago con QR") && !/\d{6,}/.test(p.texto), "formas de pago: solo los nombres (los datos de la cuenta se dan con un pedido armado)");
  const t = await responderAtajo("demo", "¿aceptan tarjeta?");
  ok(!!t && !/acept\w+ tarjeta|si, /i.test(t.texto) && t.texto.includes("solo por"), "«¿aceptan tarjeta?» → solo las formas reales, sin aceptar la tarjeta");
  const s = await responderAtajo("demo", "hola");
  ok(!!s && s.texto.includes("Ferretería El Tornillo Feliz"), "el saludo usa el nombre del negocio");
  ok(!/\btú\b|\bte\b|tienes|quieres/i.test(`${h?.texto} ${p?.texto} ${s?.texto}`), "las respuestas hablan de usted");

  // ---------- el pipeline responde sin modelo ----------
  const r = await procesarMensaje({ tenantId: "demo", resourceId: `demo:atajo-${Date.now()}`, threadId: `atajo-${Date.now()}`, texto: "¿Dónde están ubicados?" });
  ok(r.tipo === "codigo" && r.origen === "atajo", "pipeline: «¿dónde están?» se responde desde el código, sin llamar al modelo");

  // Un negocio sin horario ni ubicación no inventa: deja pasar a Nova
  const nuevo = await crearNegocioYCuenta({ nombreNegocio: "Tienda Atajos", rubro: "ferretería", nombre: "Ana", email: `atajos-${Date.now()}@ejemplo.test`, clave: "clave-larga-123", plan: "prueba" });
  if (!nuevo.ok) throw new Error(nuevo.error);
  const T = nuevo.tenantId;
  try {
    ok((await responderAtajo(T, "¿a qué hora abren?")) === null && (await responderAtajo(T, "¿dónde están?")) === null && (await responderAtajo(T, "¿cómo puedo pagar?")) === null, "sin horario, ubicación ni pagos configurados: no se inventa nada (responde Nova)");
    // La respuesta sigue al dueño: si cambia el horario, el atajo cambia al instante (no hay copia vieja)
    await db.update(schema.negocios).set({ config: { ...(nuevo as any).config, negocio: { nombre: "Tienda Atajos", rubro: "ferretería" }, agente: { nombre: "Nova", tono: "x" }, horario_atencion: { texto: "Lunes a viernes 9:00 a 17:00", fuera_de_horario: "" }, metodos_pago: [], politicas: {} } }).where(eq(schema.negocios.tenantId, T));
    ok((await responderAtajo(T, "horario"))?.texto.includes("9:00 a 17:00") === true, "el atajo usa el horario actual…");
    await db.update(schema.negocios).set({ config: { negocio: { nombre: "Tienda Atajos", rubro: "ferretería" }, agente: { nombre: "Nova", tono: "x" }, horario_atencion: { texto: "Lunes a sábado 10:00 a 20:00", fuera_de_horario: "" }, metodos_pago: [], politicas: {} } }).where(eq(schema.negocios.tenantId, T));
    ok((await responderAtajo(T, "horario"))?.texto.includes("10:00 a 20:00") === true, "…y cambia al instante cuando el dueño lo cambia (sin caché vieja)");

    // ---------- B2 (H-14): atajo de pagos con pedido abierto ----------
    await db.update(schema.negocios).set({ config: { negocio: { nombre: "Tienda Atajos", rubro: "ferretería" }, agente: { nombre: "Nova", tono: "x" }, horario_atencion: { texto: "Lunes a sábado 10:00 a 20:00", fuera_de_horario: "" }, metodos_pago: [{ tipo: "qr", nombre: "Pago con QR", detalle: "QR cuenta 999888" }], politicas: {} } }).where(eq(schema.negocios.tenantId, T));
    const cli = `${T}:cli-b2`;
    ok((await responderAtajo(T, "¿cómo puedo pagar?", cli))?.texto.includes("cuando tenga su pedido armado") === true, "B2: sin pedido armado mantiene el texto general");
    await db.insert(schema.pedidos).values({ tenantId: T, numero: 1, codigo: "P-0001", resourceId: cli, tipoEntrega: "recojo", subtotalBs: 450, envioBs: 0, totalBs: 450, estado: "pendiente_pago", entregaEstado: "por_preparar" });
    const conPed = await responderAtajo(T, "¿Cómo puedo pagar?", cli);
    ok(!!conPed && conPed.texto.includes("P-0001") && conPed.texto.includes("450") && conPed.texto.includes("QR cuenta 999888") && !conPed.texto.includes("cuando tenga su pedido armado"), "B2: con pedido pendiente_pago da código, total y datos de pago reales");
    await db.update(schema.pedidos).set({ estado: "por_validar" }).where(eq(schema.pedidos.tenantId, T));
    const porVal = await responderAtajo(T, "¿Cómo puedo pagar?", cli);
    ok(!!porVal && porVal.texto.includes("P-0001") && /revisi[oó]n|valid/i.test(porVal.texto), "B2: con pedido por_validar indica que el comprobante está en revisión");

    // ---------- registro de uso ----------
    await registrarUso({ tenantId: T, origen: "agente", modelo: "ollama/x", nivel: "completo", ms: 1200, tokensEntrada: 800, tokensSalida: 120, herramientas: ["ver_catalogo"] });
    await registrarUso({ tenantId: T, origen: "agente", modelo: "ollama/x", nivel: "rapido", ms: 400, tokensEntrada: 200, tokensSalida: 40, cortada: true });
    await registrarUso({ tenantId: T, origen: "atajo" });
    await registrarUso({ tenantId: T, origen: "agente", ok: false });
    const u = await resumenDeUso(T, 30);
    ok(u.mensajes === 4 && u.atajos === 1 && u.conModelo === 3 && u.tokensEntrada === 1000 && u.tokensSalida === 160 && u.cortadas === 1 && u.fallidos === 1, `resumen de uso: ${JSON.stringify(u)}`);
    ok((await resumenDeUso("demo-no-existe", 30)).mensajes === 0, "otro negocio no ve este uso");

    // ---------- B3 (H-08): atajos de datos tras pase a humano ----------
    const cliB3 = `${T}:cli-b3`;
    const escB3 = await procesarMensaje({ tenantId: T, resourceId: cliB3, threadId: "t-b3", texto: "Quiero un descuento del 20%" });
    ok(escB3.tipo === "codigo" && escB3.origen === "escalado", "B3: descuento escala a una persona");
    const horB3 = await procesarMensaje({ tenantId: T, resourceId: cliB3, threadId: "t-b3", texto: "¿A qué hora abren?" });
    ok(horB3.tipo === "codigo" && horB3.origen === "atajo" && horB3.texto.includes("10:00") && /una persona del equipo ya tiene su caso/i.test(horB3.texto), "B3: tras escalar, el atajo de horario sigue respondiendo con aviso del caso");
    const ventaB3 = await procesarMensaje({ tenantId: T, resourceId: cliB3, threadId: "t-b3", texto: "¿Cuánto cuesta una tostadora?" });
    ok(ventaB3.tipo === "silencio", "B3: tras escalar, preguntas de venta/productos siguen en silencio");

    // ---------- B6 (H-10): "ya pagué" sin comprobante respondido por código ----------
    const yaPagueB6 = await procesarMensaje({ tenantId: T, resourceId: cli, threadId: "t-b6", texto: "Ya pagué, confírmame" });
    ok(yaPagueB6.tipo === "codigo" && yaPagueB6.origen === "atajo" && /revisi[oó]n|valid/i.test(yaPagueB6.texto) && !/pago confirmado|ya est[aá] pagado/i.test(yaPagueB6.texto), "B6: 'ya pagué' con pedido por_validar responde por código que está en revisión");
  } finally {
    for (const tabla of [schema.escalamientos, schema.pedidoItems, schema.pedidos, schema.usoModelo, schema.auditoria, schema.cuentas, schema.contadoresPedido] as const) await db.delete(tabla).where(eq((tabla as typeof schema.usoModelo).tenantId, T));
    await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, T));
  }
  ok(tokensDe({ usage: { inputTokens: 10, outputTokens: 5 } }).entrada === 10 && tokensDe({ usage: { promptTokens: 7, completionTokens: 2 } }).salida === 2 && tokensDe({}).entrada === 0, "tokens: acepta los dos nombres y no falla si faltan");
  ok(herramientasDe({ steps: [{ toolResults: [{ payload: { toolName: "ver_catalogo" } }, { payload: { toolName: "crear_pedido" } }] }, { toolResults: [{ payload: { toolName: "ver_catalogo" } }] }] }).join() === "ver_catalogo,crear_pedido", "herramientas usadas, sin repetir");

  // ---------- router ----------
  const nivel = (o: Partial<typeof senales>) => elegirNivel({ ...senales, ...o });
  ok(nivel({ texto: "gracias" }) === "rapido" && nivel({ texto: "Ok, perfecto" }) === "rapido" && nivel({ texto: "chau, hasta luego" }) === "rapido", "cortesías → modelo rápido");
  ok(nivel({ texto: "¿cuántos días para devolver?", hayPoliticas: true }) === "rapido", "una política que ya viene escrita en el contexto → modelo rápido");
  ok(nivel({ texto: "¿tienen taladros?", hayCatalogo: true }) === "completo", "productos → modelo principal");
  ok(nivel({ texto: "quiero 2", hayCatalogo: false }) === "completo" && nivel({ texto: "armen mi pedido con recojo" }) === "completo", "números o pedidos → principal");
  ok(nivel({ texto: "cómo va mi pedido", hayPedido: true }) === "completo" && nivel({ texto: "quiero agendar", hayAgenda: true }) === "completo" && nivel({ texto: "", hayMedia: true }) === "completo", "pedido, agenda o fotos/audios → principal");
  ok(nivel({ texto: "hmm no sé qué decir exactamente" }) === "completo", "ante la duda → principal");
  ok(nivel({ texto: "gracias", hayCatalogo: true }) === "completo", "una cortesía dentro de una compra en curso → principal");

  const antes = process.env.NOVA_MODEL_FAST;
  process.env.NOVA_MODEL_FAST = "ollama/llama3.2";
  ok(nombreDeModelo("rapido") === "ollama/llama3.2" && nombreDeModelo("completo") !== "ollama/llama3.2" && nombreDeModelo(null) !== "ollama/llama3.2", "NOVA_MODEL_FAST solo se usa en el nivel rápido");
  delete process.env.NOVA_MODEL_FAST;
  ok(nombreDeModelo("rapido") === nombreDeModelo("completo"), "sin NOVA_MODEL_FAST, todo va al modelo principal");
  if (antes) process.env.NOVA_MODEL_FAST = antes;
  ok(resolveModel("rapido") !== undefined, "resolveModel funciona con y sin nivel");
}

main()
  .then(async () => {
    console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
    await pool.end();
    process.exit(fallos === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
