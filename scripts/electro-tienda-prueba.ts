// Crea un negocio de PRUEBA de electrodomésticos («Casa Electro Andina») con 5 categorías × 6 productos, cuenta del dueño,
// horario, dirección, cobro y tienda web encendida. Sirve para probar la tienda web, la subida de fotos en lote y los enlaces del agente.
// Uso:
//   npm run db:electro-tienda                       crea el negocio (si ya existe, avisa y no toca nada)
//   npm run db:electro-tienda -- --reiniciar        borra ESE negocio y lo vuelve a crear
//   npm run db:electro-tienda -- --fotos <carpeta>  sube las fotos de la carpeta con la subida en lote (el archivo se llama como el código: CO-001.jpg)
// Solo local: la cuenta de abajo es de prueba (nunca usarla fuera de esta máquina).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import { crearProducto, type NuevoProducto } from "../arm/src/casos-de-uso/alta-producto";
import {
  guardarEntregaNegocio,
  guardarHorarioNegocio,
  guardarPagosNegocio,
  guardarTiendaNegocio,
  guardarUbicacionNegocio,
} from "../arm/src/models/negocio";
import { MAX_ARCHIVOS_LOTE, subirFotosEnLote } from "../arm/src/models/catalogo";

export const CUENTA_ELECTRO_TIENDA = { email: "dueno@casaelectro.test", nombre: "Rosa Villarroel", clave: "CasaElectro-2026" };
const NOMBRE = "Casa Electro Andina";
const SLUG_TIENDA = "casa-electro-andina";
const WHATSAPP_TIENDA = "59170000111";

type P = Omit<NuevoProducto, "categoria">;
const CATALOGO: Array<{ categoria: string; productos: P[] }> = [
  {
    categoria: "Cocina",
    productos: [
      { id: "CO-001", nombre: "Licuadora de vaso de vidrio 600 W", marca: "Kasa", precioBs: 280, stock: 24, descripcion: "Licuadora con vaso de vidrio de 1,5 litros, 5 velocidades y función pulso. Cuchillas de acero inoxidable.", atributos: { potencia: "600 W", capacidad: "1,5 L", garantia: "12 meses" } },
      { id: "CO-002", nombre: "Batidora de pie 5 litros", marca: "Aurora", precioBs: 950, stock: 9, descripcion: "Batidora planetaria con bowl de acero de 5 litros, 6 velocidades y tres accesorios (gancho, batidor y pala).", atributos: { potencia: "800 W", capacidad: "5 L", color: "Rojo", garantia: "12 meses" } },
      { id: "CO-003", nombre: "Horno microondas 20 litros", marca: "TecnoVida", precioBs: 1150, stock: 14, descripcion: "Microondas con plato giratorio, 5 niveles de potencia y descongelado automático.", atributos: { potencia: "700 W", capacidad: "20 L", garantia: "12 meses" } },
      { id: "CO-004", nombre: "Freidora de aire 4 litros", marca: "Kasa", precioBs: 690, stock: 18, descripcion: "Fríe con poco o nada de aceite. Temperatura regulable hasta 200 °C y temporizador de 30 minutos.", atributos: { potencia: "1500 W", capacidad: "4 L", color: "Negro", garantia: "12 meses" } },
      { id: "CO-005", nombre: "Tostadora de 2 ranuras", marca: "Aurora", precioBs: 220, stock: 30, descripcion: "Tostadora con 7 niveles de tostado, bandeja recogemigas y función descongelar.", atributos: { potencia: "800 W", ranuras: "2", garantia: "6 meses" } },
      { id: "CO-006", nombre: "Arrocera eléctrica 1,8 litros", marca: "TecnoVida", precioBs: 340, stock: 3, stockMinimo: 5, descripcion: "Cocina hasta 10 tazas de arroz. Mantiene caliente automáticamente. Incluye vaporera y cuchara.", atributos: { potencia: "700 W", capacidad: "1,8 L", garantia: "6 meses" } },
    ],
  },
  {
    categoria: "Línea blanca",
    productos: [
      { id: "LB-001", nombre: "Refrigerador 2 puertas 300 litros", marca: "Frigora", precioBs: 4200, stock: 6, stockMinimo: 2, descripcion: "Refrigerador no frost con congelador superior, estantes de vidrio templado y bajo consumo de energía.", atributos: { capacidad: "300 L", color: "Plateado", garantia: "24 meses" } },
      { id: "LB-002", nombre: "Congelador horizontal 250 litros", marca: "Frigora", precioBs: 3100, stock: 4, descripcion: "Congelador tipo baúl con canasta removible y cerradura. Ideal para negocios.", atributos: { capacidad: "250 L", color: "Blanco", garantia: "24 meses" } },
      { id: "LB-003", nombre: "Lavadora de carga frontal 9 kg", marca: "Lavamax", precioBs: 3600, stock: 5, descripcion: "Lavadora automática con 14 programas, centrifugado de 1200 rpm y puerta con seguro para niños.", atributos: { capacidad: "9 kg", color: "Blanco", garantia: "24 meses" } },
      { id: "LB-004", nombre: "Secadora de ropa 8 kg", marca: "Lavamax", precioBs: 3900, stock: 0, descripcion: "Secadora por condensación con sensor de humedad y 12 programas. Sin necesidad de ducto de salida.", atributos: { capacidad: "8 kg", color: "Blanco", garantia: "24 meses" } },
      { id: "LB-005", nombre: "Lavavajillas 12 servicios", marca: "Frigora", precioBs: 4300, stock: 2, stockMinimo: 2, descripcion: "Lavavajillas independiente con 6 programas, media carga y secado extra.", atributos: { capacidad: "12 servicios", color: "Acero", garantia: "24 meses" } },
      { id: "LB-006", nombre: "Cocina a gas 4 hornallas con horno", marca: "Casalia", precioBs: 2300, stock: 8, descripcion: "Cocina con encendido eléctrico, horno de 60 litros con grill y tapa de vidrio.", atributos: { hornallas: "4", color: "Acero", garantia: "12 meses" } },
    ],
  },
  {
    categoria: "Climatización",
    productos: [
      { id: "CL-001", nombre: "Aire acondicionado split 12.000 BTU", marca: "Climax", precioBs: 3890, stock: 10, stockMinimo: 3, descripcion: "Aire frío/calor con control remoto, modo dormir y filtro lavable. Instalación aparte.", atributos: { capacidad: "12.000 BTU", voltaje: "220 V", garantia: "24 meses" } },
      { id: "CL-002", nombre: "Ventilador de pie 16 pulgadas", marca: "Climax", precioBs: 360, stock: 25, descripcion: "Ventilador con altura regulable, 3 velocidades y oscilación.", atributos: { potencia: "60 W", tamano: "16 pulgadas", garantia: "12 meses" } },
      { id: "CL-003", nombre: "Calefactor eléctrico 2000 W", marca: "Casalia", precioBs: 280, stock: 40, descripcion: "Calefactor con termostato regulable, protección contra sobrecalentamiento y dos niveles de potencia.", atributos: { potencia: "2000 W", voltaje: "220 V", garantia: "6 meses" } },
      { id: "CL-004", nombre: "Deshumidificador 12 litros", marca: "Climax", precioBs: 1450, stock: 0, descripcion: "Quita la humedad de ambientes cerrados. Tanque de 2,5 litros con apagado automático.", atributos: { capacidad: "12 L/día", garantia: "12 meses" } },
      { id: "CL-005", nombre: "Ventilador de techo con luz", marca: "Aurora", precioBs: 520, stock: 12, descripcion: "Ventilador de techo de 3 aspas con luminaria LED, control de cadena y giro reversible.", atributos: { aspas: "3", potencia: "55 W", garantia: "12 meses" } },
      { id: "CL-006", nombre: "Purificador de aire con filtro HEPA", marca: "TecnoVida", precioBs: 1250, stock: 7, descripcion: "Purificador para ambientes de hasta 30 m² con filtro HEPA y sensor de calidad del aire.", atributos: { cobertura: "30 m²", ruido: "25 dB", garantia: "12 meses" } },
    ],
  },
  {
    categoria: "Limpieza",
    productos: [
      { id: "LI-001", nombre: "Aspiradora vertical sin bolsa", marca: "Kasa", precioBs: 780, stock: 15, descripcion: "Aspiradora vertical con depósito lavable, filtro HEPA y cable de 5 metros.", atributos: { potencia: "1200 W", capacidad: "1,5 L", garantia: "12 meses" } },
      { id: "LI-002", nombre: "Robot aspirador con mapeo", marca: "TecnoVida", precioBs: 1890, stock: 5, descripcion: "Robot aspirador con mapeo, programación desde el celular y regreso automático a la base.", atributos: { bateria: "2600 mAh", autonomia: "120 min", garantia: "12 meses" } },
      { id: "LI-003", nombre: "Plancha a vapor 2400 W", marca: "Aurora", precioBs: 260, stock: 33, descripcion: "Plancha con suela de cerámica, golpe de vapor y sistema antigoteo.", atributos: { potencia: "2400 W", deposito: "300 ml", garantia: "6 meses" } },
      { id: "LI-004", nombre: "Aspiradora de mano inalámbrica", marca: "Kasa", precioBs: 340, stock: 20, descripcion: "Aspiradora portátil recargable para el auto y el hogar. Incluye boquillas y cepillo.", atributos: { bateria: "2000 mAh", autonomia: "30 min", garantia: "6 meses" } },
      { id: "LI-005", nombre: "Hidrolavadora 1800 W", marca: "Casalia", precioBs: 980, stock: 6, descripcion: "Hidrolavadora de alta presión con manguera de 5 metros y lanza regulable.", atributos: { presion: "130 bar", potencia: "1800 W", garantia: "12 meses" } },
      { id: "LI-006", nombre: "Limpiador a vapor multiuso", marca: "Aurora", precioBs: 590, stock: 11, descripcion: "Limpia y desinfecta pisos, azulejos y vidrios con vapor, sin químicos.", atributos: { potencia: "1500 W", deposito: "350 ml", garantia: "12 meses" } },
    ],
  },
  {
    categoria: "Audio y TV",
    productos: [
      { id: "AV-001", nombre: "Televisor LED 43 pulgadas Full HD", marca: "TecnoVida", precioBs: 2490, stock: 12, stockMinimo: 4, descripcion: "Smart TV Full HD con WiFi, tres entradas HDMI y control remoto con acceso a aplicaciones.", atributos: { pantalla: "43 pulgadas", resolucion: "Full HD", garantia: "12 meses" } },
      { id: "AV-002", nombre: "Barra de sonido 2.1 con subwoofer", marca: "Sonora", precioBs: 780, stock: 9, descripcion: "Barra de sonido con Bluetooth, entrada óptica y subwoofer inalámbrico.", atributos: { potencia: "120 W", conexion: "Bluetooth / óptica", garantia: "12 meses" } },
      { id: "AV-003", nombre: "Parlante Bluetooth portátil resistente al agua", marca: "Sonora", precioBs: 340, stock: 28, descripcion: "Parlante compacto con 12 horas de batería y protección IPX7. Se puede emparejar con otro parlante.", atributos: { bateria: "12 horas", proteccion: "IPX7", garantia: "6 meses" } },
      { id: "AV-004", nombre: "Proyector Full HD portátil", marca: "TecnoVida", precioBs: 1650, stock: 0, descripcion: "Proyector con imagen de hasta 120 pulgadas, entradas HDMI y USB.", atributos: { resolucion: "Full HD", brillo: "3500 lúmenes", garantia: "12 meses" } },
      { id: "AV-005", nombre: "Audífonos inalámbricos con micrófono", marca: "Sonora", precioBs: 290, stock: 35, descripcion: "Audífonos Bluetooth con cancelación de ruido básica y 20 horas de batería.", atributos: { bateria: "20 horas", conexion: "Bluetooth 5.0", garantia: "6 meses" } },
      { id: "AV-006", nombre: "Radio portátil AM/FM recargable", marca: "Casalia", precioBs: 190, stock: 16, descripcion: "Radio con antena telescópica, linterna y entrada USB. Batería recargable.", atributos: { bandas: "AM / FM", bateria: "1800 mAh", garantia: "6 meses" } },
    ],
  },
];

async function tenantExistente(): Promise<string | null> {
  const [c] = await db.select({ tenantId: schema.cuentas.tenantId }).from(schema.cuentas).where(eq(schema.cuentas.email, CUENTA_ELECTRO_TIENDA.email));
  return c?.tenantId ?? null;
}

async function borrarNegocio(tenantId: string) {
  if (!/^[a-z0-9_-]+$/i.test(tenantId)) throw new Error("tenantId inválido");
  await pool.query(`DO $$ DECLARE t text; p int; BEGIN
    FOR p IN 1..12 LOOP FOR t IN SELECT table_name FROM information_schema.columns WHERE column_name='tenant_id' AND table_schema='public' AND table_name <> 'negocios' LOOP
      BEGIN EXECUTE format('DELETE FROM %I WHERE tenant_id = %L', t, '${tenantId}'); EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    END LOOP; END LOOP; DELETE FROM negocios WHERE tenant_id = '${tenantId}'; END $$;`);
}

async function subirFotos(tenantId: string, carpeta: string) {
  if (!existsSync(carpeta)) throw new Error(`No existe la carpeta ${carpeta}`);
  const archivos = readdirSync(carpeta).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
  console.log(`Subiendo ${archivos.length} foto(s) de ${carpeta} con la subida en lote…`);
  let subidas = 0;
  const errores: string[] = [];
  for (let i = 0; i < archivos.length; i += MAX_ARCHIVOS_LOTE) {
    const lote = archivos.slice(i, i + MAX_ARCHIVOS_LOTE).map((nombre) => ({ nombre, bytes: readFileSync(path.join(carpeta, nombre)) }));
    const r = await subirFotosEnLote(tenantId, lote, CUENTA_ELECTRO_TIENDA.email);
    subidas += r.subidas;
    for (const e of r.errores) errores.push(`${e.archivo}: ${e.motivo}`);
  }
  console.log(`✅ Fotos subidas: ${subidas}${errores.length ? ` · con error: ${errores.join(", ")}` : ""}`);
}

async function main() {
  const args = process.argv.slice(2);
  const reiniciar = args.includes("--reiniciar");
  const iFotos = args.indexOf("--fotos");
  const carpetaFotos = iFotos >= 0 ? args[iFotos + 1] : null;
  if (iFotos >= 0 && !carpetaFotos) throw new Error("Falta la carpeta después de --fotos");

  let tenantId = await tenantExistente();
  if (tenantId && reiniciar) {
    console.log(`Borrando el negocio anterior (${tenantId})…`);
    await db.delete(schema.cuentas).where(eq(schema.cuentas.email, CUENTA_ELECTRO_TIENDA.email));
    await borrarNegocio(tenantId);
    tenantId = null;
  }
  if (tenantId) {
    console.log(`El negocio ya existe (${tenantId}); no se crea de nuevo (use --reiniciar para borrarlo y recrearlo).`);
    if (carpetaFotos) await subirFotos(tenantId, carpetaFotos);
    return;
  }

  const alta = await crearNegocioYCuenta({ nombreNegocio: NOMBRE, rubro: "electrodomésticos", ...CUENTA_ELECTRO_TIENDA, plan: "basico" });
  if (!alta.ok) throw new Error(alta.error);
  tenantId = alta.tenantId;
  const usuario = CUENTA_ELECTRO_TIENDA.email;
  const exigir = (r: { ok: boolean; error?: string }, paso: string) => {
    if (!r.ok) throw new Error(`${paso}: ${(r as { error?: string }).error}`);
  };

  const tramo = (d: string, h: string) => [{ desde: d, hasta: h }];
  exigir(
    await guardarHorarioNegocio(
      tenantId,
      { lunes: tramo("09:00", "19:00"), martes: tramo("09:00", "19:00"), miercoles: tramo("09:00", "19:00"), jueves: tramo("09:00", "19:00"), viernes: tramo("09:00", "19:00"), sabado: tramo("09:00", "14:00"), domingo: [] },
      usuario,
    ),
    "horario",
  );
  exigir(await guardarUbicacionNegocio(tenantId, { direccion: "Av. Heroínas #512, esquina Ayacucho", ciudad: "Cochabamba", pais: "Bolivia", link: "" }, usuario), "ubicación");
  exigir(await guardarPagosNegocio(tenantId, { qr: false, titular: "", cuenta: "", efectivo: true, imagenQr: null, confirmaVigencia: false }, usuario), "pagos");
  exigir(await guardarEntregaNegocio(tenantId, true, usuario), "entrega");
  await db.update(schema.negocios).set({ estado: "publicado" }).where(eq(schema.negocios.tenantId, tenantId));

  let total = 0;
  for (const { categoria, productos } of CATALOGO) {
    for (const p of productos) {
      exigir(await crearProducto(tenantId, { ...p, categoria }, usuario), `producto ${p.id}`);
      total++;
    }
  }
  exigir(await guardarTiendaNegocio(tenantId, { activa: true, slug: SLUG_TIENDA, whatsapp: WHATSAPP_TIENDA }, usuario), "tienda web");

  console.log(`✅ Negocio «${NOMBRE}» creado (${tenantId}): ${CATALOGO.length} categorías, ${total} productos, tienda web encendida en /tienda/${SLUG_TIENDA}`);
  console.log(`   Cuenta del dueño (solo local): ${CUENTA_ELECTRO_TIENDA.email} (la clave está en este script).`);
  if (carpetaFotos) await subirFotos(tenantId, carpetaFotos);
}

main()
  .catch((e) => {
    console.error("FALLÓ:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
