import type { Celda, Receta } from "./receta"; // al copiar: ajustar a la ruta nueva

/** Siete listas como las que traen los negocios, con la receta correcta y lo que debe salir. Todo inventado. */
type Col = Receta["columnas"][number];
const c = (indice: number, campo: Col["campo"], variante: string | null = null): Col => ({ indice, campo, variante });
export const LISTAS: Array<{ nombre: string; filas: Celda[][]; receta: Receta; cambio?: number; esperado: { productos: number; suma: number; primero: Record<string, string>; ultimo: Record<string, string> } }> = [
  {
    nombre: "ferretería con grupos",
    filas: [["FERRETERÍA EL TORNILLO"], ["Lista al 15/12/2026"], ["COD", "ARTICULO", "MEDIDA", "P. COSTO", "P. VENTA", "EXIST."], ["HERRAMIENTAS"], ["H-01", "Martillo", "16 oz", 40, 65, 12], ["H-02", "Alicate", "8\"", 30, "48,50", 7], ["PLOMERÍA"], ["P-01", "Codo PVC", "1/2\"", 1.5, 3, 200]],
    receta: { tituloDesde: 3, tituloHasta: 3, primeraFila: 4, filasDeCategoria: true, moneda: "BOB", columnas: [c(1, "codigo"), c(2, "nombre"), c(3, "nombre"), c(4, "ignorar"), c(5, "precio"), c(6, "stock")] },
    esperado: { productos: 3, suma: 116.5, primero: { nombre: "Martillo 16 oz", categoria: "HERRAMIENTAS", precio: "65", stock: "12" }, ultimo: { nombre: "Codo PVC 1/2\"", categoria: "PLOMERÍA", precio: "3" } },
  },
  {
    nombre: "ropa con stock por talla",
    filas: [["Modelo", "Color", "Precio Bs", "S", "M", "L"], ["Polera básica", "Negro", 80, 5, 3, null], ["Polera básica", "Blanco", 80, 0, 4, 2]],
    receta: { tituloDesde: 1, tituloHasta: 1, primeraFila: 2, filasDeCategoria: false, moneda: "BOB", columnas: [c(1, "nombre"), c(2, "nombre"), c(3, "precio"), c(4, "stock_por_variante", "Talla S"), c(5, "stock_por_variante", "Talla M"), c(6, "stock_por_variante", "Talla L")] },
    esperado: { productos: 5, suma: 400, primero: { nombre: "Polera básica Negro - Talla S", stock: "5" }, ultimo: { nombre: "Polera básica Blanco - Talla L", stock: "2" } },
  },
  {
    nombre: "sin títulos",
    filas: [["Arroz 1 kg", "9,50", 40], ["Aceite 900 ml", "14", 22]],
    receta: { tituloDesde: 0, tituloHasta: 0, primeraFila: 1, filasDeCategoria: false, moneda: "desconocida", columnas: [c(1, "nombre"), c(2, "precio"), c(3, "stock")] },
    esperado: { productos: 2, suma: 23.5, primero: { nombre: "Arroz 1 kg", precio: "9.5" }, ultimo: { nombre: "Aceite 900 ml", stock: "22" } },
  },
  {
    nombre: "electrónica en dólares",
    filas: [["Producto", "Marca", "Modelo", "Precio USD", "Cant"], ["Audífonos", "Sony", "WH-520", 45, 6], ["Teclado", "Logitech", "K120", 12.5, 10]],
    receta: { tituloDesde: 1, tituloHasta: 1, primeraFila: 2, filasDeCategoria: false, moneda: "USD", columnas: [c(1, "nombre"), c(2, "marca"), c(3, "nombre"), c(4, "precio"), c(5, "stock")] },
    cambio: 10, esperado: { productos: 2, suma: 575, primero: { nombre: "Audífonos WH-520", marca: "Sony", precio: "450.00" }, ultimo: { precio: "125.00" } },
  },
  {
    nombre: "repuestos con títulos en dos filas",
    filas: [["REPUESTO", null, "PRECIO", null], ["Código", "Detalle", "Mayor", "Menor"], ["F-100", "Filtro de aceite", 25, 35], ["B-200", "Bujía", 10, 18]],
    receta: { tituloDesde: 1, tituloHasta: 2, primeraFila: 3, filasDeCategoria: false, moneda: "BOB", columnas: [c(1, "codigo"), c(2, "nombre"), c(3, "ignorar"), c(4, "precio")] },
    esperado: { productos: 2, suma: 53, primero: { codigo: "F-100", precio: "35" }, ultimo: { nombre: "Bujía" } },
  },
  {
    nombre: "menú con porciones",
    filas: [["PIZZAS", "Personal", "Mediana", "Familiar"], ["Napolitana", 35, 60, 85], ["Hawaiana", "-", 65, 90]],
    receta: { tituloDesde: 1, tituloHasta: 1, primeraFila: 2, filasDeCategoria: false, moneda: "BOB", columnas: [c(1, "nombre"), c(2, "precio_por_variante", "Personal"), c(3, "precio_por_variante", "Mediana"), c(4, "precio_por_variante", "Familiar")] },
    esperado: { productos: 5, suma: 335, primero: { nombre: "Napolitana - Personal", precio: "35" }, ultimo: { nombre: "Hawaiana - Familiar", precio: "90" } },
  },
  {
    nombre: "5.000 productos",
    filas: [["SKU", "Nombre", "Precio", "Stock"], ...Array.from({ length: 5000 }, (_, i): Celda[] => [`Z-${i + 1}`, `Repuesto ${i + 1}`, 10, 1])],
    receta: { tituloDesde: 1, tituloHasta: 1, primeraFila: 2, filasDeCategoria: false, moneda: "BOB", columnas: [c(1, "codigo"), c(2, "nombre"), c(3, "precio"), c(4, "stock")] },
    esperado: { productos: 5000, suma: 50000, primero: { codigo: "Z-1" }, ultimo: { codigo: "Z-5000" } },
  },
];
