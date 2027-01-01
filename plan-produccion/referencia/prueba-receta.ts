import { LISTAS } from "./listas";
import { aplicarReceta, revisarReceta } from "./receta";
let mal = 0;
const ok = (n: string, bien: boolean, d: unknown = "") => { if (!bien) mal++; console.log(`${bien ? "✅" : "❌"} ${n}`, bien ? "" : JSON.stringify(d)); };
for (const l of LISTAS) {
  const motivo = revisarReceta(l.receta, l.filas);
  const f = aplicarReceta(l.filas, l.receta, { cambio: l.cambio });
  const suma = Math.round(f.reduce((s, x) => s + Number(x.precio), 0) * 100) / 100;
  const igual = (a: object | undefined, b: Record<string, string>) => Object.entries(b).every(([k, v]) => (a as Record<string, unknown> | undefined)?.[k] === v);
  ok(l.nombre, !motivo && f.length === l.esperado.productos && suma === l.esperado.suma && igual(f[0], l.esperado.primero) && igual(f.at(-1), l.esperado.ultimo), { motivo, n: f.length, suma, a: f[0], z: f.at(-1) });
}
const r = LISTAS[0].receta;
ok("dos precios se rechaza", /más de un precio/.test(revisarReceta({ ...r, columnas: [...r.columnas.filter((x) => x.indice !== 4), { indice: 4, campo: "precio", variante: null }] }, LISTAS[0].filas) ?? ""));
ok("columna inexistente se rechaza", revisarReceta({ ...r, columnas: [{ indice: 99, campo: "nombre", variante: null }] }, LISTAS[0].filas) !== null);
process.exit(mal ? 1 : 0);
