#!/usr/bin/env node
// Comprobador headless de las pantallas del plan de producción (10.4 + D6 + E).
// Usa un Chrome propio en --headless=new con perfil temporal (nunca toca el Chrome del dueño).
// Uso: node plan-produccion/navegador.mjs http://localhost:3104 /carpeta/capturas
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = (process.argv[2] ?? "").replace(/\/$/, "");
const SALIDA = process.argv[3] ?? join(tmpdir(), "arm-prod-capturas");
if (!/^http:\/\/localhost:\d+$/.test(BASE) || /:(3000|8000)$/.test(BASE)) {
  console.error("Indique la copia de prueba (ej. http://localhost:3104), nunca 3000 ni 8000.");
  process.exit(2);
}

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PUERTO = 9334;
mkdirSync(SALIDA, { recursive: true });
const perfil = mkdtempSync(join(tmpdir(), "arm-prod-chrome-"));
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    `--remote-debugging-port=${PUERTO}`,
    `--user-data-dir=${perfil}`,
    "--no-first-run",
    "--hide-scrollbars",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let fallos = 0;
const ok = (c, m) => {
  console.log(`${c ? "✅" : "❌"} ${m}`);
  if (!c) fallos++;
};

let ws;
let n = 0;
const pend = new Map();
const erroresConsola = [];

const cdp = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++n;
    pend.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

const js = async (expression) => {
  const r = await cdp("Runtime.evaluate", {
    expression: `(async()=>{${expression}})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "error JS");
  return r.result.value;
};

const ir = async (ruta) => {
  await cdp("Page.navigate", { url: BASE + ruta });
  for (let i = 0; i < 60; i++) {
    await espera(200);
    const listo = await js(`return document.readyState === 'complete' && !!document.querySelector('h1')`).catch(
      () => false,
    );
    if (listo) break;
  }
  await espera(400);
};

const tam = (width) =>
  cdp("Emulation.setDeviceMetricsOverride", {
    width,
    height: width < 1024 ? 844 : 900,
    deviceScaleFactor: 1,
    mobile: width < 1024,
  });

const captura = async (nombre) => {
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SALIDA, `${nombre}.png`), Buffer.from(r.data, "base64"));
};

async function revisarRuta(ruta, etiqueta, verificarExtra) {
  await tam(360);
  await ir(ruta);
  for (const ancho of [360, 390, 1440]) {
    await tam(ancho);
    await espera(200);
    await captura(`${ancho}-${etiqueta}`);
    const m = await js(`
      const vis = (e) => {
        const r = e.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return false;
        const st = getComputedStyle(e);
        return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity) > 0;
      };
      const _cvs = document.createElement('canvas');
      _cvs.width = 1;
      _cvs.height = 1;
      const _ctx = _cvs.getContext('2d', { willReadFrequently: true });
      const parseRgba = (s) => {
        if (!s || s === 'transparent' || s === 'rgba(0, 0, 0, 0)') return [0, 0, 0, 0];
        _ctx.clearRect(0, 0, 1, 1);
        _ctx.fillStyle = 'rgba(0, 0, 0, 0)';
        _ctx.fillStyle = s;
        _ctx.fillRect(0, 0, 1, 1);
        const d = _ctx.getImageData(0, 0, 1, 1).data;
        return [d[0], d[1], d[2], d[3] / 255];
      };
      const blend = (fg, bg) => {
        const a = fg[3];
        return [
          Math.round(fg[0] * a + bg[0] * (1 - a)),
          Math.round(fg[1] * a + bg[1] * (1 - a)),
          Math.round(fg[2] * a + bg[2] * (1 - a)),
          1,
        ];
      };
      const bgEfectivo = (el) => {
        const capas = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const c = parseRgba(getComputedStyle(cur).backgroundColor);
          if (c && c[3] > 0) capas.push(c);
          cur = cur.parentElement;
        }
        let base = [255, 255, 255, 1];
        for (let i = capas.length - 1; i >= 0; i--) base = blend(capas[i], base);
        return base;
      };
      const lum = ([r, g, b]) => {
        const f = (v) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ratio = (c1, c2) => {
        const l1 = lum(c1), l2 = lum(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };

      const w = ${ancho};
      const sobra = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const h1s = document.querySelectorAll('h1').length;
      const chicos = w < 1024
        ? [...document.querySelectorAll('main button, main select, main input:not([type=hidden]):not([type=checkbox]):not([type=radio])')]
            .filter(e => vis(e) && e.getBoundingClientRect().height < 43.5)
            .map(e => (e.getAttribute('aria-label') || e.innerText || e.name || '').trim().slice(0, 25))
        : [];
      const sinEtiqueta = [...document.querySelectorAll('main input:not([type=hidden]):not([type=checkbox]):not([type=radio]), main select, main textarea')]
        .filter(e => vis(e) && !e.closest('label') && !e.getAttribute('aria-label') && !(e.id && document.querySelector('label[for="' + e.id + '"]')))
        .map(e => e.name || e.id || e.tagName);

      // D6: contraste mínimo 4.5 en botones, enlaces y textos visibles (ignorando disabled)
      const bajoContraste = [];
      for (const el of document.querySelectorAll('header a, header button, main button, main a, main h1, main h2, main p, main label, main td, main th')) {
        if (!vis(el) || el.disabled) continue;
        const txt = (el.innerText || '').trim();
        if (!txt) continue;
        // Solo nodos hoja de texto o controles interactivos para evitar duplicados
        const esControl = el.tagName === 'BUTTON' || el.tagName === 'A';
        if (!esControl && el.children.length > 0) continue;
        const st = getComputedStyle(el);
        const fgRaw = parseRgba(st.color);
        if (!fgRaw) continue;
        const bg = bgEfectivo(el);
        const fg = fgRaw[3] < 1 ? blend(fgRaw, bg) : fgRaw;
        const cr = ratio(fg, bg);
        if (cr < 4.5) {
          bajoContraste.push(txt.slice(0, 24) + ' (' + cr.toFixed(2) + ')');
        }
      }

      return {
        sobra,
        h1s,
        chicos: [...new Set(chicos)].slice(0, 5),
        sinEtiqueta: sinEtiqueta.slice(0, 5),
        bajoContraste: [...new Set(bajoContraste)].slice(0, 5),
      };
    `);
    ok(m.sobra <= 0, `${ancho}px ${ruta}: sin desplazamiento horizontal${m.sobra > 0 ? ` (sobran ${m.sobra}px)` : ""}`);
    ok(m.h1s === 1, `${ancho}px ${ruta}: exactamente un h1 (encontrados: ${m.h1s})`);
    if (m.chicos.length) ok(false, `${ancho}px ${ruta}: controles < 44px: ${m.chicos.join(", ")}`);
    if (m.sinEtiqueta.length) ok(false, `${ancho}px ${ruta}: campos sin etiqueta: ${m.sinEtiqueta.join(", ")}`);
    if (m.bajoContraste.length) {
      ok(false, `${ancho}px ${ruta}: contraste < 4.5: ${m.bajoContraste.join(", ")}`);
    } else {
      ok(true, `${ancho}px ${ruta}: contraste >= 4.5 en botones y textos`);
    }
  }
  if (verificarExtra) await verificarExtra();
}

try {
  let destino;
  for (let i = 0; i < 40 && !destino; i++) {
    await espera(250);
    destino = await fetch(`http://127.0.0.1:${PUERTO}/json`)
      .then((r) => r.json())
      .then((l) => l.find((x) => x.type === "page"))
      .catch(() => null);
  }
  if (!destino) throw new Error("Chrome headless no arrancó");
  ws = new WebSocket(destino.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === "Runtime.exceptionThrown") {
      erroresConsola.push(d.params?.exceptionDetails?.text ?? "exception");
    }
    const p = pend.get(d.id);
    if (p) {
      pend.delete(d.id);
      d.error ? p.rej(new Error(d.error.message)) : p.res(d.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Network.enable");

  // 1. Pantallas públicas nuevas
  await revisarRuta("/", "portada");
  await revisarRuta("/admin/login", "admin_login");
  await revisarRuta("/acceso/token-vencido-prueba", "acceso_vencido");

  // 2. Panel del dueño: /panel/agente, /panel/configuracion y /panel/catalogo/importar
  if (process.env.PANEL_COOKIE) {
    await cdp("Network.setCookie", {
      name: "nova_panel",
      value: process.env.PANEL_COOKIE,
      url: BASE,
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
    });
    await revisarRuta("/panel/agente", "panel_agente", async () => {
      const pathActual = await js(`return location.pathname`);
      ok(pathActual === "/panel/agente", `/panel/agente autenticado sin redirigir (${pathActual})`);
      const txt = await js(`return document.body.innerText`);
      if (process.env.ESPERAR_NOVA_OK === "1") {
        ok(
          !txt.includes("No pudimos consultar el estado"),
          "/panel/agente con Nova respondiendo muestra estado real",
        );
      }
    });
    await revisarRuta("/panel/configuracion", "panel_configuracion", async () => {
      const pathActual = await js(`return location.pathname`);
      ok(pathActual === "/panel/configuracion", `/panel/configuracion autenticado (${pathActual})`);
    });
    await revisarRuta("/panel/catalogo/importar", "panel_importar", async () => {
      const pathActual = await js(`return location.pathname`);
      ok(pathActual === "/panel/catalogo/importar", `/panel/catalogo/importar autenticado (${pathActual})`);
    });
  }

  // 3. Modo soporte (solo lectura)
  if (process.env.SOPORTE_COOKIE) {
    await cdp("Network.setCookie", {
      name: "nova_panel",
      value: process.env.SOPORTE_COOKIE,
      url: BASE,
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
    });
    await revisarRuta("/panel/agente", "soporte_agente", async () => {
      const info = await js(`
        const txt = document.body.innerText;
        const tieneAviso = /solo lectura|modo soporte|ayudando/i.test(txt);
        return { tieneAviso };
      `);
      ok(info.tieneAviso, "Modo soporte muestra franja/aviso de solo lectura");
    });
  }

  // 4. Panel /admin (con 1.000 negocios, nombres largos y Nova respondiendo)
  if (process.env.ADMIN_COOKIE) {
    await cdp("Network.setCookie", {
      name: "arm_admin",
      value: process.env.ADMIN_COOKIE,
      url: BASE,
      httpOnly: true,
      sameSite: "Strict",
      path: "/admin",
    });
    await revisarRuta("/admin", "admin_inicio", async () => {
      const txt = await js(`return document.body.innerText`);
      if (process.env.ESPERAR_NOVA_OK === "1") {
        ok(
          !txt.includes("No se pudo revisar el agente"),
          "/admin con Nova respondiendo no muestra error de conexión",
        );
      }
    });
    await revisarRuta("/admin/negocios", "admin_negocios", async () => {
      const txt = await js(`return document.body.innerText`);
      if (process.env.ESPERAR_MIL === "1") {
        ok(/1[.,]?00\d|Página 1 de 2\d/i.test(txt), "/admin/negocios pagina correctamente >= 1.000 negocios");
      }
    });
    if (process.env.ADMIN_TENANT) {
      await revisarRuta(`/admin/negocios/${process.env.ADMIN_TENANT}`, "admin_ficha");
    }
    await revisarRuta("/admin/planes", "admin_planes");
    await revisarRuta("/admin/cobros", "admin_cobros");
    await revisarRuta("/admin/sistema", "admin_sistema", async () => {
      const txt = await js(`return document.body.innerText`);
      if (process.env.ESPERAR_NOVA_OK === "1") {
        ok(txt.includes("Responde"), "/admin/sistema muestra servicio del agente Responde");
        ok(
          !txt.includes("Sin copias aún") && !txt.includes("Sin registro reciente"),
          "/admin/sistema muestra la última copia y el proceso de trabajos",
        );
      }
    });
  }

  ok(erroresConsola.length === 0, `Sin errores de consola (${erroresConsola.length})`);
} catch (e) {
  console.error(e);
  fallos++;
} finally {
  try {
    ws?.close();
  } catch {}
  chrome.kill();
  await espera(600);
  try {
    rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}

console.log(fallos ? `\n${fallos} fallos. Capturas en ${SALIDA}` : `\nTODO OK. Capturas en ${SALIDA}`);
process.exit(fallos ? 1 : 0);
