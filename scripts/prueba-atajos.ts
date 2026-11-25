// Pruebas de atajos (caché), router de modelos y registro de uso. Uso: npm run prueba:atajos (usa la base, sin modelo)
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db";
import { detectarAtajo, responderAtajo } from "../src/mastra/atajos";
import { nombreDeModelo, resolveModel } from "../src/mastra/model";
import { procesarMensaje } from "../src/mastra/pipeline";
import { elegirNivel } from "../src/mastra/router";
import { herramientasDe, registrarUso, resumenDeUso, tokensDe } from "../src/mastra/uso";
import { crearNegocioYCuenta } from "../src/panel/cuentas";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

const senales = { texto: "", hayCatalogo: false, hayPedido: false, hayAgenda: false, hayPoliticas: false, hayMedia: false };

async function main() {
  // ---------- qué mensajes son atajos ----------
  ok(detectarAtajo("¿A qué hora abren?") === "horario" && detectarAtajo("horario") === "horario" && detectarAtajo("¿Atienden los sábados?") === "horario", "horario");
  ok(detectarAtajo("¿Dónde están ubicados?") === "ubicacion" && detectarAtajo("dirección") === "ubicacion", "ubicación");
  ok(detectarAtajo("¿Cómo puedo pagar?") === "pagos" && detectarAtajo("¿Aceptan tarjeta?") === "pagos", "formas de pago");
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

    // ---------- registro de uso ----------
    await registrarUso({ tenantId: T, origen: "agente", modelo: "ollama/x", nivel: "completo", ms: 1200, tokensEntrada: 800, tokensSalida: 120, herramientas: ["ver_catalogo"] });
    await registrarUso({ tenantId: T, origen: "agente", modelo: "ollama/x", nivel: "rapido", ms: 400, tokensEntrada: 200, tokensSalida: 40, cortada: true });
    await registrarUso({ tenantId: T, origen: "atajo" });
    await registrarUso({ tenantId: T, origen: "agente", ok: false });
    const u = await resumenDeUso(T, 30);
    ok(u.mensajes === 4 && u.atajos === 1 && u.conModelo === 3 && u.tokensEntrada === 1000 && u.tokensSalida === 160 && u.cortadas === 1 && u.fallidos === 1, `resumen de uso: ${JSON.stringify(u)}`);
    ok((await resumenDeUso("demo-no-existe", 30)).mensajes === 0, "otro negocio no ve este uso");
  } finally {
    for (const tabla of [schema.usoModelo, schema.auditoria, schema.cuentas, schema.contadoresPedido] as const) await db.delete(tabla).where(eq((tabla as typeof schema.usoModelo).tenantId, T));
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
