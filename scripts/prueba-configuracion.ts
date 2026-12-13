/**
 * Prueba de «Configuración»: validaciones puras, escritura por negocio, lo que el agente lee y las políticas.
 */
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../arm/src/models/db";
import { sembrar } from "../arm/src/models/db/seed";
import { armarPagos, armarUbicacion, horarioVacio, validarHorario } from "../arm/src/models/configuracion";
import {
  cargarInformacionNegocio, guardarDatosNegocio, guardarEntregaNegocio, guardarHorarioNegocio, guardarPagosNegocio, guardarUbicacionNegocio, leerConfiguracion,
} from "../arm/src/models/negocio";
import { actualizarFuente, buscarConocimiento, crearFuente, eliminarFuente, listarFuentes, publicarFuente } from "../arm/src/models/conocimiento";

const A = "demo-config-a";
const B = "demo-config-b";
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

let fallos = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) fallos++;
};

async function main() {
  const h = horarioVacio();
  h.lunes = [{ desde: "08:00", hasta: "18:00" }];
  ok(validarHorario(h) === null, "horario válido");
  ok(!!validarHorario({ ...h, lunes: [{ desde: "18:00", hasta: "08:00" }] }), "rechaza cierre antes de apertura");
  ok(!armarUbicacion({ link: "javascript:alert(1)" }).ok, "rechaza enlaces que no son de mapas");
  ok(!armarPagos({}).ok && armarPagos({ efectivo: true }).ok, "exige al menos una forma de pago");

  await sembrar(A, "demo");
  await sembrar(B, "demo");
  const antesB = JSON.stringify(await leerConfiguracion(B));

  ok((await guardarDatosNegocio(A, { nombre: "Tienda A", rubro: "Ropa" }, "dueno@a")).ok, "guarda datos del negocio");
  ok((await guardarHorarioNegocio(A, h, "dueno@a")).ok, "guarda horario");
  ok((await guardarUbicacionNegocio(A, { direccion: "Calle 1", ciudad: "Santa Cruz", pais: "Bolivia", link: "" }, "dueno@a")).ok, "guarda dirección");
  const sinImagen = await guardarPagosNegocio(A, { qr: true, titular: "Tienda A", cuenta: "123456", efectivo: false, imagenQr: null, confirmaVigencia: false }, "dueno@a");
  const conQrPrevio = (await leerConfiguracion(A))!.pagos.tieneImagen;
  ok(conQrPrevio || !sinImagen.ok, "QR sin imagen (ni previa) se rechaza");
  ok((await guardarPagosNegocio(A, { qr: true, titular: "Tienda A", cuenta: "123456", efectivo: true, imagenQr: PNG, confirmaVigencia: true }, "dueno@a")).ok, "guarda QR y efectivo");

  const info = await cargarInformacionNegocio(A);
  ok(info.nombre === "Tienda A" && info.direccion === "Calle 1, Santa Cruz, Bolivia" && info.recojoDireccion === info.direccion, "el agente lee nombre y dirección con ciudad y país");
  ok(info.rubro === "Ropa", "el agente lee el rubro");
  ok(info.horarioTexto.includes("Lunes") && info.recojoHorario === info.horarioTexto, "el agente lee el horario nuevo");
  ok(info.metodosPago.length === 2 && !!info.qr, "el agente recibe formas de pago y QR");

  await guardarEntregaNegocio(A, false, "dueno@a");
  ok((await leerConfiguracion(A))!.delivery === false, "delivery desactivado");
  ok((await cargarInformacionNegocio(A)).delivery === false, "el agente sabe que no hay delivery");

  ok(JSON.stringify(await leerConfiguracion(B)) === antesB, "aislamiento: el negocio B no cambió");

  const f = await crearFuente(A, { titulo: "Garantía", texto: "La garantía de los pantalones es de quince días con su recibo de compra." });
  ok(f.ok, "crea política en borrador");
  if (f.ok) {
    ok((await buscarConocimiento(A, "garantía pantalones")).every((x) => x.titulo !== "Garantía"), "el borrador no se usa");
    ok(!(await publicarFuente(B, f.id)) && !(await eliminarFuente(B, f.id)), "otro negocio no puede tocarla");
    ok((await listarFuentes(A)).find((x) => x.id === f.id)?.texto.includes("quince días") === true, "la lista trae el texto");
    await publicarFuente(A, f.id);
    ok((await buscarConocimiento(A, "garantía pantalones")).some((x) => x.titulo === "Garantía"), "publicada, el agente la encuentra");
    ok(!(await actualizarFuente(B, f.id, { titulo: "Ajena", texto: "Texto de otro negocio que no debe entrar." })).ok, "otro negocio no puede editarla");
    ok((await actualizarFuente(A, f.id, { titulo: "Garantía", texto: "La garantía de los pantalones es de treinta días con su recibo de compra." })).ok, "se edita");
    const editada = (await listarFuentes(A)).find((x) => x.id === f.id);
    ok(editada?.estado === "publicado" && editada.texto.includes("treinta") && !editada.texto.includes("quince"), "queda publicada con el texto nuevo");
    ok((await buscarConocimiento(A, "garantía pantalones")).some((x) => x.texto.includes("treinta")), "el agente lee el texto nuevo");
    ok(await eliminarFuente(A, f.id), "se elimina");
    ok((await listarFuentes(A)).every((x) => x.id !== f.id), "ya no se lista");
  }

  const auditoria = await db.select().from(schema.auditoria).where(eq(schema.auditoria.tenantId, A));
  ok(auditoria.some((x) => x.accion === "config_pagos"), "queda en auditoría");

  if (fallos > 0) {
    console.log(`\n${fallos} fallo(s)`);
    process.exit(1);
  }
  console.log("\nTodo OK");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => pool.end());
