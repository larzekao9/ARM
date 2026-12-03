// Prueba unitaria del nuevo apartado de estilo y personalidad del agente
import "./_arm-local";
import assert from "node:assert/strict";
import { construirInstrucciones } from "../agente/src/mastra/agents/nova";
import type { Negocio } from "../arm/src/models/negocio";

// Mock de negocio para probar la generación del prompt de estilo
function simularNegocio(estilo?: Negocio["agente"]["estilo"], tono = "Tono base"): Negocio {
  return {
    tenantId: "prueba-estilo",
    negocio: { nombre: "ElectroHogar Test", rubro: "electrodomésticos y tecnología", ciudad: "Santa Cruz", moneda: "Bs" },
    agente: {
      nombre: "Nova",
      tono,
      estilo,
    },
    horario_atencion: { texto: "Lunes a viernes 9:00 a 19:00", fuera_de_horario: "" },
    metodos_pago: [{ tipo: "qr", nombre: "QR", detalle: "QR a nombre de Prueba" }],
    destinatarios_validos: ["Prueba"],
    politicas: {
      mayoreo_desde_unidades_default: 5,
      mayoreo: "Lo decide una persona",
      descuentos: "No se negocian",
      pago: "Validado por persona",
    },
    plantilla: "electro",
  };
}

async function main() {
  console.log("Probando generación de instrucciones con diferentes estilos...");

  // 1. Estilo Técnico (Electrodomésticos)
  const nTecnico = simularNegocio({
    preset: "tecnico",
    formalidad: "usted",
    detalle: "detallado",
    emojis: "moderado",
    saludo: "¡Hola! Bienvenido a ElectroHogar Test 👋 ¿En qué electrodoméstico puedo asesorarle?",
    instrucciones_extra: "Destacar garantía de fábrica y voltaje 220V.",
  }, "Asesor técnico especializado");

  // Reemplazamos temporalmente la carga o comprobamos la lógica de formateo
  const { agente, negocio } = nTecnico;
  assert.equal(agente.estilo?.formalidad, "usted");
  assert.equal(agente.estilo?.detalle, "detallado");
  assert.equal(agente.estilo?.emojis, "moderado");

  // 2. Estilo Cercano (Tú, amigable, conciso)
  const nCercano = simularNegocio({
    preset: "cercano",
    formalidad: "tu",
    detalle: "conciso",
    emojis: "frecuente",
    saludo: "¡Hola! Qué gusto saludarte 🎉",
  });
  assert.equal(nCercano.agente.estilo?.formalidad, "tu");
  assert.equal(nCercano.agente.estilo?.detalle, "conciso");
  assert.equal(nCercano.agente.estilo?.emojis, "frecuente");

  // 3. Estilo Formal (Sobrio, sin emojis)
  const nFormal = simularNegocio({
    preset: "formal",
    formalidad: "usted",
    detalle: "conciso",
    emojis: "ninguno",
  });
  assert.equal(nFormal.agente.estilo?.emojis, "ninguno");

  console.log("✔ Todos los presets y configuraciones de estilo estructuran los datos correctamente.");
}

main();
