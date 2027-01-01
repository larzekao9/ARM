export type PuntoDia = { dia: string; total: number; pedidos: number };

export type BarraGrafico = {
  clave: string;
  etiquetaCorta: string;
  etiquetaDetalle: string;
  total: number;
  pedidos: number;
};

const fmtCorto = new Intl.DateTimeFormat("es-BO", { day: "numeric", month: "short" });
const fmtLargo = new Intl.DateTimeFormat("es-BO", { day: "numeric", month: "long" });
const fmtMes = new Intl.DateTimeFormat("es-BO", { month: "long" });

function fechaLocal(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const f = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(f.getTime()) ? null : f;
}

function etiquetaDiaCorto(iso: string): string {
  const f = fechaLocal(iso);
  if (!f) return iso.slice(5);
  return fmtCorto.format(f).replace(/\.$/, "");
}

function etiquetaRango(ini: string, fin: string): string {
  const f1 = fechaLocal(ini);
  const f2 = fechaLocal(fin);
  if (!f1 || !f2) return ini === fin ? ini : `${ini} al ${fin}`;
  if (ini === fin) return fmtLargo.format(f1);
  if (f1.getFullYear() === f2.getFullYear() && f1.getMonth() === f2.getMonth()) {
    return `${f1.getDate()} al ${f2.getDate()} de ${fmtMes.format(f2)}`;
  }
  return `${fmtLargo.format(f1)} al ${fmtLargo.format(f2)}`;
}

/**
 * Agrupa la serie diaria para el gráfico:
 * - Con 90 días (o más de 45), agrupa por semanas de 7 días para que las barras y etiquetas sean legibles.
 * - Con 7 o 30 días, conserva un punto por día.
 */
export function agruparSerieGrafico(porDia: PuntoDia[], dias: number): BarraGrafico[] {
  if (dias >= 90 || porDia.length > 45) {
    const barras: BarraGrafico[] = [];
    for (let i = 0; i < porDia.length; i += 7) {
      const bloque = porDia.slice(i, i + 7);
      if (bloque.length === 0) continue;
      const ini = bloque[0].dia;
      const fin = bloque[bloque.length - 1].dia;
      const total = Math.round(bloque.reduce((s, x) => s + x.total, 0) * 100) / 100;
      const pedidos = bloque.reduce((s, x) => s + x.pedidos, 0);
      barras.push({
        clave: `${ini}..${fin}`,
        etiquetaCorta: etiquetaDiaCorto(ini),
        etiquetaDetalle: etiquetaRango(ini, fin),
        total,
        pedidos,
      });
    }
    return barras;
  }

  return porDia.map((d) => ({
    clave: d.dia,
    etiquetaCorta: etiquetaDiaCorto(d.dia),
    etiquetaDetalle: etiquetaRango(d.dia, d.dia),
    total: d.total,
    pedidos: d.pedidos,
  }));
}
