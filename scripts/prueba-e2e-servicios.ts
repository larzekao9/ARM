/**
 * PRUEBA DE PUNTA A PUNTA ENTRE SERVICIOS (F1.4c). La corre scripts/e2e-servicios.sh, que levanta el ARM y Nova como dos servidores.
 *   FASE=con-nova  : el chat de prueba del dueño viaja ARM → Nova → ARM (HTTP en los dos sentidos).
 *   FASE=sin-nova  : con Nova apagada, el ARM sigue funcionando y «Probar mi agente» responde 503 sin romperse.
 */
import { crearToken } from "../arm/src/controllers/sesion";

const ARM = process.env.E2E_ARM_URL ?? "http://localhost:3100";
const NOVA = process.env.E2E_NOVA_URL ?? "http://localhost:3200";
const CLAVE_NOVA = process.env.NOVA_SERVICE_KEY ?? "";
const TENANT = "demo-contrato-a"; // lo siembra prueba:contrato-arm en la base del ARM
const FASE = process.env.FASE ?? "con-nova";

let fallos = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

const cuerpoChat = (texto: string) => JSON.stringify({ id: "x", trigger: "submit-message", sessionId: `e2e-${Date.now().toString(36)}-abc`, messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: texto }] }] });
const cookie = () => `nova_panel=${crearToken({ usuario: "e2e", tenantId: TENANT, rol: "dueno" })}`;

async function main() {
  if (FASE === "con-nova") {
    // ---- API de chat de Nova: candados ----
    const sinClave = await fetch(`${NOVA}/api/nova/v1/chat`, { method: "POST", headers: { "x-tenant-id": TENANT, "content-type": "application/json" }, body: cuerpoChat("hola") });
    ok(sinClave.status === 401, `Nova: sin clave de servicio → 401 (recibido ${sinClave.status})`);
    const claveMala = await fetch(`${NOVA}/api/nova/v1/chat`, { method: "POST", headers: { authorization: "Bearer otra", "x-tenant-id": TENANT, "content-type": "application/json" }, body: cuerpoChat("hola") });
    ok(claveMala.status === 401, `Nova: clave incorrecta → 401 (recibido ${claveMala.status})`);
    const sinTenant = await fetch(`${NOVA}/api/nova/v1/chat`, { method: "POST", headers: { authorization: `Bearer ${CLAVE_NOVA}`, "content-type": "application/json" }, body: cuerpoChat("hola") });
    ok(sinTenant.status === 400, `Nova: sin X-Tenant-Id → 400 (recibido ${sinTenant.status})`);
    const tenantMalo = await fetch(`${NOVA}/api/nova/v1/chat`, { method: "POST", headers: { authorization: `Bearer ${CLAVE_NOVA}`, "x-tenant-id": "../etc", "content-type": "application/json" }, body: cuerpoChat("hola") });
    ok(tenantMalo.status === 400, `Nova: X-Tenant-Id inválido → 400 (recibido ${tenantMalo.status})`);

    // ---- Nova responde (atajo por código: no usa el modelo), con los datos del ARM por HTTP ----
    const directo = await fetch(`${NOVA}/api/nova/v1/chat`, { method: "POST", headers: { authorization: `Bearer ${CLAVE_NOVA}`, "x-tenant-id": TENANT, "content-type": "application/json" }, body: cuerpoChat("¿A qué hora abren?") });
    const flujoDirecto = await directo.text();
    ok(directo.status === 200 && flujoDirecto.includes("text-delta"), `Nova responde por su API de chat con la clave y el negocio del encabezado (${directo.status})`);

    // ---- «Probar mi agente» del ARM: sesión → proxy → Nova ----
    const sinSesion = await fetch(`${ARM}/api/probar`, { method: "POST", headers: { "content-type": "application/json" }, body: cuerpoChat("hola") });
    ok(sinSesion.status === 401, `ARM /api/probar: sin sesión del dueño → 401 (recibido ${sinSesion.status})`);
    const conSesion = await fetch(`${ARM}/api/probar`, { method: "POST", headers: { cookie: cookie(), "content-type": "application/json" }, body: cuerpoChat("¿A qué hora abren?") });
    const flujoProxy = await conSesion.text();
    ok(conSesion.status === 200 && flujoProxy.includes("text-delta"), `ARM /api/probar → Nova: el chat de prueba del dueño responde por HTTP (${conSesion.status})`);
    const hist = await fetch(`${ARM}/api/probar?sessionId=e2e-historial-abc`, { headers: { cookie: cookie() } });
    ok(hist.status === 200 && Array.isArray(await hist.json()), "ARM /api/probar (GET): historial reenviado desde Nova");
  } else {
    // ---- Nova apagada: el ARM sigue en pie ----
    const login = await fetch(`${ARM}/panel/login`);
    ok(login.status === 200, `ARM con Nova apagada: la pantalla del panel carga (${login.status})`);
    const api = await fetch(`${ARM}/api/arm/v1/obtenerNegocio`, { method: "POST", headers: { authorization: `Bearer ${process.env.ARM_SERVICE_KEY}`, "x-tenant-id": TENANT, "content-type": "application/json" }, body: "{}" });
    ok(api.status === 200, `ARM con Nova apagada: su API del contrato responde (${api.status})`);
    const probar = await fetch(`${ARM}/api/probar`, { method: "POST", headers: { cookie: cookie(), "content-type": "application/json" }, body: cuerpoChat("hola") });
    const texto = await probar.text();
    ok(probar.status === 503 && !/ECONN|stack|at \w+/i.test(texto), `ARM con Nova apagada: «Probar mi agente» responde 503 sin detalles internos (${probar.status})`);
  }
  console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
  process.exit(fallos === 0 ? 0 : 1);
}
main().catch((e) => {
  console.error("FALLÓ", e);
  process.exit(1);
});
