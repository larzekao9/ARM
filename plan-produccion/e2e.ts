/**
 * Recorrido de punta a punta (10.3 + bloque E) con ARM y Nova reales sobre bases temporales
 * y puertos 3104 / 8104, más dobles HTTP reales para Anthropic y Kapso.
 * Comprueba contenido y número de salida de cada negocio, pausa del dueño, suspensión/reactivación,
 * «Probar» sin filas nuevas y desconexión de B sin cruce con A.
 */
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { Client } from "pg";
import { crearNegocioYCuenta, cuentaPorEmail } from "../arm/src/models/cuentas";
import {
  cambiarServicioNegocio,
  consumirEnlaceUnUso,
  crearEnlaceUnUso,
  fijarAgenteEncendido,
  guardarAgenteConfig,
  registrarCobro,
} from "../arm/src/models/plataforma";
import { aplicarImportacion, filaLeidaAFilaExcel } from "../arm/src/casos-de-uso/excel-inventario";
import { aplicarReceta } from "../arm/src/casos-de-uso/receta-lista";
import { sincronizarNegocios } from "../arm/src/casos-de-uso/sincronizar-agente";
import {
  asignarNumeroWhatsappNova,
  desconectarWhatsappNova,
  estadoNegocioNova,
  llamarPlataformaNova,
} from "../arm/src/services/plataforma-nova";
import { firmarLlamadaAgente } from "../arm/src/services/canal-bandeja";
import { LISTAS } from "../scripts/fixtures/listas";

const NOVA_URL = process.env.AGENTE_URL!;
const SECRETO = process.env.AGENTE_SECRETO!;
const WH_SECRET = process.env.KAPSO_WEBHOOK_SECRET!;
const FAKE_KAPSO_URL = process.env.FAKE_KAPSO_URL!;
const NOVA_DB_URL = process.env.NOVA_DATABASE_URL!;
const ARM_DB_URL = process.env.DATABASE_URL!;

type EnvioKapso = { phone_number_id: string; to: string; type: string; text: string; ts: number };

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

function firmarKapso(cuerpo: string): string {
  return createHmac("sha256", WH_SECRET).update(cuerpo).digest("hex");
}

async function enviarWebhookKapso(event: string, payload: Record<string, unknown>, idem: string) {
  const cuerpo = JSON.stringify(payload);
  const res = await fetch(`${NOVA_URL}/webhooks/kapso`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Signature": firmarKapso(cuerpo),
      "X-Webhook-Event": event,
      "X-Idempotency-Key": idem,
    },
    body: cuerpo,
  });
  assert.equal(res.status, 200, `webhook ${event} respondió ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

async function enviosKapso(): Promise<EnvioKapso[]> {
  const r = await fetch(`${FAKE_KAPSO_URL}/_envios`);
  const j = (await r.json()) as { envios: EnvioKapso[] };
  return j.envios;
}

async function esperarEnvio(
  predicado: (e: EnvioKapso) => boolean,
  timeoutMs = 10_000,
): Promise<EnvioKapso> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    const lista = await enviosKapso();
    const encontrado = lista.find(predicado);
    if (encontrado) return encontrado;
    await espera(150);
  }
  const todos = await enviosKapso();
  throw new Error(`No llegó envío esperado a Kapso. Recibidos: ${JSON.stringify(todos)}`);
}

async function llamarBandeja(
  method: "GET" | "POST",
  ruta: string,
  tenantId: string,
  bodyObj?: Record<string, unknown>,
) {
  const cuerpo = bodyObj ? JSON.stringify(bodyObj) : "";
  const ts = String(Math.floor(Date.now() / 1000));
  const firma = firmarLlamadaAgente(SECRETO, ts, method, ruta, tenantId, cuerpo);
  const r = await fetch(`${NOVA_URL}${ruta}`, {
    method,
    headers: {
      ...(bodyObj ? { "Content-Type": "application/json" } : {}),
      "X-Tenant-Id": tenantId,
      "X-Arm-Timestamp": ts,
      "X-Arm-Signature": firma,
    },
    ...(bodyObj ? { body: cuerpo } : {}),
  });
  assert.equal(r.status, 200, `${method} ${ruta} respondió ${r.status}`);
  return (await r.json()) as Record<string, unknown>;
}

async function contarFilasDb(url: string, tablas: string[]): Promise<Record<string, number>> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const out: Record<string, number> = {};
    for (const t of tablas) {
      const r = await c.query(`SELECT count(*)::int AS n FROM "${t}"`);
      out[t] = Number(r.rows[0].n);
    }
    return out;
  } finally {
    await c.end();
  }
}

async function prepararNegocio(tag: string, nombreAgente: string, phoneNumberId: string) {
  const email = `e2e_${tag}_${Date.now()}@ejemplo.bo`;
  const alta = await crearNegocioYCuenta({
    nombreNegocio: `Ferretería ${tag}`,
    rubro: "Ferretería",
    nombre: `Dueño ${tag}`,
    email,
    clave: "clave-inicial-invisible-123",
    plan: "basico",
  });
  assert.equal(alta.ok, true);
  if (!alta.ok) throw new Error(alta.error);
  const tenantId = alta.tenantId;

  const cuenta = await cuentaPorEmail(email);
  assert.ok(cuenta);
  const inv = await crearEnlaceUnUso(cuenta.id, "invitacion", "admin@e2e.bo", tenantId);
  const usado = await consumirEnlaceUnUso(inv.token, "clave-dueno-nueva-123");
  assert.equal(usado.ok, true);

  const ferreteria = LISTAS[0];
  const leidas = aplicarReceta(ferreteria.filas, ferreteria.receta);
  const imp = await aplicarImportacion(tenantId, leidas.map(filaLeidaAFilaExcel), email, {
    preciosRevisados: true,
  });
  assert.equal(imp.creados, 3);

  await guardarAgenteConfig(tenantId, {
    nombre: nombreAgente,
    trato: "usted",
    atiende: "siempre",
    indicaciones: "Los lunes no hay delivery.",
  });
  await fijarAgenteEncendido(tenantId, true, email);

  const sync1 = await sincronizarNegocios({
    agenteUrl: NOVA_URL,
    agenteSecreto: SECRETO,
    soloTenantId: tenantId,
  });
  assert.equal(sync1.enviados, 1);

  const asig = await asignarNumeroWhatsappNova(tenantId, phoneNumberId, `+591 700-${tag}`, {
    agenteUrl: NOVA_URL,
    agenteSecreto: SECRETO,
  });
  assert.equal(asig.ok, true);

  const est = await estadoNegocioNova(tenantId, { agenteUrl: NOVA_URL, agenteSecreto: SECRETO });
  assert.equal(est.ok, true);
  if (est.ok) assert.equal(est.datos.canal.estado, "conectado");

  return tenantId;
}

async function main() {
  await fetch(`${FAKE_KAPSO_URL}/_reset`, { method: "POST" });

  // 1. Dos negocios a la vez: A (Sofía / PN_E2E_A) y B (Mateo / PN_E2E_B)
  const [tenantA, tenantB] = await Promise.all([
    prepararNegocio("A", "Sofía", "PN_E2E_A"),
    prepararNegocio("B", "Mateo", "PN_E2E_B"),
  ]);
  assert.notEqual(tenantA, tenantB);

  // 2. Ambos reciben mensajes a la vez → comprobar contenido (nombre del agente) y número de salida
  await Promise.all([
    enviarWebhookKapso(
      "whatsapp.message.received",
      {
        phone_number_id: "PN_E2E_A",
        conversation: { id: "conv_A", phone_number: "+59171000001", phone_number_id: "PN_E2E_A" },
        message: {
          id: "wamid_in_A_1",
          from: "+59171000001",
          type: "text",
          timestamp: String(Math.floor(Date.now() / 1000)),
          text: { body: "Hola, ¿tienen martillos?" },
          kapso: { direction: "inbound" },
        },
      },
      "ik_A_1",
    ),
    enviarWebhookKapso(
      "whatsapp.message.received",
      {
        phone_number_id: "PN_E2E_B",
        conversation: { id: "conv_B", phone_number: "+59171000002", phone_number_id: "PN_E2E_B" },
        message: {
          id: "wamid_in_B_1",
          from: "+59171000002",
          type: "text",
          timestamp: String(Math.floor(Date.now() / 1000)),
          text: { body: "Hola, ¿qué venden?" },
          kapso: { direction: "inbound" },
        },
      },
      "ik_B_1",
    ),
  ]);

  const envA = await esperarEnvio((e) => e.to === "+59171000001");
  const envB = await esperarEnvio((e) => e.to === "+59171000002");
  assert.equal(envA.phone_number_id, "PN_E2E_A", "A debe salir por PN_E2E_A");
  assert.ok(envA.text.includes("Sofía"), `Respuesta de A debe mencionar Sofía, fue: ${envA.text}`);
  assert.ok(!envA.text.includes("Mateo"), "Respuesta de A no debe mencionar Mateo");

  assert.equal(envB.phone_number_id, "PN_E2E_B", "B debe salir por PN_E2E_B");
  assert.ok(envB.text.includes("Mateo"), `Respuesta de B debe mencionar Mateo, fue: ${envB.text}`);
  assert.ok(!envB.text.includes("Sofía"), "Respuesta de B no debe mencionar Sofía");
  console.log("✅ E2E 1: ambos negocios respondieron con su nombre y su propio número.");

  // 3. Silencio tras contestar el dueño desde su celular + bandeja muestra "Celular del negocio"
  const rEco = await enviarWebhookKapso(
    "whatsapp.message.sent",
    {
      phone_number_id: "PN_E2E_A",
      conversation: { id: "conv_A", phone_number: "+59171000001", phone_number_id: "PN_E2E_A" },
      message: {
        id: "wamid_eco_A",
        from: "59199999999",
        type: "text",
        timestamp: String(Math.floor(Date.now() / 1000)),
        text: { body: "Hola, te atiende el dueño" },
        kapso: { direction: "outbound", origin: "business_app" },
      },
    },
    "ik_eco_A",
  );
  assert.equal(rEco.status, "owner_reply");

  const antesPausaA = (await enviosKapso()).filter((e) => e.to === "+59171000001").length;
  await enviarWebhookKapso(
    "whatsapp.message.received",
    {
      phone_number_id: "PN_E2E_A",
      conversation: { id: "conv_A", phone_number: "+59171000001", phone_number_id: "PN_E2E_A" },
      message: {
        id: "wamid_in_A_2",
        from: "+59171000001",
        type: "text",
        timestamp: String(Math.floor(Date.now() / 1000)),
        text: { body: "¿Seguimos hablando?" },
        kapso: { direction: "inbound" },
      },
    },
    "ik_A_2",
  );
  await espera(1200);
  const despuesPausaA = (await enviosKapso()).filter((e) => e.to === "+59171000001").length;
  assert.equal(despuesPausaA, antesPausaA, "Nova debe guardar silencio tras contestar el dueño");

  // Comprobar D1 en bandeja real y devolver al agente
  const listaA = (await llamarBandeja("GET", "/arm/bandeja/conversaciones", tenantA)) as {
    conversaciones: Array<{ id: string; estado: string; tomadaPor: string | null }>;
  };
  assert.equal(listaA.conversaciones[0].estado, "tomada");
  assert.equal(listaA.conversaciones[0].tomadaPor, "Celular del negocio");
  const convIdA = listaA.conversaciones[0].id;
  await llamarBandeja("POST", `/arm/bandeja/conversaciones/${convIdA}/devolver`, tenantA, {
    usuario: "duenoA",
  });
  console.log("✅ E2E 2: silencio tras respuesta del dueño y devolución al agente verificados.");

  // 4. Suspender negocio A → derivación a persona; reactivar → vuelve a responder con Sofía
  await registrarCobro({
    tenantId: tenantA,
    planId: "basico",
    montoBs: 199,
    metodo: "qr",
    referencia: "E2E-A",
    desde: "2026-12-01",
    hasta: "2027-01-01",
    idempotencia: randomUUID(),
    registradoPor: "admin@e2e.bo",
  });
  await cambiarServicioNegocio(tenantA, "suspendido", "pago_vencido", "admin@e2e.bo");
  await sincronizarNegocios({ agenteUrl: NOVA_URL, agenteSecreto: SECRETO, soloTenantId: tenantA });

  const antesSusp = (await enviosKapso()).length;
  await enviarWebhookKapso(
    "whatsapp.message.received",
    {
      phone_number_id: "PN_E2E_A",
      conversation: { id: "conv_A", phone_number: "+59171000001", phone_number_id: "PN_E2E_A" },
      message: {
        id: "wamid_in_A_3",
        from: "+59171000001",
        type: "text",
        timestamp: String(Math.floor(Date.now() / 1000)),
        text: { body: "Quiero hacer un pedido" },
        kapso: { direction: "inbound" },
      },
    },
    "ik_A_3",
  );
  const envSusp = await esperarEnvio(
    (e) => e.to === "+59171000001" && e.phone_number_id === "PN_E2E_A" && !e.text.includes("Sofía"),
  );
  assert.ok(antesSusp >= 2 && envSusp.text.length > 5, "Suspendido debe derivar con mensaje fijo");

  // Reactivar negocio A y devolver chat al agente
  await cambiarServicioNegocio(tenantA, "activo", null, "admin@e2e.bo");
  await sincronizarNegocios({ agenteUrl: NOVA_URL, agenteSecreto: SECRETO, soloTenantId: tenantA });
  await llamarBandeja("POST", `/arm/bandeja/conversaciones/${convIdA}/devolver`, tenantA, {
    usuario: "duenoA",
  });

  const tsReact = Date.now();
  await enviarWebhookKapso(
    "whatsapp.message.received",
    {
      phone_number_id: "PN_E2E_A",
      conversation: { id: "conv_A", phone_number: "+59171000001", phone_number_id: "PN_E2E_A" },
      message: {
        id: "wamid_in_A_4",
        from: "+59171000001",
        type: "text",
        timestamp: String(Math.floor(Date.now() / 1000)),
        text: { body: "¿Ya atienden de nuevo?" },
        kapso: { direction: "inbound" },
      },
    },
    "ik_A_4",
  );
  const envReact = await esperarEnvio(
    (e) => e.to === "+59171000001" && e.ts >= tsReact && e.text.includes("Sofía"),
  );
  assert.equal(envReact.phone_number_id, "PN_E2E_A");
  console.log("✅ E2E 3: derivación al suspender y respuesta normal al reactivar verificadas.");

  // 5. «Probar» devuelve respuesta de Sofía y deja 0 filas nuevas en ambas bases
  const tablasNova = ["conversations", "inbox_messages", "outbox_messages", "turn_traces"];
  const tablasArm = ["pedidos"];
  const antesNova = await contarFilasDb(NOVA_DB_URL, tablasNova);
  const antesArm = await contarFilasDb(ARM_DB_URL, tablasArm);

  const prob = await llamarPlataformaNova<{ texto: string }>(
    tenantA,
    "/probar",
    { texto: "Hola, ¿tienen martillos?", historial: [], estado: {}, agente: { nombre: "Sofía" } },
    { agenteUrl: NOVA_URL, agenteSecreto: SECRETO, timeoutMs: 10_000 },
  );
  assert.equal(prob.ok, true, `Probar falló: ${!prob.ok ? prob.mensaje : ""}`);
  if (prob.ok) assert.ok(prob.datos.texto.includes("Sofía"), `Probar respondió: ${prob.datos.texto}`);

  const despuesNova = await contarFilasDb(NOVA_DB_URL, tablasNova);
  const despuesArm = await contarFilasDb(ARM_DB_URL, tablasArm);
  assert.deepEqual(despuesNova, antesNova, "«Probar» no debe escribir filas en Nova");
  assert.deepEqual(despuesArm, antesArm, "«Probar» no debe escribir filas en ARM");
  console.log("✅ E2E 4: «Probar» respondió con Sofía y dejó 0 filas nuevas en ambas bases.");

  // 6. Negocio B se desconecta → nadie atiende ni escribe por él desde el número de A
  const descB = await desconectarWhatsappNova(tenantB, {
    agenteUrl: NOVA_URL,
    agenteSecreto: SECRETO,
  });
  assert.equal(descB.ok, true);

  const enviosAntesDescB = (await enviosKapso()).length;
  const rDescB = await enviarWebhookKapso(
    "whatsapp.message.received",
    {
      phone_number_id: "PN_E2E_B",
      conversation: { id: "conv_B", phone_number: "+59171000002", phone_number_id: "PN_E2E_B" },
      message: {
        id: "wamid_in_B_desc",
        from: "+59171000002",
        type: "text",
        timestamp: String(Math.floor(Date.now() / 1000)),
        text: { body: "¿Hola?" },
        kapso: { direction: "inbound" },
      },
    },
    "ik_B_desc",
  );
  assert.equal(rDescB.status, "ignored", "Canal desconectado de B debe ser ignorado");
  await espera(1000);
  const enviosDespuesDescB = (await enviosKapso()).length;
  assert.equal(
    enviosDespuesDescB,
    enviosAntesDescB,
    "Ningún mensaje debe salir por A ni por B cuando B está desconectado",
  );
  console.log("✅ E2E 5: negocio B desconectado no se atiende ni sale por el número de A.");

  console.log(`\n✅ E2E COMPLETO OK (${tenantA} y ${tenantB}).`);
}

main().catch((e) => {
  console.error("❌ E2E falló:", e);
  process.exit(1);
});
