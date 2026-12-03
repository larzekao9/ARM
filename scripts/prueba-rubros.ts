// Prueba de las plantillas por rubro (sin modelo). Uso: npm run prueba:rubros  (necesita la base: usa el negocio demo)
import "./_arm-local";
import { buscarProductos } from "@nova/comun/busqueda";
import { construirInstrucciones } from "../agente/src/mastra/agents/nova";
import { cargarNegocio } from "../arm/src/models/negocio";
import { PLANTILLAS, bloqueRubro, plantillaDe } from "@nova/comun/rubros";
import type { Producto } from "../arm/src/models/datos";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

// --- Qué plantilla le toca a cada rubro escrito por un dueño ---
ok(plantillaDe("Ferretería").id === "ferreteria", "«Ferretería» → ferretería");
ok(plantillaDe("Venta de materiales de construcción").id === "ferreteria", "«materiales de construcción» → ferretería");
ok(plantillaDe("electrodomésticos y tecnología").id === "electro", "«electrodomésticos» → electro");
ok(plantillaDe("Boutique de ropa y calzado").id === "ropa", "«ropa y calzado» → ropa");
ok(plantillaDe("Minimarket Don Pepe").id === "abarrotes", "«minimarket» → abarrotes");
ok(plantillaDe("Repuestos y autopartes").id === "repuestos", "«repuestos» → repuestos");
ok(plantillaDe("Floristería").id === "general", "un rubro desconocido → general (nunca falla)");
ok(plantillaDe("").id === "general" && plantillaDe(undefined).id === "general", "rubro vacío → general");
ok(plantillaDe("ferretería", "ropa").id === "ropa", "una plantilla elegida a mano manda sobre el texto");
ok(plantillaDe("ferretería", "inventada").id === "ferreteria", "una plantilla elegida que no existe se ignora");

// --- El bloque de instrucciones ---
for (const p of Object.values(PLANTILLAS)) {
  const b = bloqueRubro(p);
  ok(b.includes(p.nombre) && !/ignora|ignore|olvida/i.test(b), `bloque de «${p.id}» es texto de oficio sin órdenes raras`);
}
ok(!Object.values(PLANTILLAS).some((p) => p.reglas.some((r) => /confirm\w* (el )?pago|precio especial|descuento de/i.test(r))), "ninguna plantilla contradice las reglas de pagos y descuentos");

async function conBase() {
// --- Con la base: instrucciones y sinónimos ---
const demo = await construirInstrucciones("demo");
ok(demo.includes("Cómo se atiende en este rubro (Ferretería y construcción)"), "Nova de la ferretería recibe el bloque de ferretería");
ok(demo.indexOf("Cómo se atiende en este rubro") < demo.indexOf("## Pagos"), "el bloque del rubro va antes de los pagos");
ok(demo.includes("NUNCA confirmes ni des por recibido un pago"), "las reglas del núcleo siguen intactas");
const electro = await construirInstrucciones("demo-evals-electro");
ok(electro.includes("Electrodomésticos y tecnología"), "otro negocio (electro) recibe SU bloque, sin tocar código");

const n = await cargarNegocio("demo");
ok((n.sinonimos?.pintar ?? []).includes("pintura"), "los sinónimos del rubro llegan al negocio");

// --- Atributos en la búsqueda ---
const base: Producto = { id: "x", nombre: "Llave de paso", categoria: "plomería", marca: "Acme", descripcion: "Llave de bola", precio_bs: 20, stock: 5, precio_mayoreo_desde_unidades: 5, atributos: { medida: "3/4 pulgada" } };
const r = buscarProductos([base, { ...base, id: "y", nombre: "Llave de lavamanos", atributos: { medida: "1/2" } }], "llave 3/4", {});
ok(r[0]?.id === "x", "un atributo (medida 3/4) ayuda a encontrar el producto correcto");
ok(r[0]?.atributos?.medida === "3/4 pulgada", "los atributos viajan al resultado");

}

conBase().then(() => {
console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
process.exit(fallos === 0 ? 0 : 1);
}).catch((e) => { console.error(e); process.exit(1); });
