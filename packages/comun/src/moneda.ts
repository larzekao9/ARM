/**
 * Países y monedas en los que puede vender un negocio. `negocios.moneda` guarda `Bs` (como siempre)
 * o el código internacional (`COP`, `USD`…). Nova tiene la misma tabla en `agente/moneda.py`.
 */
export type Moneda = {
  codigo: string;
  simbolo: string;
  nombre: string;
  /** Con 0, los enteros se escriben sin decimales: «$ 99.000». */
  decimales: 0 | 2;
  /** `1,234.50` en lugar de `1.234,50`. */
  comaDeMiles?: true;
  /** Cuánto equivale, a grandes rasgos, a 1 boliviano. Solo ajusta avisos de «precio raro»; nunca convierte precios. */
  escala: number;
};

const LISTA: Moneda[] = [
  { codigo: "Bs", simbolo: "Bs", nombre: "Bolivianos", decimales: 2, escala: 1 },
  { codigo: "COP", simbolo: "$", nombre: "Pesos colombianos", decimales: 0, escala: 500 },
  { codigo: "PEN", simbolo: "S/", nombre: "Soles peruanos", decimales: 2, comaDeMiles: true, escala: 0.5 },
  { codigo: "USD", simbolo: "US$", nombre: "Dólares", decimales: 2, comaDeMiles: true, escala: 0.14 },
  { codigo: "ARS", simbolo: "$", nombre: "Pesos argentinos", decimales: 0, escala: 200 },
  { codigo: "CLP", simbolo: "$", nombre: "Pesos chilenos", decimales: 0, escala: 130 },
  { codigo: "PYG", simbolo: "₲", nombre: "Guaraníes", decimales: 0, escala: 1000 },
  { codigo: "UYU", simbolo: "$U", nombre: "Pesos uruguayos", decimales: 2, escala: 6 },
  { codigo: "BRL", simbolo: "R$", nombre: "Reales", decimales: 2, escala: 0.8 },
  { codigo: "MXN", simbolo: "$", nombre: "Pesos mexicanos", decimales: 2, comaDeMiles: true, escala: 2.6 },
  { codigo: "CRC", simbolo: "₡", nombre: "Colones", decimales: 0, escala: 70 },
  { codigo: "GTQ", simbolo: "Q", nombre: "Quetzales", decimales: 2, comaDeMiles: true, escala: 1.1 },
  { codigo: "HNL", simbolo: "L", nombre: "Lempiras", decimales: 2, comaDeMiles: true, escala: 3.7 },
  { codigo: "NIO", simbolo: "C$", nombre: "Córdobas", decimales: 2, comaDeMiles: true, escala: 5 },
  { codigo: "DOP", simbolo: "RD$", nombre: "Pesos dominicanos", decimales: 2, comaDeMiles: true, escala: 9 },
  { codigo: "EUR", simbolo: "€", nombre: "Euros", decimales: 2, escala: 0.13 },
];
export const MONEDAS: readonly Moneda[] = LISTA;
export const MONEDA_DEFECTO = "Bs";

/** Un valor desconocido se trata como bolivianos: es lo que tenían todos los negocios anteriores. */
export function monedaDe(codigo: string | null | undefined): Moneda {
  const c = codigo === "BOB" ? "Bs" : codigo;
  return LISTA.find((m) => m.codigo === c) ?? LISTA[0];
}
export const esMoneda = (codigo: string): boolean => LISTA.some((m) => m.codigo === codigo);

/** «Bs 1.450,00», «$ 99.000», «S/ 1,450.00». */
export function formatearMonto(valor: number, codigo?: string | null): string {
  const m = monedaDe(codigo);
  const dec = m.decimales === 0 && Number.isInteger(Math.round(valor * 100) / 100) ? 0 : 2;
  const [ent, frac] = Math.abs(valor).toFixed(dec).split(".");
  const miles = ent.replace(/\B(?=(\d{3})+$)/g, m.comaDeMiles ? "," : ".");
  return `${m.simbolo} ${valor < 0 ? "-" : ""}${miles}${frac ? `${m.comaDeMiles ? "." : ","}${frac}` : ""}`;
}

export type Pais = { codigo: string; nombre: string; moneda: string; zona: string; prefijo: string; /** Celular sin código de país. */ celular: RegExp };
export const PAISES: readonly Pais[] = [
  { codigo: "BO", nombre: "Bolivia", moneda: "Bs", zona: "America/La_Paz", prefijo: "591", celular: /^[67]\d{7}$/ },
  { codigo: "CO", nombre: "Colombia", moneda: "COP", zona: "America/Bogota", prefijo: "57", celular: /^3\d{9}$/ },
  { codigo: "PE", nombre: "Perú", moneda: "PEN", zona: "America/Lima", prefijo: "51", celular: /^9\d{8}$/ },
  { codigo: "EC", nombre: "Ecuador", moneda: "USD", zona: "America/Guayaquil", prefijo: "593", celular: /^0?9\d{8}$/ },
  { codigo: "AR", nombre: "Argentina", moneda: "ARS", zona: "America/Argentina/Buenos_Aires", prefijo: "549", celular: /^[1-9]\d{9}$/ },
  { codigo: "CL", nombre: "Chile", moneda: "CLP", zona: "America/Santiago", prefijo: "56", celular: /^9\d{8}$/ },
  { codigo: "PY", nombre: "Paraguay", moneda: "PYG", zona: "America/Asuncion", prefijo: "595", celular: /^0?9\d{8}$/ },
  { codigo: "UY", nombre: "Uruguay", moneda: "UYU", zona: "America/Montevideo", prefijo: "598", celular: /^0?9\d{7}$/ },
  { codigo: "BR", nombre: "Brasil", moneda: "BRL", zona: "America/Sao_Paulo", prefijo: "55", celular: /^[1-9]\d9\d{8}$/ },
  { codigo: "MX", nombre: "México", moneda: "MXN", zona: "America/Mexico_City", prefijo: "52", celular: /^[1-9]\d{9}$/ },
  { codigo: "CR", nombre: "Costa Rica", moneda: "CRC", zona: "America/Costa_Rica", prefijo: "506", celular: /^[5-8]\d{7}$/ },
  { codigo: "GT", nombre: "Guatemala", moneda: "GTQ", zona: "America/Guatemala", prefijo: "502", celular: /^[3-5]\d{7}$/ },
  { codigo: "HN", nombre: "Honduras", moneda: "HNL", zona: "America/Tegucigalpa", prefijo: "504", celular: /^[389]\d{7}$/ },
  { codigo: "NI", nombre: "Nicaragua", moneda: "NIO", zona: "America/Managua", prefijo: "505", celular: /^[5-8]\d{7}$/ },
  { codigo: "SV", nombre: "El Salvador", moneda: "USD", zona: "America/El_Salvador", prefijo: "503", celular: /^[67]\d{7}$/ },
  { codigo: "PA", nombre: "Panamá", moneda: "USD", zona: "America/Panama", prefijo: "507", celular: /^6\d{7}$/ },
  { codigo: "DO", nombre: "República Dominicana", moneda: "DOP", zona: "America/Santo_Domingo", prefijo: "1", celular: /^8[024]9\d{7}$/ },
  { codigo: "US", nombre: "Estados Unidos", moneda: "USD", zona: "America/New_York", prefijo: "1", celular: /^[2-9]\d{9}$/ },
  { codigo: "ES", nombre: "España", moneda: "EUR", zona: "Europe/Madrid", prefijo: "34", celular: /^[67]\d{8}$/ },
];
export const paisDe = (codigo: string | null | undefined): Pais => PAISES.find((p) => p.codigo === codigo) ?? PAISES[0];
