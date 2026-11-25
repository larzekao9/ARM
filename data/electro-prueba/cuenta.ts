/** Cuentas de PRUEBA (solo para la base local de desarrollo; nunca usar estas claves en producción). */
export const CUENTAS_PRUEBA = [
  { email: "marta@electrohogar.test", nombre: "Marta Rojas", rol: "dueno", clave: "ElectroPrueba-2026" },
  { email: "carlos@electrohogar.test", nombre: "Carlos Vendedor", rol: "vendedor", clave: "ElectroPrueba-2026" },
] as const;

export const NEGOCIO_PRUEBA = {
  nombre: "ElectroHogar Santa Cruz",
  rubro: "venta de electrodomésticos y tecnología",
  ciudad: "Santa Cruz de la Sierra",
  direccion: "Av. San Martín 450, esquina Libertad (datos de ejemplo)",
  horarioTexto: "Lunes a Viernes 9:00 a 12:30 y 14:30 a 19:00; Sábado 9:00 a 13:00; Domingo cerrado",
  zonas: [
    ["Centro", 15], ["Equipetrol", 20], ["Urbarí", 25], ["Zona Norte", 30], ["Zona Sur", 30],
    ["Plan 3000", 40], ["Villa 1ro de Mayo", 35], ["La Guardia", 45],
  ] as Array<[string, number]>,
};
