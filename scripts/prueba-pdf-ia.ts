// Mide el lector de PDF con el MODELO REAL en un catálogo en prosa (no es una lista simple). Uso: npm run prueba:pdf-ia
import { PDFDocument, StandardFonts } from "pdf-lib";
import { importarPdf } from "../arm/src/services/ia/importador-pdf";

async function crearPdf(lineas: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fuente = await doc.embedFont(StandardFonts.Helvetica);
  const pagina = doc.addPage([595, 842]);
  let y = 800;
  for (const l of lineas) { pagina.drawText(l, { x: 40, y, size: 10, font: fuente }); y -= 15; }
  return Buffer.from(await doc.save());
}

async function main() {
  const pdf = await crearPdf([
    "Bienvenida a Cosmeticos Primavera, su tienda de belleza y cuidado personal en Santa Cruz.",
    "Nuestra crema hidratante facial de 50ml, marca Nivea, tiene un precio de Bs 85.",
    "El labial mate rojo intenso de la marca Maybelline cuesta Bs 45 la unidad.",
    "Tambien ofrecemos shampoo de keratina Pantene de 400ml a Bs 62 y acondicionador a juego a Bs 58.",
    "La base liquida Revlon tono natural esta disponible por Bs 120.",
    "Atendemos de lunes a sabado. Escribanos al 70012345 para consultas.",
  ]);
  const t0 = Date.now();
  const r = await importarPdf(pdf);
  console.log(`vía: ${r.via} · tiempo: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const i of r.items) console.log(` - ${i.nombre} | Bs ${i.precioBs} | ${i.categoria} | ${i.marca} | ${i.avisos.join(",")}`);
  console.log("avisos:", r.errores);
  const esperados = new Map([["crema hidratante", 85], ["labial", 45], ["shampoo", 62], ["acondicionador", 58], ["base liquida", 120]]);
  let aciertos = 0;
  for (const [clave, precio] of esperados) if (r.items.some((i) => i.nombre.toLowerCase().includes(clave.split(" ")[0]) && i.precioBs === precio)) aciertos++;
  console.log(`aciertos (producto + precio correctos): ${aciertos} de ${esperados.size} · inventados con precio erróneo: ${r.items.filter((i) => i.precioBs !== null && ![85, 45, 62, 58, 120].includes(i.precioBs)).length}`);
}
main().catch((e) => { console.error("FALLÓ", e); process.exit(1); });
