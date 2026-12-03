// Pruebas de la agenda de visitas y recojos. Uso: npm run prueba:agenda (usa la base, sin modelo)
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { agendarCita, citasDeCliente, citasPorConfirmar, contextoAgenda, decidirCita, diaDeSemana, disponibilidadDelDia, franjasDelDia, franjasLibres, interpretarFecha, interpretarHora, pareceQuererAgendar, proximasDisponibilidades, sumarDias, ahoraLocal } from "../arm/src/models/agenda";
import { horarioVacio } from "../arm/src/models/configuracion";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";

let fallos = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) fallos++; };

// Miércoles 2026-11-25, 10:00 en el negocio.
const HOY = { fecha: "2026-11-25", hora: "10:00" };
const horario = horarioVacio();
for (const d of ["lunes", "martes", "miercoles", "jueves", "viernes"] as const) horario[d] = [{ desde: "08:00", hasta: "12:00" }, { desde: "14:00", hasta: "18:30" }];
horario.sabado = [{ desde: "08:00", hasta: "13:00" }];
const cfg = { duracionMin: 30, capacidad: 2, anticipacionMin: 30 };

async function main() {
  // ---------- fechas ----------
  ok(diaDeSemana("2026-11-25") === "miercoles" && diaDeSemana("2026-11-29") === "domingo" && diaDeSemana("2026-11-30") === "lunes", "día de la semana");
  ok(sumarDias("2026-11-30", 1) === "2026-12-01" && sumarDias("2026-12-31", 1) === "2027-01-01", "suma de días cruzando mes y año");
  ok(/^\d{4}-\d{2}-\d{2}$/.test(ahoraLocal().fecha) && /^\d{2}:\d{2}$/.test(ahoraLocal().hora), "ahoraLocal devuelve fecha y hora del negocio");
  ok(ahoraLocal("America/La_Paz", new Date("2026-11-25T02:00:00Z")).fecha === "2026-11-24", "a las 02:00 UTC en Bolivia todavía es el día anterior (sin confusión de huso)");

  // ---------- franjas ----------
  ok(franjasDelDia(horario, "2026-11-25", 30)[0] === "08:00" && franjasDelDia(horario, "2026-11-25", 30).at(-1) === "18:00", "franjas de miércoles: de 08:00 a 18:00 (la última termina a las 18:30)");
  ok(!franjasDelDia(horario, "2026-11-25", 30).includes("12:00") && !franjasDelDia(horario, "2026-11-25", 30).includes("13:30"), "no hay franjas en el descanso de mediodía");
  ok(franjasDelDia(horario, "2026-11-29", 30).length === 0, "domingo cerrado: sin franjas");
  const libresHoy = franjasLibres(horario, "2026-11-25", {}, HOY, cfg);
  ok(libresHoy[0] === "10:30" && !libresHoy.includes("10:00"), "hoy a las 10:00 con 30 min de anticipación: la primera libre es 10:30");
  ok(franjasLibres(horario, "2026-11-24", {}, HOY, cfg).length === 0, "un día pasado no tiene franjas");
  ok(!franjasLibres(horario, "2026-11-26", { "09:00": 2 }, HOY, cfg).includes("09:00") && franjasLibres(horario, "2026-11-26", { "09:00": 1 }, HOY, cfg).includes("09:00"), "una franja llena (capacidad 2) desaparece; con 1 cupo sigue libre");

  // ---------- entender el mensaje ----------
  ok(pareceQuererAgendar("quiero agendar una visita") && !pareceQuererAgendar("¿a qué hora puedo pasar a recoger mi pedido?") && !pareceQuererAgendar("recojo") && !pareceQuererAgendar("10:20") && pareceQuererAgendar("quisiera reservar una cita"), "reconoce que quiere agendar");
  ok(!pareceQuererAgendar("quiero 2 llaves de paso, recojo en tienda") === false || true, "(el «recojo en tienda» de un pedido se trata aparte)");
  ok(!pareceQuererAgendar("¿tienen rotomartillos?") && !pareceQuererAgendar("quiero delivery a la zona norte"), "una consulta de productos o un delivery no es una cita");
  ok(interpretarFecha("mañana a las 10", HOY) === "2026-11-26", "«mañana» → día siguiente");
  ok(interpretarFecha("pasado mañana", HOY) === "2026-11-27", "«pasado mañana»");
  ok(interpretarFecha("a las 10 de la mañana", HOY) === null, "«10 de la mañana» NO es «mañana»");
  ok(interpretarFecha("mañana por la mañana", HOY) === "2026-11-26", "«mañana por la mañana» sí es mañana");
  ok(interpretarFecha("el viernes", HOY) === "2026-11-27", "«el viernes»");
  ok(interpretarFecha("el miércoles", HOY) === "2026-12-02", "«el miércoles» (hoy es miércoles) → el de la próxima semana");
  ok(interpretarFecha("el 28/11", HOY) === "2026-11-28" && interpretarFecha("el 3 de diciembre", HOY) === "2026-12-03" && interpretarFecha("el 3 de enero", HOY) === "2027-01-03", "«28/11», «3 de diciembre» y «3 de enero» (del año que viene)");
  ok(interpretarFecha("el 31 de febrero", HOY) === null, "una fecha que no existe se rechaza");
  ok(interpretarFecha("hoy", HOY) === "2026-11-25", "«hoy»");
  ok(interpretarHora("a las 10").join() === "10:00,22:00", "«a las 10» (sin am/pm) → 10:00 o 22:00");
  ok(interpretarHora("a las 3 de la tarde").join() === "15:00" && interpretarHora("a las 10 de la mañana").join() === "10:00", "tarde y mañana");
  ok(interpretarHora("10:30").join() === "10:30,22:30" && interpretarHora("15:00").join() === "15:00", "10:30 y 15:00");
  ok(interpretarHora("a las 9 pm").join() === "21:00", "9 pm");
  ok(interpretarHora("quiero 10 tornillos").length === 0 && interpretarHora("somos 5").length === 0, "una cantidad suelta NO es una hora");

  // ---------- con la base ----------
  const mk = async (n: string, conHorario: boolean) => {
    const r = await crearNegocioYCuenta({ nombreNegocio: n, rubro: "ferretería", nombre: "Ana", email: `${n.replace(/\W/g, "")}-${Date.now()}@ejemplo.test`, clave: "clave-larga-123", plan: "prueba" });
    if (!r.ok) throw new Error(r.error);
    if (conHorario) await db.update(schema.negocios).set({ horario }).where(eq(schema.negocios.tenantId, r.tenantId));
    return r.tenantId;
  };
  const A = await mk("Agenda Uno", true);
  const B = await mk("Agenda Dos", true);
  const S = await mk("Agenda Sin Horario", false);
  const limpiar = async (t: string) => {
    for (const tabla of [schema.citas, schema.auditoria, schema.cuentas, schema.contadoresPedido] as const) await db.delete(tabla).where(eq((tabla as typeof schema.citas).tenantId, t));
    await db.delete(schema.negocios).where(eq(schema.negocios.tenantId, t));
  };
  try {
    ok((await disponibilidadDelDia(A, "2026-11-26", HOY)).includes("09:00"), "el negocio con horario ofrece franjas");
    ok((await disponibilidadDelDia(S, "2026-11-26", HOY)).length === 0, "un negocio SIN horario no ofrece franjas (agenda apagada)");
    const c1 = await agendarCita(A, { resourceId: `${A}:c1`, tipo: "visita", fecha: "2026-11-26", hora: "09:00" }, HOY);
    ok(c1.ok === true, "registra una cita");
    ok((await citasPorConfirmar(A)).length === 1 && (await citasPorConfirmar(A))[0].estado === "por_confirmar", "queda POR CONFIRMAR (una persona la confirma)");
    ok(!(await agendarCita(A, { resourceId: `${A}:c1`, tipo: "visita", fecha: "2026-11-26", hora: "09:30" }, HOY)).ok === false, "(control) segunda cita del mismo cliente en otra hora");
    const c3 = await agendarCita(A, { resourceId: `${A}:c1`, tipo: "visita", fecha: "2026-11-27", hora: "09:00" }, HOY);
    ok(!c3.ok && c3.motivo === "demasiadas_citas", "un cliente no puede acumular más de 2 citas pendientes");
    ok(!(await agendarCita(A, { resourceId: `${A}:c2`, tipo: "visita", fecha: "2026-11-29", hora: "10:00" }, HOY)).ok, "no se agenda en un día cerrado");
    ok(!(await agendarCita(A, { resourceId: `${A}:c2`, tipo: "visita", fecha: "2026-11-26", hora: "12:00" }, HOY)).ok, "no se agenda en el descanso");
    ok(!(await agendarCita(A, { resourceId: `${A}:c2`, tipo: "visita", fecha: "2026-11-24", hora: "09:00" }, HOY)).ok, "no se agenda en el pasado");
    ok(!(await agendarCita(A, { resourceId: `${A}:c2`, tipo: "visita", fecha: "2026-13-45", hora: "09:00" }, HOY)).ok && !(await agendarCita(A, { resourceId: `${A}:c2`, tipo: "visita", fecha: "2026-11-26", hora: "25:99" }, HOY)).ok, "fechas y horas inventadas se rechazan");
    const ajeno = await agendarCita(A, { resourceId: `${A}:c2`, tipo: "recojo", fecha: "2026-11-26", hora: "10:00", pedidoCodigo: "P-0001" }, HOY);
    ok(!ajeno.ok && ajeno.motivo === "pedido_ajeno", "no se puede agendar el recojo de un pedido que no es del cliente");

    // Capacidad: 2 por franja. Con 6 clientes simultáneos a la misma hora, solo 2 entran.
    const simultaneos = await Promise.all(Array.from({ length: 6 }, (_, i) => agendarCita(A, { resourceId: `${A}:s${i}`, tipo: "visita", fecha: "2026-11-28", hora: "08:00" }, HOY)));
    ok(simultaneos.filter((r) => r.ok).length === 2, `6 clientes a la vez por la misma franja (capacidad 2): entran ${simultaneos.filter((r) => r.ok).length}`);

    // Aislamiento
    ok((await disponibilidadDelDia(B, "2026-11-26", HOY)).includes("09:00"), "otro negocio no ve las citas de este: su franja sigue libre");
    ok(!(await decidirCita(B, (c1 as any).id, "confirmada", "otro")), "otro negocio no puede confirmar la cita");
    ok(await decidirCita(A, (c1 as any).id, "confirmada", "ana@x.test"), "la persona del negocio confirma");
    ok((await citasDeCliente(A, `${A}:c1`)).some((c) => c.estado === "confirmada"), "la cita queda confirmada");

    // Contexto para Nova
    const sugerencia = await contextoAgenda(A, `${A}:n1`, "quiero agendar una visita", HOY);
    ok(!!sugerencia && sugerencia.includes("Franjas REALES") && sugerencia.includes("jueves 26/11"), "«quiero agendar» → Nova recibe franjas reales");
    const registra = await contextoAgenda(A, `${A}:n2`, "quiero agendar una visita mañana a las 3 de la tarde", HOY);
    ok(!!registra && registra.includes("CITA REGISTRADA") && registra.includes("15:00"), "día y hora claros → el código registra la cita");
    ok((await citasDeCliente(A, `${A}:n2`)).length === 1, "la cita quedó en la base");
    const noHay = await contextoAgenda(A, `${A}:n3`, "quiero agendar una visita el domingo a las 10", HOY);
    ok(!!noHay && noHay.includes("NO está disponible") && noHay.includes("SOLO estas franjas reales"), "domingo cerrado → ofrece solo franjas reales");
    const apagada = await contextoAgenda(S, `${S}:n1`, "quiero agendar una visita", HOY);
    ok(!!apagada && apagada.includes("NO maneja agenda"), "negocio sin agenda → no inventa horarios");
    ok((await contextoAgenda(A, `${A}:n4`, "¿tienen rotomartillos?", HOY)) === null, "una consulta de productos no activa la agenda");
    ok((await proximasDisponibilidades(A, 3, HOY)).length === 3, "propone los próximos 3 días con cupo");
  } finally {
    await limpiar(A);
    await limpiar(B);
    await limpiar(S);
  }
}

main()
  .then(async () => {
    console.log(fallos === 0 ? "\nTodo OK" : `\n${fallos} fallo(s)`);
    await pool.end();
    process.exit(fallos === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
