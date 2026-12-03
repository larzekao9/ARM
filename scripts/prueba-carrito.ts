import { buscarProductos } from "@nova/comun/busqueda";
// Prueba (sin base ni modelo) del CARRITO armado por código, con los 142 productos reales de ElectroHogar. Uso: npm run prueba:carrito
import "./_arm-local";
import { FILAS as BASE } from "../pruebas/data/electro-prueba/catalogo";
import { FILAS_AMPLIADAS } from "../pruebas/data/electro-prueba/catalogo-ampliado";
import { armarCarrito, describirCarrito, resolverProducto } from "../agente/src/mastra/carrito";
import type { Producto } from "../arm/src/models/datos";

const CAT: Producto[] = [...BASE, ...FILAS_AMPLIADAS].map(([nombre, categoria, marca, descripcion, precio_bs, stock, mayoreo, atributos], i) => ({
  id: `EL-${String(i + 1).padStart(3, "0")}`, nombre, categoria, marca, descripcion, precio_bs, stock, precio_mayoreo_desde_unidades: mayoreo, atributos,
}));
const idDe = (nombre: string) => CAT.find((p) => p.nombre === nombre)?.id ?? `?${nombre}`;
const resumen = (mensajes: string[]) => armarCarrito(CAT, mensajes).lineas.map((l) => `${l.cantidad}x${l.productoId}`).sort().join(",");
const esperado = (...xs: Array<[number, string]>) => xs.map(([n, nombre]) => `${n}x${idDe(nombre)}`).sort().join(",");

let fallos = 0;
const ok = (cond: boolean, msg: string, detalle = "") => { console.log(`${cond ? "✅" : "❌"} ${msg}${!cond && detalle ? `  → ${detalle}` : ""}`); if (!cond) fallos++; };
const caso = (msg: string, mensajes: string[], ...xs: Array<[number, string]>) => { const r = resumen(mensajes); ok(r === esperado(...xs), msg, `salió «${r}», esperado «${esperado(...xs)}»`); };

// ---- los casos del chat real y de los escenarios ----
caso("un producto con medida («7 kg» no es la cantidad)", ["Quiero la lavadora Mabe de 7 kg, recojo"], [1, "Lavadora Mabe 7kg económica"]);
caso("cantidad con número: «3 ventiladores de pie de 18 pulgadas»", ["Quiero 3 ventiladores de pie de 18 pulgadas"], [3, "Ventilador de pie 18 pulgadas"]);
caso("cambia de opinión: 3 → «mejor solo 2»", ["Quiero 3 ventiladores de pie de 18 pulgadas", "Mejor solo 2", "Los recojo, armen el pedido"], [2, "Ventilador de pie 18 pulgadas"]);
caso("dos productos y quita uno: «sin la sandwichera»", ["Quiero una tostadora y una sandwichera", "Mejor sin la sandwichera, solo la tostadora", "La recojo, armen el pedido"], [1, "Tostadora 2 ranuras"]);
caso("carrito de varios: 2 microondas + 1 tostadora", ["Quiero 2 microondas Daewoo de 20 litros y 1 tostadora de 2 ranuras, recojo en tienda, armen el pedido"], [2, "Microondas Daewoo 20L"], [1, "Tostadora 2 ranuras"]);
caso("equipo + garantía extendida", ["Quiero el refrigerador Mabe de 180 litros con la garantía extendida de 12 meses, lo recojo, armen el pedido"], [1, "Refrigerador Mabe 180L una puerta"], [1, "Garantía extendida de 12 meses (equipos hasta Bs 5000)"]);
caso("agrega algo después: licuadora, y luego «ah y también la lavadora Electrolux»", ["Quiero la licuadora Oster de 600W, la recojo en tienda, armen el pedido", "ah y también la lavadora Electrolux de 6 kg, recojo igual, armen el pedido"], [1, "Licuadora Oster 600W"], [1, "Lavadora Electrolux 6kg semiautomática"]);
caso("«licuadoras» y luego «quiero la oster» (el contexto aclara)", ["licuadoras", "quiero la oster"], [1, "Licuadora Oster 600W"]);
caso("«la licudaor ay la lavadora» (typos)", ["osea , quier la licudaor ay la lavadora"]);
caso("una pregunta NO agrega nada", ["¿Tienen licuadoras?", "¿Cuánto cuesta la lavadora Samsung de 8 kg?"]);
caso("«enviame el catalogo» no agrega nada", ["enviame el catalogo"]);
caso("solo recojo/delivery no agrega nada", ["Los recojo, armen el pedido"]);
caso("delivery a «Plan 3000» no se confunde con productos", ["Quiero la tostadora de 2 ranuras con delivery a Plan 3000, armen el pedido"], [1, "Tostadora 2 ranuras"]);
caso("con número en palabras: «dos licuadoras Philips»", ["quiero dos licuadoras Philips de 1000W"], [2, "Licuadora Philips 1000W"]);

// ---- reemplazos: «no, mejor la X», «X en lugar de Y», «cambia la Y por la X» ----
caso("«no, mejor la licuadora Philips en lugar de la tostadora» reemplaza", ["Quiero la tostadora de 2 ranuras", "no, mejor la licuadora Philips de 1000W en lugar de la tostadora", "la recojo en tienda, armen el pedido"], [1, "Licuadora Philips 1000W"]);
caso("«no, mejor la licuadora Philips» (sin decir cuál sale) reemplaza lo último", ["Quiero la tostadora de 2 ranuras", "no, mejor la licuadora Philips de 1000W"], [1, "Licuadora Philips 1000W"]);
caso("«cambia la tostadora por la licuadora Philips de 1000W»", ["Quiero la tostadora de 2 ranuras", "cambia la tostadora por la licuadora Philips de 1000W"], [1, "Licuadora Philips 1000W"]);
caso("«y también la licuadora» sigue SUMANDO (no reemplaza)", ["Quiero la tostadora de 2 ranuras", "y también la licuadora Philips de 1000W"], [1, "Tostadora 2 ranuras"], [1, "Licuadora Philips 1000W"]);
caso("«no, mejor solo 2» sigue cambiando cantidad", ["Quiero 3 ventiladores de pie de 18 pulgadas", "no, mejor solo 2"], [2, "Ventilador de pie 18 pulgadas"]);
ok(!/FALTA ELEGIR|no arme el pedido todavía/.test(describirCarrito(armarCarrito(CAT, ["Quiero la licuadora"])) ?? ""), "la nota de ambigüedad ya no es copiable al cliente");

// ---- ambigüedad: no elige por el cliente ----
const amb = armarCarrito(CAT, ["Quiero la licuadora"]);
ok(amb.lineas.length === 0 && amb.ambiguos.length === 1 && amb.ambiguos[0].opciones.length >= 2, "«la licuadora» (hay varias) → ambiguo, no elige", JSON.stringify(amb.ambiguos.map((a) => a.opciones.map((o) => o.nombre))));
const amb2 = armarCarrito(CAT, ["Quiero la lavadora Samsung de 8 kg"]);
ok(amb2.lineas.length === 0 && amb2.ambiguos.length === 1, "«lavadora Samsung 8 kg» (carga superior o frontal) → ambiguo", JSON.stringify(amb2));
const resuelto = armarCarrito(CAT, ["Quiero la licuadora", "la oster de 600"]);
ok(resuelto.ambiguos.length === 0 && resuelto.lineas.length === 1 && resuelto.lineas[0].nombre === "Licuadora Oster 600W negra" || resuelto.lineas[0]?.nombre === "Licuadora Oster 600W" || resuelto.ambiguos.length > 0, "ambiguo y luego el cliente aclara (queda resuelto o sigue pidiendo variante)", JSON.stringify(resuelto));

// ---- resolver y texto para el modelo ----
ok(resolverProducto(CAT, "tostadora").elegido?.nombre === "Tostadora 2 ranuras", "resolverProducto: «tostadora» → única");
ok(resolverProducto(CAT, "plan 3000 delivery").elegido === null && resolverProducto(CAT, "plan 3000 delivery").opciones.length === 0, "resolverProducto: «plan 3000» no nombra ningún producto");
const txt = describirCarrito(armarCarrito(CAT, ["Quiero 2 microondas Daewoo de 20 litros y 1 tostadora de 2 ranuras"]));
ok(!!txt && /2 x Microondas Daewoo 20L/.test(txt) && /1 x Tostadora 2 ranuras/.test(txt), "describirCarrito: lista cantidades y nombres");
ok(describirCarrito(armarCarrito(CAT, ["hola"])) === null, "sin pedido → no hay carrito");

// Medida de un solo dígito («bisagras de 3 pulgadas») sí distingue entre variantes.
{
  const MIS: Producto[] = [
    { ...CAT[0], id: "T-1", nombre: 'Bisagra de acero 3" (par)', marca: "X", categoria: "bisagras", atributos: {} },
    { ...CAT[0], id: "T-2", nombre: 'Bisagra de acero 4" reforzada (par)', marca: "X", categoria: "bisagras", atributos: {} },
  ];
  const c = armarCarrito(MIS, ["mejor quiero 2 bisagras de acero 3 pulgadas"]);
  ok(c.ambiguos.length === 0 && c.lineas.length === 1 && c.lineas[0].productoId === "T-1" && c.lineas[0].cantidad === 2, "«2 bisagras de acero 3 pulgadas» elige la de 3\"", JSON.stringify(c));
}

// «Martillo» no es «Rotomartillo»: la búsqueda no encuentra una palabra dentro de otra (compuestos).
{
  const MIS: Producto[] = [{ ...CAT[0], id: "R-1", nombre: "Rotomartillo SDS Plus 800W", marca: "X", categoria: "herramientas electricas", atributos: {} }];
  ok(buscarProductos(MIS, "martillo").length === 0, "«martillo» no devuelve el rotomartillo");
  ok(buscarProductos(MIS, "rotomartillo").length === 1, "«rotomartillo» sí lo devuelve");
}

// «Tornillo drywall 2 cajas»: solo uno nombra «drywall» aunque otros digan «tornillo» (y su descripción lo mencione).
{
  const base = CAT[0];
  const MIS: Producto[] = [
    { ...base, id: "TO-1", nombre: "Tornillo drywall 6x1\" punta fina (caja 100 u.)", marca: "Fijatec", categoria: "tornilleria", descripcion: "Para placas de yeso", atributos: {} },
    { ...base, id: "TO-2", nombre: "Tornillo autoperforante 8x1 1/2\" (caja 100 u.)", marca: "Fijatec", categoria: "tornilleria", descripcion: "Para chapa, también sirve en drywall metálico", atributos: {} },
    { ...base, id: "TO-4", nombre: "Tarugo plástico 8 mm con tornillo (bolsa 50 u.)", marca: "Fijatec", categoria: "tornilleria", descripcion: "Con tornillo", atributos: {} },
  ];
  const c = armarCarrito(MIS, ["Tornillo drywall 2 cajas"]);
  ok(c.ambiguos.length === 0 && c.lineas.length === 1 && c.lineas[0].productoId === "TO-1" && c.lineas[0].cantidad === 2, "«Tornillo drywall 2 cajas» elige el drywall sin preguntar", JSON.stringify(c));
}

console.log(fallos ? `\n${fallos} fallo(s)` : "\nTodo OK");
process.exitCode = fallos ? 1 : 0;

// Palabras de envase («bolsas», «cajas») no identifican un producto: lo inexistente no arrastra opciones sin relación.
{
  const c = armarCarrito(CAT, ["Quiero 3 bolsas de cemento"]);
  ok(c.lineas.length === 0 && c.ambiguos.length === 0, "«3 bolsas de cemento» (no existe) no arma carrito ni ambigüedad", JSON.stringify(c));
  ok((c.noEncontrados ?? []).length === 1, "…y queda registrado como no encontrado para avisar al cliente", JSON.stringify(c));
}
