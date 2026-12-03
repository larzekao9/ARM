// Prueba unitaria específica para los 5 fallos reportados en las capturas de pantalla
import "./_arm-local";
import assert from "node:assert/strict";
import { buscarZona } from "../agente/src/mastra/tools/calcular-envio";
import { buscarProductos } from "@nova/comun/busqueda";
import { detectarAtajo } from "../agente/src/mastra/atajos";
import { decidir, limpiarTuteo } from "../agente/src/mastra/guardia";
import type { Zona, Producto } from "../arm/src/models/datos";

const ZONAS_PRUEBA: Zona[] = [
  { id: "centro", nombre: "Centro", costo_bs: 15, descripcion: "Zona centro" },
  { id: "equipetrol", nombre: "Equipetrol", costo_bs: 20, descripcion: "Barrio Equipetrol" },
  { id: "zona-norte", nombre: "Zona Norte", costo_bs: 25, descripcion: "Hasta el 4to anillo" },
];

const CATALOGO_PRUEBA: Producto[] = [
  {
    id: "prod_001",
    nombre: "Licuadora Oster 600W",
    categoria: "cocina",
    marca: "Oster",
    descripcion: "Vaso de vidrio de 1.5 litros, 600 W, 2 velocidades.",
    precio_bs: 450,
    stock: 30,
    precio_mayoreo_desde_unidades: 5,
    atributos: { capacidad: "1.5 L", potencia: "600 W" },
  },
  {
    id: "prod_002",
    nombre: "Olla a presión eléctrica 6L",
    categoria: "cocina",
    marca: "Oster",
    descripcion: "Olla digital multifunción 6 litros.",
    precio_bs: 990,
    stock: 10,
    precio_mayoreo_desde_unidades: 5,
    atributos: { capacidad: "6 L" },
  },
];

console.log("Probando resolución de fallos reportados en capturas...");

// 1. Zonas con typos y frases coloquiales
assert.equal(buscarZona(ZONAS_PRUEBA, "equietrol")?.nombre, "Equipetrol", "equietrol debe resolver a Equipetrol");
assert.equal(buscarZona(ZONAS_PRUEBA, "euqipetrol")?.nombre, "Equipetrol", "euqipetrol debe resolver a Equipetrol");
assert.equal(buscarZona(ZONAS_PRUEBA, "si aqui a euqipetrol")?.nombre, "Equipetrol", "'si aqui a euqipetrol' debe resolver a Equipetrol");
assert.equal(buscarZona(ZONAS_PRUEBA, "si mandamela a equietrol")?.nombre, "Equipetrol", "'si mandamela a equietrol' debe resolver a Equipetrol");
console.log("✔ Fallo 1 resuelto: Reconocimiento robusto de zonas con errores tipográficos y frases.");

// 2. Búsqueda de productos con typos en WhatsApp
const resOster = buscarProductos(CATALOGO_PRUEBA, "que caractiristcas tien la ostes");
assert.equal(resOster[0]?.id, "prod_001", "'ostes' debe encontrar Licuadora Oster");

const resLuadora = buscarProductos(CATALOGO_PRUEBA, "ya mandame mi luadora");
assert.equal(resLuadora[0]?.id, "prod_001", "'luadora' debe encontrar Licuadora Oster");
console.log("✔ Fallo 2 resuelto: Reconocimiento de productos con typos ('ostes', 'luadora').");

// 3. Tuteo automático corregido a trato de usted
const textoConTuteo = "Estamos ubicados en Av. San Martín. Encantados de atenderte en tienda. ¿En qué podemos ayudarte? 😊";
const limpio = limpiarTuteo(textoConTuteo);
assert.ok(!limpio.includes("atenderte"), "No debe contener atenderte");
assert.ok(!limpio.includes("ayudarte"), "No debe contener ayudarte");
assert.ok(limpio.includes("atenderle"), "Debe contener atenderle");
assert.ok(limpio.includes("ayudarle"), "Debe contener ayudarle");
console.log("✔ Fallo 3 resuelto: Normalización estricta de tuteo a trato de usted.");

// 4. Bloqueo de rechazo absurdo de delivery ("no puedo enviarle la licuadora")
const decisionRechazo = decidir({
  text: "Lo siento, pero no puedo enviarle la licuadora. Solo puedo ayudarle con WhatsApp.",
  llamaHerramientas: false,
  steps: [],
  messages: [{ role: "user", content: "ya mandame mi luadora" }],
  retryCount: 0,
  montosInventados: [],
});
assert.equal(decisionRechazo.accion, "reintento", "Debe bloquear el rechazo de envío");
assert.equal((decisionRechazo as any).guardia, "pedido");
console.log("✔ Fallo 4 resuelto: Guardia bloquea y reintenta ante rechazo de envíos.");

// 5. Bloqueo de bucle de confirmación ("Le confirmamos la compra" sin llamar a crear_pedido)
const decisionBucle = decidir({
  text: "Le confirmamos la compra de la Licuadora Oster 600W por Bs 450. ¿Desea que le enviamos a Equipetrol o recoger en tienda?",
  llamaHerramientas: false,
  steps: [],
  messages: [{ role: "user", content: "si" }],
  retryCount: 0,
  montosInventados: [],
});
assert.equal(decisionBucle.accion, "reintento", "Debe bloquear confirmación de compra sin herramienta crear_pedido");
console.log("✔ Fallo 5 resuelto: Guardia bloquea promesas de compra confirmada sin ejecutar crear_pedido.");

// 6. Atajo con typo: "ubiccacion"
const atajo = detectarAtajo("ubiccacion");
assert.equal(atajo, "ubicacion", "ubiccacion debe disparar atajo de ubicacion");
console.log("✔ Fallo 6 resuelto: Atajos rápidos toleran errores tipográficos comunes.");

console.log("\n🎉 TODOS LOS 6 CASOS DE PRUEBA PASARON SATISFACTORIAMENTE.");
