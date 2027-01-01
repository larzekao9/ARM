#!/usr/bin/env node
// Primer ingreso real a /admin en un Chrome propio sin ventana: clave temporal → clave nueva → segundo paso → códigos de respaldo.
// Uso: CLAVE_TEMPORAL=… node plan-produccion/ingreso.mjs <dirección de prueba> <correo> [carpeta de capturas]
import { spawn } from "node:child_process"; import { createHmac } from "node:crypto"; import { mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const B=(process.argv[2]??"").replace(/\/$/,""), CORREO=process.argv[3], S=process.argv[4];
if(!/^https?:\/\/([a-z]+\.)?localhost:\d+$/.test(B)||/:(3000|8000)$/.test(B)||!CORREO||!process.env.CLAVE_TEMPORAL){console.error("Indique la copia de prueba, el correo y CLAVE_TEMPORAL.");process.exit(2)}
let mal=0; const perfil=mkdtempSync(join(tmpdir(),"np-ing-")), espera=(m)=>new Promise(r=>setTimeout(r,m));
const ch=spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",["--headless=new","--remote-debugging-port=9347","--user-data-dir="+perfil,"--no-first-run","--ignore-certificate-errors","--window-size=1280,900","about:blank"],{stdio:"ignore"});
try{
let t;for(let i=0;i<50&&!t;i++){await espera(200);t=await fetch("http://127.0.0.1:9347/json").then(r=>r.json()).then(l=>l.find(x=>x.type==="page")).catch(()=>null)}
const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let n=0;const p=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);p.get(m.id)?.(m.result)};
const c=(method,params={})=>new Promise(r=>{p.set(++n,r);ws.send(JSON.stringify({id:n,method,params}))});
const js=async x=>(await c("Runtime.evaluate",{expression:x,returnByValue:true,awaitPromise:true})).result?.value;
const hasta=async(x,q)=>{for(let i=0;i<60;i++){if(await js(x).catch(()=>0))return;await espera(200)}throw new Error("no llegó: "+q+" | "+await js("location.pathname+' '+document.body.innerText.slice(0,300)"))};
const poner=async(k,v)=>{await js(`document.querySelector('[name=${k}]').focus()`);await c("Input.insertText",{text:v})};
const enviar=()=>js("document.querySelector('form button[type=submit]').click()");
await c("Page.navigate",{url:B+"/admin/login"});await hasta("!!document.querySelector('[name=clave]')","login");await espera(800);
await poner("email",CORREO);await poner("clave",process.env.CLAVE_TEMPORAL);await enviar();
await hasta("location.pathname=='/admin/primer-acceso'&&!!document.querySelector('[name=nueva]')","primer acceso");console.log("✅ entra con la clave temporal");await espera(500);
await poner("nueva","clave-nueva-de-prueba-1");await poner("repetir","clave-nueva-de-prueba-1");await enviar();
await hasta("location.pathname=='/admin/segundo-paso'&&!!document.querySelector('[name=codigo]')","segundo paso");console.log("✅ cambia la clave");await espera(500);
const sec=(await js("document.documentElement.innerHTML.match(/secret=([A-Z2-7]+)/)?.[1]")); if(!sec)throw new Error("sin secreto");
let bits="";for(const ch of sec)bits+="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5,"0");const k=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));
const m=Buffer.alloc(8);m.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac("sha1",k).update(m).digest(),o=h[19]&15;
await poner("codigo",String((h.readUInt32BE(o)&0x7fffffff)%1e6).padStart(6,"0"));await enviar();
await hasta("/[0-9A-F]{4}-[0-9A-F]{4}/.test(document.body.innerText)","respaldos");await espera(1500);if(!await js("/[0-9A-F]{4}-[0-9A-F]{4}/.test(document.body.innerText)"))throw new Error("los códigos de respaldo desaparecen");if(S)writeFileSync(S+"/ingreso_respaldos.png",Buffer.from((await c("Page.captureScreenshot")).data,"base64"));console.log("✅ activa el código de 6 dígitos y muestra los de respaldo");
for(const [r,x] of [["/admin","Necesitan|Negocios activos"],["/admin/negocios","Negocios"],["/admin/cobros","Cobros"],["/admin/planes","Pro"],["/admin/sistema","Última copia"]]){await c("Page.navigate",{url:B+r});await hasta(`location.pathname=='${r}'&&/${x}/.test(document.body.innerText)&&!!document.querySelector('h1')`,r);console.log("✅ "+r)}
const s=await js("document.querySelector('main').innerText.slice(0,330)");console.log(s.replace(/\n+/g," · "));
if(S)writeFileSync(S+"/ingreso_sistema.png",Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
}catch(e){mal=1;console.log("❌",e.message)}finally{ch.kill();await espera(500);rmSync(perfil,{recursive:true,force:true})}
process.exit(mal);
