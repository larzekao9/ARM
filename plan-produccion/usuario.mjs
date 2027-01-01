#!/usr/bin/env node
// Usa el sistema como una persona: toca los botones reales y comprueba lo que queda EN PANTALLA después.
// Chrome propio sin ventana. Uso: ADMIN_COOKIE=… node plan-produccion/usuario.mjs http://localhost:3104 <carpeta de listas> [capturas]
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const B = (process.argv[2] ?? "").replace(/\/$/, ""), LISTAS = process.argv[3], CAP = process.argv[4];
if (!/^http:\/\/localhost:\d+$/.test(B) || /:(3000|8000)$/.test(B) || !process.env.ADMIN_COOKIE) { console.error("Indique la copia de prueba y ADMIN_COOKIE."); process.exit(2); }
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(join(tmpdir(), "arm-usuario-"));
const chrome = spawn(process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--remote-debugging-port=9353", `--user-data-dir=${perfil}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
let mal = 0, n = 0, ws;
const pend = new Map(), errores = [];
const cdp = (method, params = {}) => new Promise((r) => { pend.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (e) => { const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "error JS"); return r.result.value; };
const J = JSON.stringify;
const hasta = async (cond, que, seg = 15) => {
  for (let i = 0; i < seg * 5; i++) { if (await js(`return !!(${cond})`).catch(() => false)) return; await espera(200); }
  throw new Error(`no pasó: ${que}. En ${await js("return location.pathname + ' | ' + document.body.innerText.replace(/\\s+/g,' ').slice(0,700)")}`);
};
const ve = (t, seg) => hasta(`document.body.innerText.includes(${J(t)})`, `ver «${t}»`, seg);
const noVe = (t, seg) => hasta(`!document.body.innerText.includes(${J(t)})`, `dejar de ver «${t}»`, seg);
const ir = async (ruta) => { await cdp("Page.navigate", { url: ruta.startsWith("http") ? ruta : B + ruta }); await espera(300); await hasta("document.readyState==='complete' && document.querySelector('h1')", `abrir ${ruta}`); await espera(900); };
const BOTON = (t) => `[...document.querySelectorAll('button,summary')].find(b=>b.innerText.trim()===${J(t)} && b.getBoundingClientRect().height>0)`;
const toca = async (t) => { await hasta(`${BOTON(t)} && !${BOTON(t)}.disabled`, `botón «${t}» disponible`); await js(`const b=${BOTON(t)}; b.scrollIntoView({block:'center'}); b.click()`); await espera(250); };
/** Llena campos del formulario que contiene el botón indicado. */
const llena = async (boton, datos) => {
  for (const [k, v] of Object.entries(datos)) await js(`const f=${BOTON(boton)}.closest('form'); const c=f.querySelector('[name=${k}]'); if(!c) throw new Error('falta el campo ${k}');
    const p=c.tagName==='SELECT'?HTMLSelectElement:c.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype,'value').set.call(c,${J(v)}); c.dispatchEvent(new Event(c.tagName==='SELECT'?'change':'input',{bubbles:true}))`);
};
const sube = async (archivo) => { const { root } = await cdp("DOM.getDocument"); const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector: "input[type=file]" }); await cdp("DOM.setFileInputFiles", { nodeId, files: [join(LISTAS, archivo)] }); };
const foto = async (nombre) => { if (CAP) writeFileSync(join(CAP, `usuario-${nombre}.png`), Buffer.from((await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true })).data, "base64")); };
const paso = async (nombre, fn) => { try { await fn(); console.log(`✅ ${nombre}`); } catch (e) { mal++; console.log(`❌ ${nombre}: ${e.message}`); await foto(`fallo-${mal}`).catch(() => {}); } };
const u = Date.now();

try {
  let t; for (let i = 0; i < 60 && !t; i++) { await espera(200); t = await fetch("http://127.0.0.1:9353/json").then((r) => r.json()).then((l) => l.find((x) => x.type === "page")).catch(() => null); }
  ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) pend.get(m.id)?.(m.result ?? {}); else if (m.method === "Runtime.exceptionThrown") errores.push(m.params.exceptionDetails.exception?.description ?? "error"); };
  await cdp("Runtime.enable"); await cdp("Page.enable"); await cdp("DOM.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp("Network.setCookie", { name: "arm_admin", value: process.env.ADMIN_COOKIE, url: B, path: "/admin", httpOnly: true });

  let invitacion = "", ficha = "";
  await paso("el administrador crea un negocio y recibe la invitación", async () => {
    await ir("/admin/negocios"); await toca("Crear negocio");
    await llena("Crear negocio y generar invitación", { nombreNegocio: `Electro Usuario ${u}`, rubro: "Electrodomésticos", nombre: "Rosa", email: `rosa_${u}@ejemplo.bo`, plan: "basico", venceEn: new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10) });
    await toca("Crear negocio y generar invitación"); await hasta("/\\/acceso\\/[\\w-]+/.test(document.body.innerText)", "enlace de invitación");
    invitacion = await js("return document.body.innerText.match(/\\/acceso\\/[\\w-]+/)[0]");
    await ir(`/admin/negocios?q=${u}`); ficha = await js("return [...document.querySelectorAll('a')].map(a=>a.getAttribute('href')).find(h=>/^\\/admin\\/negocios\\/.+/.test(h||''))");
  });
  await paso("el dueño usa la invitación, elige su clave y entra", async () => {
    await ir(invitacion); const b = await js("return [...document.querySelectorAll('form button')].pop().innerText.trim()");
    const campos = await js("return [...document.querySelectorAll('form input[type=password]')].map(i=>i.name)"); await llena(b, Object.fromEntries(campos.map((c) => [c, "clave-de-rosa-2027"]))); await toca(b);
    await hasta("location.pathname.startsWith('/panel') && document.querySelector('h1')", "entrar al panel");
  });
  await paso("sube una lista con grupos: ve lo entendido, confirma y quedan 3 productos", async () => {
    await ir("/panel/catalogo/importar"); await sube("ferreteria.xlsx"); await ve("Así entendimos su lista", 65); await ve("Martillo 16 oz"); await foto("entendido");
    await hasta("(()=>{const a=document.querySelector('aside a[href=\"/panel/configuracion\"]').getBoundingClientRect();return a.bottom<=innerHeight-60})()", "ver Configuración en el menú sin desplazar");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true }); await espera(400); await foto("entendido-celular");
    const sobra = await js("return document.documentElement.scrollWidth-document.documentElement.clientWidth"); const chicos = await js("return [...document.querySelectorAll('main button,main select,main input:not([type=radio]):not([type=checkbox]):not([type=file])')].filter(e=>{const h=e.getBoundingClientRect().height;return h>0&&h<43.5}).length");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false }); if (sobra > 0 || chicos > 0) throw new Error(`en celular: sobran ${sobra}px, ${chicos} controles chicos`);
    await toca("Está bien, revisar productos"); await toca("Agregar 3 productos"); await ve("3 productos nuevos", 30);
    await ir("/panel/catalogo"); await ve("Martillo 16 oz"); await ve("65,00");
  });
  await paso("una lista en dólares no deja seguir sin el cambio y convierte bien", async () => {
    await ir("/panel/catalogo/importar"); await sube("dolares.xlsx"); await ve("¿Cuántos bolivianos vale 1 US$", 65);
    if (!(await js(`return ${BOTON("Está bien, revisar productos")}.disabled`))) throw new Error("dejaba seguir sin el cambio");
    await js("const c=[...document.querySelectorAll('input[inputmode=decimal]')].pop(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(c,'10'); c.dispatchEvent(new Event('input',{bubbles:true}))");
    await ve("Bs 450,00"); await foto("dolares"); await toca("Está bien, revisar productos"); await toca("Agregar 2 productos"); await ve("2 productos nuevos", 30);
    await ir("/panel/catalogo"); await ve("450,00");
  });
  await paso("exportación de otro sistema: pide moneda, disponibilidad y separa los códigos repetidos", async () => {
    await ir("/panel/catalogo/importar"); await sube("sistema.xlsx"); await ve("No parecen bolivianos", 65); if (!(await js(`return ${BOTON("Está bien, revisar productos")}.disabled`))) throw new Error("dejaba seguir sin elegir moneda");
    const elige = (txt) => js(`const l=[...document.querySelectorAll('label')].find(l=>l.innerText.trim().startsWith(${J(txt)})); l.querySelector('input').click()`);
    await js("const s=document.querySelector('select[aria-label=\"Moneda de la lista\"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'COP'); s.dispatchEvent(new Event('change',{bubbles:true}))"); await ve("¿Cuántos pesos colombianos equivalen a 1 Bs"); await ve("cambie la moneda de su negocio"); await js("const c=[...document.querySelectorAll('input[inputmode=decimal]')].pop(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(c,'500'); c.dispatchEvent(new Event('input',{bubbles:true}))"); await ve("Bs 198,00"); await foto("sistema-moneda");
    await toca("Está bien, revisar productos"); await ve("no dicen cuántas unidades hay"); await ve("ya lo usa «Organizador» en la fila 4"); await foto("sistema-revisar");
    await elige("Importar solo las 5 correctas"); if (!(await js(`return ${BOTON("Agregar 5 productos")}.disabled`))) throw new Error("dejaba seguir sin decir si hay unidades"); await elige("Están disponibles"); await toca("Agregar 5 productos"); await ve("5 productos nuevos", 30);
  });
  await paso("sube un CSV con títulos claros y entra directo", async () => { await ir("/panel/catalogo/importar"); await sube("lista.csv"); await toca("Agregar 1 producto"); await ve("1 producto nuevo", 30); });
  await paso("la misma lista otra vez no duplica", async () => { await ir("/panel/catalogo/importar"); await sube("lista.csv"); await ve("Quedan igual", 30); await ve("Sin cambios por aplicar"); });
  await paso("Mi agente: guarda el nombre y la prueba responde con él", async () => {
    await ir("/panel/agente"); await ve("Conecte su WhatsApp para que"); await llena("Guardar cambios", { nombre: "Sofía" }); await toca("Guardar cambios"); await ve("Ajustes de su agente guardados");
    await js("const c=document.getElementById('prueba-texto'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(c,'Hola'); c.dispatchEvent(new Event('input',{bubbles:true}))"); await toca("Enviar"); await ve("soy Sofía", 30);
  });
  await paso("el administrador le asigna un número y el panel lo muestra", async () => { await ir(ficha); await llena("Asignar número", { phoneNumberId: `PN_U_${u}`, numeroVisible: "+591 70000001" }); await toca("Asignar número"); await ve("Estado: conectado"); await ir("/panel/agente"); await ve("Todo listo"); });
  await paso("Encender cambia la frase y el botón; Apagar los devuelve", async () => {
    await toca("Encender"); await ve("Sofía está atendiendo en +591 70000001"); await hasta(`${BOTON("Apagar")} && !${BOTON("Encender")}`, "botón Apagar");
    await toca("Apagar"); await toca("Sí, apagar"); await ve("Todo listo"); await noVe("está atendiendo"); await toca("Encender"); await ve("está atendiendo");
  });
  await paso("suspender avisa al dueño y reactivar lo devuelve", async () => {
    await ir(ficha); await llena("Suspender", { motivo: "Prueba de usuario" }); await toca("Suspender"); await ve("Estado: suspendido"); await ir("/panel"); await ve("Su servicio está suspendido"); await ir("/panel/agente"); await hasta(`!${BOTON("Encender")} && !${BOTON("Apagar")}`, "sin botones de encendido");
    await ir(ficha); await toca("Reactivar servicio"); await ve("Estado: activo"); await ir("/panel"); await noVe("Su servicio está suspendido");
  });
  await paso("cobro: se registra, mueve el vencimiento, el dueño ve el aviso y al anular vuelve", async () => {
    await ir(ficha); const antes = await js("return document.body.innerText.match(/Vence: (\\S+)/)[1]"); const dia = (d) => new Date(Date.now() + d * 864e5 - 4 * 36e5).toISOString().slice(0, 10);
    await llena("Registrar cobro", { planId: "pro", montoBs: "499", referencia: "QR-1", desde: dia(0), hasta: dia(3) }); await toca("Registrar cobro"); await ve(`Vence: ${dia(3)}`); await ve("Plan: Pro");
    await ir("/panel"); await ve("Su plan vence el"); await foto("vence"); await ir("/panel/configuracion"); await ve("Mi plan"); await ve("de 1000");
    await ir(ficha); if (!(await js(`return !!${BOTON("Anular")}`))) await ir("/admin/cobros"); await llena("Anular", { motivo: "Error de prueba" }); await toca("Anular"); await espera(1500); await ir(ficha); await ve(`Vence: ${antes}`); await ve("Plan: Básico");
  });
  await paso("cambiar el plan a mano se guarda", async () => { await ir(ficha); await llena("Guardar plan", { planId: "pro" }); await toca("Guardar plan"); await ve("Plan: Pro"); });
  await paso("enlaces y clave de conexión responden", async () => { await ir(ficha); await toca("Enlace de clave nueva"); await ve("Enlace de clave nueva creado"); await toca("Renovar clave de conexión"); await ve("Clave de conexión renovada"); await ir("/panel/agente"); await ve("está atendiendo"); });
  await paso("desconectar WhatsApp pide confirmar y el dueño lo ve", async () => { await ir(ficha); await toca("Desconectar WhatsApp"); await toca("Sí, desconectar"); await ve("Estado: desconectado"); await ir("/panel/agente"); await ve("Conecte su WhatsApp para que"); });
  await paso("pausar todos los agentes y reanudar", async () => {
    await ir("/admin/sistema"); await llena("Pausar todos los agentes", { confirmacion: "PAUSAR", motivo: "Prueba de usuario" }); await toca("Pausar todos los agentes"); await hasta(BOTON("Reanudar todos los agentes"), "botón Reanudar"); await llena("Reanudar todos los agentes", { motivo: "Fin de la prueba" }); await toca("Reanudar todos los agentes"); await hasta(BOTON("Pausar todos los agentes"), "botón Pausar");
  });
  await paso("entrar a ayudar: ve el negocio, en solo lectura, y sale", async () => {
    await ir(ficha); const b = "Entrar a ayudar (solo lectura · 30 min)"; await llena(b, { motivo: "Revisar una consulta del dueño" }); await toca(b); await hasta("location.pathname.startsWith('/panel')", "panel"); await ve("solo lectura");
    await ir("/panel/agente"); if (!(await js(`return ${BOTON("Guardar cambios")}.disabled`))) throw new Error("soporte podría guardar"); await toca("Salir"); await hasta("!document.body.innerText.includes('solo lectura ·')", "salir de soporte");
  });
  await paso("el dueño vuelve a entrar con su clave", async () => { await ir("/panel/login"); await llena("Entrar al panel", { usuario: `rosa_${u}@ejemplo.bo`, clave: "clave-de-rosa-2027" }); await toca("Entrar al panel"); await hasta("location.pathname==='/panel'", "entrar"); await ir("/panel/configuracion"); await ve("Revisar una consulta del dueño"); });
  await paso("un negocio de Colombia: lista en pesos sin convertir y ninguna pantalla dice «Bs»", async () => {
    await ir("/admin/negocios"); await toca("Crear negocio"); const b0 = "Crear negocio y generar invitación";
    await llena(b0, { nombreNegocio: `Multi Usuario ${u}`, rubro: "Importadora", nombre: "Luz", email: `luz_${u}@ejemplo.bo`, plan: "pro", pais: "CO" }); await espera(300);
    const m = await js(`return ${BOTON(b0)}.closest('form').querySelector('[name=moneda]').value`); if (m !== "COP") throw new Error(`al elegir Colombia quedó ${m}`);
    await toca(b0); await hasta("/\\/acceso\\/[\\w-]+/.test(document.body.innerText)", "invitación"); await ir(await js("return document.body.innerText.match(/\\/acceso\\/[\\w-]+/)[0]"));
    const b = await js("return [...document.querySelectorAll('form button')].pop().innerText.trim()"); const campos = await js("return [...document.querySelectorAll('form input[type=password]')].map(i=>i.name)");
    await llena(b, Object.fromEntries(campos.map((c) => [c, "clave-de-luz-2027"]))); await toca(b); await hasta("location.pathname.startsWith('/panel') && document.querySelector('h1')", "entrar");
    await ir("/panel/catalogo/importar"); await sube("sistema.xlsx"); await ve("Así entendimos su lista", 65); await ve("$ 99.000"); await ve("Tomaremos los precios en pesos colombianos"); await foto("colombia");
    await toca("Está bien, revisar productos"); await ve("no dicen cuántas unidades hay"); await js("[...document.querySelectorAll('label')].find(l=>l.innerText.trim().startsWith('Importar solo las 5')).querySelector('input').click()"); await js("[...document.querySelectorAll('label')].find(l=>l.innerText.trim().startsWith('Están disponibles')).querySelector('input').click()"); await toca("Agregar 5 productos"); await ve("5 productos nuevos", 30);
    await js("return 1"); const con = [];
    for (const r of ["", "/pedidos", "/ventas", "/catalogo", "/ofertas", "/inventario", "/clientes", "/resumen", "/asistente", "/agente", "/configuracion", "/conversaciones", "/eventos"]) { await ir("/panel" + r); await js("document.querySelectorAll('details').forEach(d=>d.open=true)"); await espera(300); const t = await js("return (document.querySelector('main')||document.body).innerText.match(/.{0,40}\\bBs\\b.{0,20}/g)"); const ok = (t || []).filter((x) => !x.includes("Bolivianos (Bs)")); if (ok.length) con.push(`${r || "/"}: ${ok.slice(0, 2).join(" ¦ ")}`); if (r === "/catalogo") { await ve("$ 99.000"); await foto("colombia-catalogo"); } }
    if (con.length) throw new Error(`dicen Bs → ${con.join(" || ")}`);
  });
  await paso("sin errores en la consola", async () => { if (errores.length) throw new Error(errores.slice(0, 3).join(" | ")); });
} catch (e) { mal++; console.log("❌ recorrido:", e.message); } finally { chrome.kill(); await espera(500); rmSync(perfil, { recursive: true, force: true }); }
console.log(mal ? `USUARIO: ${mal} fallo(s)` : "USUARIO: TODO OK");
process.exit(mal ? 1 : 0);
