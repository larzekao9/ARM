// Pruebas de validación de lo que configura el dueño (sin base de datos). Uso: npm run prueba:configuracion
import { armarUbicacion, coordenadasDeEnlace, enlaceDeMapaValido, horarioATexto, horarioVacio, idDeZona, limpiarTexto, validarHorario, validarMetodosPago, armarPagos, validarZonas, type Horario } from "../arm/src/models/configuracion";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

const semana = (o: Partial<Horario>): Horario => ({ ...horarioVacio(), ...o });
const turno = (desde: string, hasta: string) => [{ desde, hasta }];

// --- horario ---
const comercial = semana({ lunes: turno("08:00", "18:30"), martes: turno("08:00", "18:30"), miercoles: turno("08:00", "18:30"), jueves: turno("08:00", "18:30"), viernes: turno("08:00", "18:30"), sabado: turno("08:00", "13:00") });
ok(validarHorario(comercial) === null, "horario comercial válido");
ok(horarioATexto(comercial) === "Lunes a Viernes 8:00 a 18:30; Sábado 8:00 a 13:00; Domingo cerrado", `texto legible: «${horarioATexto(comercial)}»`);
ok(horarioATexto(horarioVacio()) === "", "una semana sin horarios → texto vacío (falta configurar)");
ok(horarioATexto(semana({ lunes: [{ desde: "09:00", hasta: "12:00" }, { desde: "14:00", hasta: "18:00" }] })).startsWith("Lunes 9:00 a 12:00 y 14:00 a 18:00"), "dos turnos el mismo día");
ok(validarHorario(semana({ lunes: turno("18:00", "08:00") })) !== null, "cierre antes de la apertura → error");
ok(validarHorario(semana({ lunes: turno("8:00", "18:00") })) !== null, "hora mal escrita (8:00 en vez de 08:00) → error");
ok(validarHorario(semana({ lunes: turno("25:00", "26:00") })) !== null, "hora imposible → error");
ok(validarHorario(semana({ lunes: [{ desde: "08:00", hasta: "13:00" }, { desde: "12:00", hasta: "18:00" }] })) !== null, "turnos solapados → error");
ok(validarHorario(semana({ lunes: [{ desde: "08:00", hasta: "09:00" }, { desde: "10:00", hasta: "11:00" }, { desde: "12:00", hasta: "13:00" }] })) !== null, "más de 2 turnos → error");

// --- enlaces y ubicación ---
ok(enlaceDeMapaValido("https://www.google.com/maps/place/X/@-17.783327,-63.182140,17z") !== null, "enlace de Google Maps → válido");
ok(enlaceDeMapaValido("https://maps.app.goo.gl/abc123") !== null, "enlace corto de Maps → válido");
ok(enlaceDeMapaValido("javascript:alert(1)") === null, "javascript: → rechazado");
ok(enlaceDeMapaValido("http://www.google.com/maps") === null, "http (sin https) → rechazado");
ok(enlaceDeMapaValido("https://sitio-malo.com/maps") === null, "sitio que no es de mapas → rechazado");
ok(enlaceDeMapaValido("https://google.com.evil.com/maps") === null, "dominio engañoso (google.com.evil.com) → rechazado");
const c1 = coordenadasDeEnlace("https://www.google.com/maps/place/X/@-17.783327,-63.182140,17z");
ok(c1?.lat === -17.783327 && c1.lng === -63.18214, "lee latitud y longitud del formato @lat,lng");
const c2 = coordenadasDeEnlace("https://www.google.com/maps?q=-16.5,-68.15");
ok(c2?.lat === -16.5 && c2.lng === -68.15, "lee latitud y longitud del formato ?q=lat,lng");
ok(coordenadasDeEnlace("https://www.google.com/maps/@95.5,-300.1,17z") === null, "coordenadas fuera de rango → ignoradas");
const u = armarUbicacion({ direccion: "Av. Comercio 123", link: "https://www.google.com/maps/@-17.78,-63.18,17z" });
ok(u.ok && u.ubicacion.lat === -17.78 && u.ubicacion.lng === -63.18, "ubicación: saca las coordenadas del enlace");
ok(!armarUbicacion({ direccion: "", link: "", lat: "", lng: "" }).ok, "ubicación vacía → error");
ok(!armarUbicacion({ lat: "-17.7", lng: "" , direccion: "x" }).ok, "latitud sin longitud → error");
ok(!armarUbicacion({ lat: "120", lng: "10", direccion: "x" }).ok, "latitud 120 → error");
ok(armarUbicacion({ lat: "-17.7", lng: "-63.1" }).ok, "solo coordenadas (botón 'usar mi ubicación') → válido");

// --- pagos ---
ok(validarMetodosPago([{ tipo: "qr", nombre: "Pago con QR", detalle: "A nombre de Mi Negocio" }, { tipo: "", nombre: "", detalle: "" }]).ok, "pagos: ignora filas vacías");
ok(!validarMetodosPago([{ tipo: "qr", nombre: "QR", detalle: "" }]).ok, "pagos: falta el detalle → error");
ok(!validarMetodosPago([{ tipo: "bitcoin-loco", nombre: "x", detalle: "y" }]).ok, "pagos: tipo desconocido → error");
// --- zonas ---
const z = validarZonas([{ nombre: "Centro", costo: "10" }, { nombre: "Norte", costo: "20,50" }, { nombre: "", costo: "" }]);
ok(z.ok && z.zonas.length === 2 && z.zonas[1].costoBs === 20.5, "zonas: acepta coma decimal y ignora filas vacías");
ok(!validarZonas([{ nombre: "Centro", costo: "-5" }]).ok, "zonas: costo negativo → error");
ok(!validarZonas([{ nombre: "Centro", costo: "abc" }]).ok, "zonas: costo no numérico → error");
ok(!validarZonas([{ nombre: "Centro", costo: "10" }, { nombre: "centro", costo: "12" }]).ok, "zonas: nombre repetido → error");
ok(!validarZonas([{ nombre: "Centro", costo: "" }]).ok, "zonas: sin costo → error");
ok(idDeZona("Zona Norte (Av. Banzer)") === "zona-norte-av-banzer", "id de zona estable y limpio");

// --- limpieza de texto ---
ok(limpiarTexto("Hola\n\n  mundo\u0000\u0007", 50) === "Hola mundo", "limpia saltos y caracteres de control");
ok(limpiarTexto("x".repeat(500), 100).length === 100, "acota el largo");

// --- formas de pago: solo QR (titular + cuenta) o efectivo ---
{
  const a = armarPagos({ qr: true, titular: "Mi Negocio S.R.L.", cuenta: "123-456-7890", efectivo: true });
  ok(a.ok && a.metodos.length === 2 && a.destinatarios[0] === "Mi Negocio S.R.L." && a.cuentaQr?.numero === "123-456-7890", "QR con titular y cuenta + efectivo");
  ok(a.ok && /Cuenta N\.º 123-456-7890/.test(a.metodos[0].detalle), "el detalle para el cliente incluye la cuenta");
  const b = armarPagos({ efectivo: true });
  ok(b.ok && b.metodos.length === 1 && b.destinatarios.length === 0, "solo efectivo no necesita cuenta");
  ok(!armarPagos({ qr: true, titular: "", cuenta: "1234567" }).ok, "QR sin titular se rechaza");
  ok(!armarPagos({ qr: true, titular: "Juan Pérez", cuenta: "abc" }).ok, "QR sin número de cuenta válido se rechaza");
  ok(!armarPagos({}).ok, "sin ninguna forma de pago se rechaza");
  ok(!validarMetodosPago([{ tipo: "tarjeta", nombre: "Tarjeta", detalle: "Visa" }]).ok, "tarjeta ya no es una forma de pago válida");
}

console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
process.exit(fallos === 0 ? 0 : 1);
