#!/usr/bin/env node
// Comprobador del panel en un Chrome propio y sin ventana. No usa el Chrome del dueño ni dependencias.
// Uso: PANEL_USUARIO=… PANEL_CLAVE=… node plan-final/navegador.mjs http://localhost:3104 /carpeta/capturas
// SOLO contra la COPIA de prueba: registra intentos de venta y abre diálogos. Sale con 1 si algo falla.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = (process.argv[2] ?? "").replace(/\/$/, "");
const SALIDA = process.argv[3] ?? join(tmpdir(), "arm-capturas");
if (!/^http:\/\/localhost:\d+$/.test(BASE) || /:(3000|8000)$/.test(BASE)) {
  console.error("Indique la copia de prueba, por ejemplo http://localhost:3104 (nunca 3000 ni 8000).");
  process.exit(2);
}
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PUERTO = 9333;
const RUTAS = ["/panel", "/panel/pedidos", "DETALLE", "/panel/ventas?nueva=1", "/panel/catalogo", "/panel/catalogo/importar", "/panel/inventario",
  "/panel/ofertas", "/panel/clientes", "/panel/conversaciones", "/panel/resumen?dias=90", "/panel/asistente", "/panel/eventos", "/panel/configuracion", "/registro"];
mkdirSync(SALIDA, { recursive: true });
const perfil = mkdtempSync(join(tmpdir(), "arm-chrome-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PUERTO}`, `--user-data-dir=${perfil}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let fallos = 0;
const ok = (c, m) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

let ws, n = 0; const pend = new Map();
const cdp = (method, params = {}) => new Promise((res, rej) => { const id = ++n; pend.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expression) => {
  const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${expression}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "error en la página");
  return r.result.value;
};
const AYUDAS = `window.W=(ms)=>new Promise(r=>setTimeout(r,ms));window.vis=(e)=>{const r=e.getBoundingClientRect();return r.width>1&&r.height>1};window.abiertos=[];
window.poner=(e,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}))};
window.boton=(t,r=document)=>[...r.querySelectorAll('button')].find(b=>vis(b)&&b.innerText.includes(t));`;
const ir = async (ruta) => {
  await cdp("Page.navigate", { url: BASE + ruta });
  for (let i = 0; i < 60; i++) { // espera a que React tome el control: antes de eso, los formularios no responden
    await espera(250);
    const listo = await js(`const e=document.querySelector('main button,main input,form button');return document.readyState==='complete'&&!!e&&Object.keys(e).some(k=>k.startsWith('__react'))`).catch(() => false);
    if (listo) break;
  }
  await espera(400); await js(AYUDAS);
};
const tecla = async (key, code, k) => { for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: k, ...(type === "keyDown" && key === "Enter" ? { text: "\r" } : {}) }); };
const tam = (width) => cdp("Emulation.setDeviceMetricsOverride", { width, height: width < 1024 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 1024 });
const captura = async (nombre) => { const r = await cdp("Page.captureScreenshot", { format: "png" }); writeFileSync(join(SALIDA, `${nombre}.png`), Buffer.from(r.data, "base64")); };

try {
  let destino;
  for (let i = 0; i < 40 && !destino; i++) { await espera(250); destino = await fetch(`http://127.0.0.1:${PUERTO}/json`).then((r) => r.json()).then((l) => l.find((x) => x.type === "page")).catch(() => null); }
  if (!destino) throw new Error("Chrome no arrancó");
  ws = new WebSocket(destino.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => { const d = JSON.parse(m.data); const p = pend.get(d.id); if (p) { pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } };
  await cdp("Page.enable"); await tam(390);

  await ir("/panel/login");
  await js(`poner(document.querySelector('input:not([type=hidden]):not([type=password]):not([type=checkbox])'),${JSON.stringify(process.env.PANEL_USUARIO ?? "")});poner(document.querySelector('input[type=password]'),${JSON.stringify(process.env.PANEL_CLAVE ?? "")});await W(200);document.querySelector('form button[type=submit]').click()`);
  await espera(4000);
  ok((await js("return location.pathname")) === "/panel", "entra al panel");

  await ir("/panel/pedidos");
  const detalle = await js(`return document.querySelector('main a[href^="/panel/pedidos/P-"]')?.getAttribute('href')??null`);
  for (const r of RUTAS) {
    const ruta = r === "DETALLE" ? detalle : r;
    if (!ruta) { ok(false, "hay un pedido para revisar su detalle"); continue; }
    await tam(360);
    await ir(ruta);
    for (const ancho of [360, 390, 1440]) { // una sola carga por pantalla; los tres anchos se miden sobre ella
      await tam(ancho); await espera(200);
      await captura(`${ancho}-${ruta.replace(/[^a-z0-9]+/gi, "_")}`);
      const m = await js(`abiertos=[...document.querySelectorAll('details:not([open])')];abiertos.forEach(d=>d.open=true);await W(200);const w=${ancho};
        const sobra=document.documentElement.scrollWidth-document.documentElement.clientWidth;
        const quien=[...document.querySelectorAll('main *')].filter(e=>vis(e)&&e.getBoundingClientRect().right>w+1).slice(0,2).map(e=>e.tagName+':'+(e.innerText||e.name||'').slice(0,30));
        const chicos=w<1024?[...document.querySelectorAll('main button,main select,main summary,main input:not([type=hidden]):not([type=checkbox]):not([type=radio])')].filter(e=>vis(e)&&e.getBoundingClientRect().height<43.5).map(e=>(e.getAttribute('aria-label')||e.innerText||e.name||'').trim().slice(0,25)):[];
        const raros=(document.querySelector('main')||document.body).innerText.match(/\\bwa:\\S*|\\bSQL\\b|\\b[a-z]+_[a-z_]+\\b|\\bundefined\\b|\\bNaN\\b|\\[object/g)||[];
        abiertos.forEach(d=>d.open=false);
        return {sobra,quien,chicos:[...new Set(chicos)].slice(0,6),raros:raros.slice(0,4)}`);
      ok(m.sobra <= 0, `${ancho} px ${ruta}: sin desplazamiento horizontal${m.sobra > 0 ? ` (sobran ${m.sobra} px: ${m.quien.join(" / ")})` : ""}`);
      if (m.chicos.length) ok(false, `${ancho} px ${ruta}: controles de menos de 44 px: ${m.chicos.join(", ")}`);
      if (m.raros.length) ok(false, `${ancho} px ${ruta}: texto técnico visible: ${m.raros.join(", ")}`);
    }
  }

  await tam(390);
  const totalVentas = () => js(`return [...document.querySelectorAll('main')].map(x=>(x.innerText.match(/V-\\d{4,}/g)||[])).flat().sort().join()`);
  await ir("/panel/ventas?nueva=1");
  const antes = await totalVentas();
  ok(await js(`const s=document.querySelector('main input[type=search]');return !!s&&s.getBoundingClientRect().top<700`), "Vender: el buscador se ve sin deslizar");
  await js(`const s=document.querySelector('main input[type=search]');boton('+1').click();await W(300);s.scrollIntoView({block:'center'});s.focus();poner(s,'a');await W(300)`);
  await tecla("Enter", "Enter", 13); await espera(2500);
  ok(await js(`return !!boton('Cobrar Bs')`), "Vender: Enter en el buscador conserva los productos elegidos");
  await ir("/panel/ventas");
  ok((await totalVentas()) === antes, "Vender: Enter en el buscador NO registra una venta");

  const hayAnular = await js(`const b=[...document.querySelectorAll('button')].find(b=>vis(b)&&/^Anular/.test(b.innerText.trim()));if(!b)return false;b.click();await W(500);poner(document.querySelector('dialog[open] input[name=motivo]'),'x');await W(200);document.querySelector('dialog[open] button[type=submit]').click();await W(800);return true`);
  if (hayAnular) {
    ok(await js(`const d=document.querySelector('dialog[open]');const a=d&&[...d.querySelectorAll('[role=alert]')].find(e=>/motivo/i.test(e.innerText));if(!a)return false;const r=a.getBoundingClientRect();return a.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`), "Anular venta: el error se ve dentro del diálogo");
    await captura("390-anular-error");
  } else console.log("⚠️  No hay ventas de mostrador para probar «Anular»: cree una en la copia y repita.");
} catch (e) { console.error(e); fallos++; } finally {
  try { ws?.close(); } catch {}
  chrome.kill(); await espera(800);
  try { rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
console.log(fallos ? `\n${fallos} fallos. Capturas en ${SALIDA}` : `\nTODO OK. Capturas en ${SALIDA}`);
process.exit(fallos ? 1 : 0);
