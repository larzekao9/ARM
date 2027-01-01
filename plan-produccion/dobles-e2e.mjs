#!/usr/bin/env node
// Dobles locales para E2E (10.3 / bloque E): Anthropic falso + Kapso falso.
// Uso: node plan-produccion/dobles-e2e.mjs [puerto_anthropic=18191] [puerto_kapso=18192]
import { createServer } from "node:http";

const PORT_ANTHROPIC = Number(process.argv[2] ?? 18191);
const PORT_KAPSO = Number(process.argv[3] ?? 18192);

const envios = [];

function leerJson(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

// 1. Fake Anthropic Messages API
const srvAnthropic = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  const body = await leerJson(req);
  const sysText = Array.isArray(body.system)
    ? body.system.map((s) => s.text || "").join("\n")
    : String(body.system || "");
  const receta = (body.tools || []).some((t) => t.name === "describir_lista")
    ? /PR_LLAVE/.test(JSON.stringify(body.messages))
      ? { titulo_desde: 1, titulo_hasta: 1, primera_fila: 2, filas_de_categoria: false, moneda: "desconocida", columnas: [["codigo", 1], ["codigo", 2], ["nombre", 3], ["ignorar", 4], ["precio", 5], ["precio", 6], ["categoria", 7], ["ignorar", 8]].map(([campo, indice]) => ({ campo, indice })) }
      : /Precio USD/.test(JSON.stringify(body.messages))
      ? { titulo_desde: 1, titulo_hasta: 1, primera_fila: 2, filas_de_categoria: false, moneda: "USD", columnas: [["nombre", 1], ["marca", 2], ["nombre", 3], ["precio", 4], ["stock", 5]].map(([campo, indice]) => ({ campo, indice })) }
      : { titulo_desde: 3, titulo_hasta: 3, primera_fila: 4, filas_de_categoria: true, moneda: "desconocida", columnas: [["codigo", 1], ["nombre", 2], ["nombre", 3], ["ignorar", 4], ["precio", 5], ["stock", 6]].map(([campo, indice]) => ({ campo, indice })) }
    : null;
  if (receta) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "msg_receta", type: "message", role: "assistant", model: body.model, content: [{ type: "tool_use", id: "tu_1", name: "describir_lista", input: receta }], stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 40, output_tokens: 18 } }));
    return;
  }
  // Extrae el nombre del agente del prompt del sistema (Sofía / Mateo / etc.)
  let quien = "Asistente";
  if (/Sof[ií]a/i.test(sysText)) quien = "Sofía";
  else if (/Mateo/i.test(sysText)) quien = "Mateo";
  const texto = `Hola, soy ${quien}. Con gusto le ayudo con nuestros productos.`;
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      id: `msg_fake_${Date.now()}`,
      type: "message",
      role: "assistant",
      model: body.model || "claude-sonnet-4-20250514",
      content: [{ type: "text", text: texto }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 40, output_tokens: 18 },
    }),
  );
});

// 2. Fake Kapso API (registra número de salida y contenido real)
const srvKapso = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT_KAPSO}`);
  if (req.method === "GET" && url.pathname === "/_envios") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ envios }));
    return;
  }
  if (req.method === "POST" && url.pathname === "/_reset") {
    envios.length = 0;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  const body = await leerJson(req);
  const m = url.pathname.match(/\/meta\/whatsapp\/v[\d.]+\/([^/]+)\/messages$/);
  if (req.method === "POST" && m) {
    const phoneNumberId = m[1];
    // Ignorar indicadores de lectura/escribiendo en el registro de mensajes enviados
    if (body.status !== "read") {
      const texto =
        body.text?.body ??
        body.interactive?.body?.text ??
        body.image?.caption ??
        (body.template?.name ? `[template:${body.template.name}]` : "");
      envios.push({
        phone_number_id: phoneNumberId,
        to: body.to || body.recipient || "",
        type: body.type || "",
        text: String(texto),
        ts: Date.now(),
      });
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ messages: [{ id: `wamid.out.${envios.length}` }] }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ data: [] }));
});

srvAnthropic.listen(PORT_ANTHROPIC, "127.0.0.1", () => {
  console.log(`Fake Anthropic listo en 127.0.0.1:${PORT_ANTHROPIC}`);
});
srvKapso.listen(PORT_KAPSO, "127.0.0.1", () => {
  console.log(`Fake Kapso listo en 127.0.0.1:${PORT_KAPSO}`);
});
