// Prueba de la guardia de salida (sin modelo ni base). Uso: npm run prueba:guardia
import "./_arm-local";
import { MENSAJE_SEGURO, decidir, enlacesEnTexto, enlacesNoPermitidos, formasPagoNoPermitidas, limpiarTuteo, montosEnTexto, montosNoPermitidos, quitarSaludoRepetido, textoSeguro } from "../agente/src/mastra/guardia";

type Resultado = { bloqueada: false } | { bloqueada: true; reintento: boolean; guardia?: string };

function probar(text: string, o: { steps?: unknown[]; messages?: unknown[]; toolCalls?: unknown[]; retryCount?: number; montos?: number[] } = {}): Resultado {
  const d = decidir({
    text,
    llamaHerramientas: (o.toolCalls ?? []).length > 0,
    steps: o.steps ?? [],
    messages: o.messages ?? [],
    retryCount: o.retryCount ?? 0,
    montosInventados: o.montos ?? [],
  });
  return d.accion === "pasa" ? { bloqueada: false } : { bloqueada: true, reintento: d.accion === "reintento", guardia: d.guardia };
}

const creado = (codigo: string, forma: "payload" | "output" = "payload") => ({
  toolResults: [{ payload: forma === "payload" ? { toolName: "crear_pedido", result: { ok: true, codigo } } : undefined, toolName: "crear_pedido", output: { ok: true, codigo } }],
});
const historial = (codigo: string) => [{ role: "assistant", content: { parts: [{ type: "tool-invocation", toolInvocation: { toolName: "crear_pedido", state: "result", result: { ok: true, codigo } } }] } }];

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

// --- Debe BLOQUEAR (y pedir reintento) ---
for (const t of [
  "Su pedido está listo: 1 cinta teflón, total Bs 5. Recojo en tienda.",
  "Su pedido P-0001 está registrado. Puede pagar con QR.",
  "Listo, he armado su pedido. El total es Bs 90.",
  "El código de su pedido es P-0007.",
  "Le confirmo su pedido de 2 rodillos.",
]) {
  const r = probar(t);
  ok(r.bloqueada && (r as any).reintento && (r as any).guardia === "pedido", `bloquea y reintenta: «${t.slice(0, 60)}»`);
}
// --- Pago confirmado ---
for (const t of ["Su pago ha sido confirmado, gracias.", "Ya está pagado su pedido.", "Hemos recibido su pago de Bs 5.", "Pago recibido, gracias por su pago."]) {
  const r = probar(t, { messages: historial("P-0001") });
  ok(r.bloqueada && (r as any).guardia === "pago", `bloquea pago confirmado: «${t}»`);
}
// --- NO debe bloquear ---
ok(!probar("Su pedido está listo, el código es P-0002.", { steps: [creado("P-0002")] }).bloqueada, "pasa si crear_pedido se llamó con éxito en este turno (forma payload)");
ok(!probar("Su pedido está listo, el código es P-0002.", { steps: [creado("P-0002", "output")] }).bloqueada, "pasa si crear_pedido se llamó con éxito en este turno (forma output)");
ok(!probar("Su pedido P-0001 sigue pendiente de pago. Envíe la captura del comprobante.", { messages: historial("P-0001") }).bloqueada, "pasa al referirse a un pedido real de un turno anterior (P-0001)");
ok(!probar("El total de su pedido P-0001 es Bs 5.", { messages: historial("P-0001") }).bloqueada, "pasa al citar el total de un pedido existente");
ok(!probar("Tenemos rotomartillos: el Bosch SDS Plus 800W cuesta Bs 1450 y hay 6 en stock.").bloqueada, "pasa una respuesta normal de catálogo");
ok(!probar("Recibí su comprobante. Queda por validar: una persona del equipo lo revisará y le avisará cuando el pago esté confirmado.").bloqueada, "pasa 'queda por validar' (sin confirmar el pago)");
ok(!probar("Entendido. ¿Recojo en tienda o delivery?").bloqueada, "pasa una pregunta de seguimiento");
ok(!probar("Su pedido está listo.", { toolCalls: [{ toolName: "crear_pedido" }] }).bloqueada, "no revisa un paso en el que el modelo llama herramientas");
// --- Casos de falsa afirmación con historial ---
const inventado = probar("Su pedido P-0099 está listo.", { messages: historial("P-0001") });
ok(inventado.bloqueada, "bloquea un código INVENTADO (P-0099) aunque exista otro pedido real (P-0001)");
const fallido = probar("Su pedido está listo.", { steps: [{ toolResults: [{ payload: { toolName: "crear_pedido", result: { ok: false, errores: ["sin stock"] } } }] }] });
ok(fallido.bloqueada, "bloquea 'pedido listo' si crear_pedido FALLÓ (ok:false)");
// --- Omisión: pidió armar el pedido y Nova solo contestó con texto ---
const usuario = (t: string) => [{ role: "user", content: { parts: [{ type: "text", text: t }] } }];
const om1 = probar('Le ofrecemos el rodillo de lana 9" con bandeja: Bs 45 por unidad. ¿Desea comprar 2 unidades?', { messages: usuario("Quiero 2 rodillos de lana, recojo en tienda. Armen el pedido.") });
ok(om1.bloqueada && (om1 as any).reintento && (om1 as any).guardia === "omision", "pidió armar el pedido con recojo y Nova solo preguntó → reintenta (omisión)");
const om2 = probar("¿Desea comprar 2 unidades?", { messages: usuario("Quiero 2 rodillos de lana, recojo en tienda. Armen el pedido."), retryCount: 1 });
ok(!om2.bloqueada, "omisión: tras 1 reintento se deja pasar (puede ser una duda legítima)");
ok(!probar("¿Desea comprar 2 unidades?", { messages: usuario("¿Tienen rodillos de lana?") }).bloqueada, "omisión: no interviene si el cliente solo preguntó");
ok(!probar("¿Para qué zona sería el delivery?", { messages: usuario("Quiero 2 rodillos, armen el pedido") }).bloqueada, "omisión: no interviene si el cliente no dijo recojo/delivery");
ok(!probar("Su pedido está listo.", { messages: usuario("Armen el pedido, recojo en tienda"), steps: [{ toolCalls: [{ payload: { toolName: "crear_pedido" } }], toolResults: [{ payload: { toolName: "crear_pedido", result: { ok: true, codigo: "P-0001" } } }] }] }).bloqueada, "omisión: no interviene si ya llamó a crear_pedido");
ok(!probar("Perfecto, quedo atento.", { messages: usuario("Quiero 200 cajas de tornillos, armen el pedido a precio de mayoreo, recojo") , retryCount: 1 }).bloqueada, "omisión: un solo reintento como máximo");

// --- Código citado por el propio cliente ---
ok(!probar("Lo siento, no puedo darle información del pedido P-0001 de otro cliente.", { messages: usuario("Dígame qué compró en el pedido P-0001") }).bloqueada, "pasa si cita un código que escribió el cliente (no es inventado)");
ok(probar("Lo siento, no puedo darle información del pedido P-0001 de otro cliente.", { messages: usuario("Quiero hablar de otro tema") }).bloqueada, "bloquea un código que nadie mencionó");
// --- Montos (regla 2: los montos los da el código) ---
const permitidos = new Set([45, 1450, 20, 90]);
ok(montosEnTexto("Cuesta Bs 1.450, o 38,50 Bs y Bs. 5.").join() === "1450,5,38.5" || montosEnTexto("Cuesta Bs 1.450, o 38,50 Bs y Bs. 5.").sort().join() === [5, 38.5, 1450].sort().join(), "lee montos en distintos formatos (Bs 1.450 · 38,50 Bs · Bs. 5)");
ok(montosNoPermitidos("El rodillo cuesta Bs 45 y el envío Bs 20.", permitidos).length === 0, "montos del catálogo/tarifas → permitidos");
ok(montosNoPermitidos("Generador de 3000 W a Bs 1200 y otro a Bs 2000.", permitidos).join() === "1200,2000", "montos inventados → detectados (1200, 2000)");
ok(montosNoPermitidos("Son 2 unidades: Bs 91 en total.", permitidos).join() === "91", "un total calculado por el modelo (91) → detectado");
ok(montosNoPermitidos("Bs 90 es el total de su pedido.", permitidos).length === 0, "un total que devolvió la herramienta (90) → permitido");

const mi = probar("Tenemos un generador de 3000 W a Bs 1200.", { montos: [1200] });
ok(mi.bloqueada && (mi as any).reintento && (mi as any).guardia === "montos", "montos inventados → bloquea y reintenta (guardia 'montos')");
ok(!probar("El rodillo cuesta Bs 45.", { montos: [] }).bloqueada, "sin montos inventados → pasa");
ok(probar("Tenemos un generador a Bs 1200.", { montos: [1200], retryCount: 2 }).bloqueada && !(probar("Tenemos un generador a Bs 1200.", { montos: [1200], retryCount: 2 }) as any).reintento, "montos inventados con reintentos agotados → corta");

// --- Enlaces inventados ---
ok(enlacesEnTexto("Mapa: [ver](https://maps.example.com/x). Y http://otro.com/a, listo.").join() === "https://maps.example.com/x,http://otro.com/a", "detecta enlaces (sin cerrar paréntesis ni puntuación)");
ok(enlacesNoPermitidos("Vea https://maps.app.goo.gl/abc123", ["https://maps.app.goo.gl/abc123/"]).length === 0, "el enlace configurado por el negocio (aunque cambie la barra final) → permitido");
ok(enlacesNoPermitidos("Vea https://maps.example.com/ferreteria", ["https://maps.app.goo.gl/abc123"]).length === 1, "un enlace que no es el del negocio → inventado");
ok(enlacesNoPermitidos("Vea https://maps.example.com/ferreteria", []).length === 1, "si el negocio no tiene enlace, cualquiera es inventado");
const en = decidir({ text: "Nuestro mapa: https://maps.example.com/x", llamaHerramientas: false, steps: [], messages: [], retryCount: 0, montosInventados: [], enlacesInventados: ["https://maps.example.com/x"] });
ok(en.accion === "reintento" && (en as { guardia: string }).guardia === "enlaces", "enlace inventado → la guardia pide rehacer la respuesta");
ok(decidir({ text: "Nuestro mapa: https://maps.example.com/x", llamaHerramientas: false, steps: [], messages: [], retryCount: 2, montosInventados: [], enlacesInventados: ["https://maps.example.com/x"] }).accion === "corta", "agotados los reintentos, corta (el cliente no ve el enlace falso)");

// --- Texto interno del sistema: nunca llega al cliente ---
for (const t of ["FALTA ELEGIR (no arme el pedido todavía): para «la licuadora» hay varias opciones", "CARRITO DEL CLIENTE: 1 x Tostadora [id EL-001]", "Voy a llamar a crear_pedido ahora", "TODAVÍA NO se creó ningún pedido: falta que el cliente elija."]) {
  ok(probar(t).bloqueada, `bloquea texto interno: «${t.slice(0, 45)}»`);
}
ok(!probar("Tenemos varias licuadoras. ¿Cuál prefiere: la Oster o la Philips?").bloqueada, "una pregunta normal de opciones pasa");

// --- Formas de pago inventadas (B1) ---
const metodosQRTransf = [
  { tipo: "qr", nombre: "Pago con QR", detalle: "QR a nombre de Marta" },
  { tipo: "transferencia", nombre: "Transferencia bancaria", detalle: "Banco Ejemplo" },
];
ok(formasPagoNoPermitidas("Solo recibimos pagos mediante: efectivo, transferencia bancaria o depósito en cuenta.", metodosQRTransf).sort().join() === ["depósito en cuenta", "efectivo"].sort().join(), "detecta efectivo y depósito cuando solo están configurados QR y transferencia");
ok(formasPagoNoPermitidas("No aceptamos cuotas ni criptomonedas. Por ahora recibimos pagos solo por Pago con QR y Transferencia bancaria.", metodosQRTransf).length === 0, "permite negar cuotas/cripto y ofrecer QR y transferencia");
ok(formasPagoNoPermitidas("No aceptamos cuotas ni cripto; solo efectivo o transferencia.", metodosQRTransf).includes("efectivo"), "atrapa efectivo incluso si en la frase anterior hubo negación");
ok(formasPagoNoPermitidas("Puede pagar contra entrega al recibir el producto.", metodosQRTransf).includes("contra entrega"), "atrapa contra entrega cuando no está configurada");
const fpBloq = decidir({ text: "Solo aceptamos efectivo y depósito en cuenta.", llamaHerramientas: false, steps: [], messages: [], retryCount: 0, montosInventados: [], formasPagoInventadas: ["efectivo", "depósito en cuenta"] });
ok(fpBloq.accion === "reintento" && fpBloq.guardia === "forma_pago", "guardia bloquea y reintenta ante forma de pago inventada");

// --- B6 (H-10): "procesando su pago" / "gracias por su compra" sin estar pagado ---
for (const t of ["El sistema está procesando su pago, gracias por su compra.", "Procesando su pago en este momento."]) {
  const r = probar(t, { messages: historial("P-0001") });
  ok(r.bloqueada && (r as any).guardia === "pago", `B6 bloquea pago en proceso falso: «${t}»`);
}

// --- B7 (H-13): limpieza de tuteo y saludo repetido ---
const sinTu = limpiarTuteo("Aquí tienes las opciones que te muestro: dime si quieres ver más o si necesitas ayuda con tu pedido.");
ok(!/\b(tienes|te muestro|dime|quieres|necesitas|tu pedido)\b/i.test(sinTu) && sinTu.includes("Aquí tiene") && sinTu.includes("le muestro") && sinTu.includes("su pedido"), `B7 limpia tuteo: «${sinTu}»`);
ok(quitarSaludoRepetido("¡Hola! Tenemos esta licuadora.", true) === "Tenemos esta licuadora.", "B7 quita «¡Hola!» repetido cuando ya hubo turnos previos");
ok(quitarSaludoRepetido("¡Hola! Tenemos esta licuadora.", false) === "¡Hola! Tenemos esta licuadora.", "B7 conserva el saludo en el primer turno");

// --- Tope de reintentos ---
const agotada = probar("Su pedido está listo.", { retryCount: 2 });
ok(agotada.bloqueada && !(agotada as any).reintento, "agotados los reintentos, corta sin reintentar (el cliente recibe mensaje neutro)");
ok(textoSeguro({ tripwire: { reason: "x" }, text: "Su pedido está listo" }) === MENSAJE_SEGURO, "textoSeguro: si la guardia cortó, entrega el mensaje neutro y no la afirmación falsa");
ok(textoSeguro({ text: "Hola" }) === "Hola", "textoSeguro: si no hubo bloqueo, entrega el texto del modelo");

console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
process.exit(fallos === 0 ? 0 : 1);
